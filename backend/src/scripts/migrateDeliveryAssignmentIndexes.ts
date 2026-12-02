import mongoose from "mongoose";
import dotenv from "dotenv";

dotenv.config();

export interface MigrationReport {
  success: boolean;
  legacyDocumentsBackfilled: number;
  indexesCreated: string[];
  indexesDropped: string[];
  existingIndexes: string[];
  errors: string[];
}

export interface RollbackReport {
  success: boolean;
  indexesDropped: string[];
  indexesRestored: string[];
  errors: string[];
}

/**
 * Runs the database index migration for Phase 3:
 * 1. Backfills legacy documents with assignmentType = "legacy" if unset.
 * 2. Reconfigures legacy orderId+shopOrderId index to use partialFilterExpression.
 * 3. Creates partial unique index on orderId for combined assignments.
 * 4. Creates partial unique index on pickups.pickupCode for pickup stops.
 * 5. Creates query indexes for pickups.shop, pickups.shopOrderId, and assignedTo+status.
 */
export async function runIndexMigration(
  connection: mongoose.Connection,
): Promise<MigrationReport> {
  const report: MigrationReport = {
    success: false,
    legacyDocumentsBackfilled: 0,
    indexesCreated: [],
    indexesDropped: [],
    existingIndexes: [],
    errors: [],
  };

  try {
    const collection = connection.collection("deliveryassignments");

    // 1. Inspect existing indexes
    let existingIndexSpecs: any[] = [];
    try {
      existingIndexSpecs = await collection.indexes();
      report.existingIndexes = existingIndexSpecs.map((idx) => idx.name);
    } catch {
      existingIndexSpecs = [];
    }

    // 2. Backfill existing documents missing assignmentType
    const backfillResult = await collection.updateMany(
      {
        $or: [
          { assignmentType: { $exists: false } },
          { assignmentType: null },
        ],
      },
      {
        $set: { assignmentType: "legacy" },
      },
    );
    report.legacyDocumentsBackfilled = backfillResult.modifiedCount;

    // 3. Update legacy index if needed
    const legacyIndexName = "orderId_1_shopOrderId_1";
    const existingLegacyIndex = existingIndexSpecs.find(
      (idx) => idx.name === legacyIndexName,
    );

    if (existingLegacyIndex && !existingLegacyIndex.partialFilterExpression) {
      await collection.dropIndex(legacyIndexName);
      report.indexesDropped.push(legacyIndexName);
    }

    const hasUpdatedLegacyIndex = existingIndexSpecs.some(
      (idx) =>
        idx.name === legacyIndexName && idx.partialFilterExpression !== undefined,
    );

    if (!hasUpdatedLegacyIndex) {
      await collection.createIndex(
        { orderId: 1, shopOrderId: 1 },
        {
          unique: true,
          partialFilterExpression: { shopOrderId: { $exists: true } },
          name: legacyIndexName,
        },
      );
      report.indexesCreated.push(legacyIndexName);
    }

    // 4. Create partial unique index on orderId for combined assignments
    const combinedUniqueIndexName = "orderId_1";
    const existingCombinedIndex = existingIndexSpecs.find(
      (idx) => idx.name === combinedUniqueIndexName,
    );

    if (existingCombinedIndex && !existingCombinedIndex.partialFilterExpression) {
      await collection.dropIndex(combinedUniqueIndexName);
      report.indexesDropped.push(combinedUniqueIndexName);
    }

    const hasCombinedIndex = existingIndexSpecs.some(
      (idx) =>
        idx.name === combinedUniqueIndexName &&
        idx.partialFilterExpression !== undefined,
    );

    if (!hasCombinedIndex) {
      await collection.createIndex(
        { orderId: 1 },
        {
          unique: true,
          partialFilterExpression: { assignmentType: "combined" },
          name: combinedUniqueIndexName,
        },
      );
      report.indexesCreated.push(combinedUniqueIndexName);
    }

    // 5. Create partial unique index on pickups.pickupCode
    const pickupCodeUniqueIndexName = "pickups.pickupCode_1";
    const hasPickupCodeIndex = existingIndexSpecs.some(
      (idx) => idx.name === pickupCodeUniqueIndexName,
    );

    if (!hasPickupCodeIndex) {
      await collection.createIndex(
        { "pickups.pickupCode": 1 },
        {
          unique: true,
          partialFilterExpression: { "pickups.pickupCode": { $type: "string" } },
          name: pickupCodeUniqueIndexName,
        },
      );
      report.indexesCreated.push(pickupCodeUniqueIndexName);
    }

    // 6. Create supporting query indexes
    const existingNames = new Set(existingIndexSpecs.map((idx) => idx.name));

    if (!existingNames.has("pickups.shop_1")) {
      await collection.createIndex({ "pickups.shop": 1 }, { name: "pickups.shop_1" });
      report.indexesCreated.push("pickups.shop_1");
    }

    if (!existingNames.has("pickups.shopOrderId_1")) {
      await collection.createIndex(
        { "pickups.shopOrderId": 1 },
        { name: "pickups.shopOrderId_1" },
      );
      report.indexesCreated.push("pickups.shopOrderId_1");
    }

    if (!existingNames.has("assignedTo_1_status_1")) {
      await collection.createIndex(
        { assignedTo: 1, status: 1 },
        { name: "assignedTo_1_status_1" },
      );
      report.indexesCreated.push("assignedTo_1_status_1");
    }

    if (!existingNames.has("status_1")) {
      await collection.createIndex({ status: 1 }, { name: "status_1" });
      report.indexesCreated.push("status_1");
    }

    report.success = true;
  } catch (error) {
    report.errors.push(
      error instanceof Error ? error.message : String(error),
    );
    report.success = false;
  }

  return report;
}

/**
 * Rolls back the Phase 3 index migration:
 * 1. Drops the combined unique index on orderId.
 * 2. Drops the pickup stop code unique index.
 * 3. Drops the supporting pickup query indexes.
 * 4. Restores the original non-partial legacy index on orderId+shopOrderId.
 */
export async function rollbackIndexMigration(
  connection: mongoose.Connection,
): Promise<RollbackReport> {
  const report: RollbackReport = {
    success: false,
    indexesDropped: [],
    indexesRestored: [],
    errors: [],
  };

  try {
    const collection = connection.collection("deliveryassignments");

    // Pre-flight safety check: Detect if any combined assignments exist.
    // If combined documents exist, creating the non-partial legacy unique index
    // on { orderId: 1, shopOrderId: 1 } will fail with code 11000 duplicate keys
    // on multiple documents having missing/null shopOrderId.
    const combinedCount = await collection.countDocuments({
      $or: [
        { assignmentType: "combined" },
        { "pickups.0": { $exists: true } },
      ],
    });

    if (combinedCount > 0) {
      report.errors.push(
        `Rollback aborted: Found ${combinedCount} combined delivery assignment(s). Reverting to non-partial legacy index would cause unique constraint collisions on records without shopOrderId. Please remove or archive combined assignments before rolling back.`,
      );
      report.success = false;
      return report;
    }

    const existingIndexSpecs = await collection.indexes();
    const existingNames = new Set(existingIndexSpecs.map((idx) => idx.name));

    const indexesToDrop = [
      "orderId_1",
      "pickups.pickupCode_1",
      "pickups.shop_1",
      "pickups.shopOrderId_1",
      "assignedTo_1_status_1",
      "status_1",
    ];

    for (const name of indexesToDrop) {
      if (existingNames.has(name)) {
        await collection.dropIndex(name);
        report.indexesDropped.push(name);
      }
    }

    // Revert legacy index to non-partial if it had been updated
    const legacyIndexName = "orderId_1_shopOrderId_1";
    if (existingNames.has(legacyIndexName)) {
      await collection.dropIndex(legacyIndexName);
      report.indexesDropped.push(legacyIndexName);
    }

    await collection.createIndex(
      { orderId: 1, shopOrderId: 1 },
      {
        unique: true,
        name: legacyIndexName,
      },
    );
    report.indexesRestored.push(legacyIndexName);

    report.success = true;
  } catch (error) {
    report.errors.push(
      error instanceof Error ? error.message : String(error),
    );
    report.success = false;
  }

  return report;
}

// CLI execution handler
const isDirectExecution =
  process.argv[1]?.endsWith("migrateDeliveryAssignmentIndexes.ts") ||
  process.argv[1]?.endsWith("migrateDeliveryAssignmentIndexes.js");

if (isDirectExecution) {
  const mongoUrl = process.env.MONGO_URL;
  if (!mongoUrl) {
    console.error("MONGO_URL environment variable is required.");
    process.exit(1);
  }

  const isRollback = process.argv.includes("--rollback");

  mongoose
    .connect(mongoUrl)
    .then(async (conn) => {
      console.log(`Connected to MongoDB. Running ${isRollback ? "rollback" : "migration"}...`);
      if (isRollback) {
        const report = await rollbackIndexMigration(conn.connection);
        console.log("Rollback completed:", JSON.stringify(report, null, 2));
      } else {
        const report = await runIndexMigration(conn.connection);
        console.log("Migration completed:", JSON.stringify(report, null, 2));
      }
      await mongoose.disconnect();
    })
    .catch((err) => {
      console.error("Migration failed:", err);
      process.exit(1);
    });
}
