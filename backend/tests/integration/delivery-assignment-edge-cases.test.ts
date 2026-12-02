import { describe, it, expect, beforeEach } from "vitest";
import mongoose from "mongoose";
import { DeliveryAssignment } from "../../src/models/deliveryAssignment.model.js";
import {
  runIndexMigration,
  rollbackIndexMigration,
} from "../../src/scripts/migrateDeliveryAssignmentIndexes.js";

describe("Integration Tests: DeliveryAssignment Edge Cases & Migration Safety", () => {
  beforeEach(async () => {
    await DeliveryAssignment.deleteMany({});
    await DeliveryAssignment.syncIndexes();
  });

  describe("Legacy Duplicate Rejection", () => {
    it("strictly prevents creating two legacy assignments with the same orderId and shopOrderId", async () => {
      const orderId = new mongoose.Types.ObjectId();
      const shopId = new mongoose.Types.ObjectId();
      const shopOrderId = new mongoose.Types.ObjectId();

      // First legacy assignment
      await DeliveryAssignment.create({
        orderId,
        shopId,
        shopOrderId,
        assignmentType: "legacy",
        status: "available",
      });

      // Second legacy assignment with the identical orderId and shopOrderId must fail
      let duplicateError: any = null;
      try {
        await DeliveryAssignment.create({
          orderId,
          shopId,
          shopOrderId,
          assignmentType: "legacy",
          status: "available",
        });
      } catch (err) {
        duplicateError = err;
      }

      expect(duplicateError).not.toBeNull();
      expect(duplicateError.code).toBe(11000);
      expect(duplicateError.message).toContain("orderId_1_shopOrderId_1");
    });
  });

  describe("Intra-Document Duplicate pickupCode Validation", () => {
    it("fails Mongoose validation if multiple pickup stops within the same combined assignment share the same pickupCode", async () => {
      const orderId = new mongoose.Types.ObjectId();
      const shop1 = new mongoose.Types.ObjectId();
      const shop2 = new mongoose.Types.ObjectId();
      const shopOrder1 = new mongoose.Types.ObjectId();
      const shopOrder2 = new mongoose.Types.ObjectId();

      const assignment = new DeliveryAssignment({
        orderId,
        assignmentType: "combined",
        status: "available",
        pickups: [
          {
            shop: shop1,
            shopOrderId: shopOrder1,
            status: "pending",
            pickupCode: "DUPLICATE-STOP-CODE",
          },
          {
            shop: shop2,
            shopOrderId: shopOrder2,
            status: "pending",
            pickupCode: "DUPLICATE-STOP-CODE", // Duplicate inside the same document
          },
        ],
      });

      const validationError = assignment.validateSync();
      expect(validationError).toBeDefined();
      expect(validationError?.errors["pickups"]?.message).toContain(
        "Each pickup stop in an assignment must have a unique pickupCode",
      );
    });

    it("allows multiple pickup stops in the same document when pickupCode is undefined or distinct", () => {
      const orderId = new mongoose.Types.ObjectId();
      const shop1 = new mongoose.Types.ObjectId();
      const shop2 = new mongoose.Types.ObjectId();
      const shopOrder1 = new mongoose.Types.ObjectId();
      const shopOrder2 = new mongoose.Types.ObjectId();

      // Undefined codes (initial pending state before rider acceptance)
      const assignmentWithoutCodes = new DeliveryAssignment({
        orderId,
        assignmentType: "combined",
        status: "available",
        pickups: [
          { shop: shop1, shopOrderId: shopOrder1, status: "pending" },
          { shop: shop2, shopOrderId: shopOrder2, status: "pending" },
        ],
      });
      expect(assignmentWithoutCodes.validateSync()).toBeUndefined();

      // Distinct codes
      const assignmentWithDistinctCodes = new DeliveryAssignment({
        orderId,
        assignmentType: "combined",
        status: "available",
        pickups: [
          {
            shop: shop1,
            shopOrderId: shopOrder1,
            status: "pending",
            pickupCode: "CODE-A",
          },
          {
            shop: shop2,
            shopOrderId: shopOrder2,
            status: "pending",
            pickupCode: "CODE-B",
          },
        ],
      });
      expect(assignmentWithDistinctCodes.validateSync()).toBeUndefined();
    });
  });

  describe("Cross-Format pickupCode Independence", () => {
    it("allows a legacy top-level pickupCode and a combined pickup stop to use the same code string without conflict", async () => {
      const order1 = new mongoose.Types.ObjectId();
      const order2 = new mongoose.Types.ObjectId();
      const shop1 = new mongoose.Types.ObjectId();
      const shop2 = new mongoose.Types.ObjectId();
      const shopOrder1 = new mongoose.Types.ObjectId();
      const shopOrder2 = new mongoose.Types.ObjectId();
      const sharedCode = "SHARED-PICKUP-CODE-999";

      // Legacy assignment with top-level pickupCode
      const legacyDoc = await DeliveryAssignment.create({
        orderId: order1,
        shopId: shop1,
        shopOrderId: shopOrder1,
        assignmentType: "legacy",
        status: "accepted",
        pickupCode: sharedCode,
      });

      // Combined assignment with the same pickup code in a pickup stop
      const combinedDoc = await DeliveryAssignment.create({
        orderId: order2,
        assignmentType: "combined",
        status: "accepted",
        pickups: [
          {
            shop: shop2,
            shopOrderId: shopOrder2,
            status: "pending",
            pickupCode: sharedCode,
          },
        ],
      });

      expect(legacyDoc._id).toBeDefined();
      expect(combinedDoc._id).toBeDefined();
      expect(legacyDoc.pickupCode).toBe(sharedCode);
      expect(combinedDoc.pickups[0]?.pickupCode).toBe(sharedCode);
    });
  });

  describe("Migration Script Idempotency", () => {
    it("runs runIndexMigration twice sequentially without errors and with zero duplicate operations", async () => {
      const orderId = new mongoose.Types.ObjectId();
      const shopId = new mongoose.Types.ObjectId();
      const shopOrderId = new mongoose.Types.ObjectId();

      const collection = mongoose.connection.collection("deliveryassignments");

      // Insert an unmigrated document
      await collection.insertOne({
        orderId,
        shopId,
        shopOrderId,
        status: "available",
      });

      // Run 1
      const report1 = await runIndexMigration(mongoose.connection);
      expect(report1.success).toBe(true);
      expect(report1.errors).toEqual([]);
      expect(report1.legacyDocumentsBackfilled).toBe(1);

      // Run 2 (idempotency check)
      const report2 = await runIndexMigration(mongoose.connection);
      expect(report2.success).toBe(true);
      expect(report2.errors).toEqual([]);
      expect(report2.legacyDocumentsBackfilled).toBe(0); // Already backfilled
      expect(report2.indexesDropped).toEqual([]); // No indexes needed dropping
      expect(report2.indexesCreated).toEqual([]); // No indexes needed creating
    });
  });

  describe("Migration Rollback Safety Guard", () => {
    it("aborts rollback and returns an error when combined delivery assignments exist", async () => {
      const orderId = new mongoose.Types.ObjectId();
      const shopId = new mongoose.Types.ObjectId();
      const shopOrderId = new mongoose.Types.ObjectId();

      // Ensure migration is run first
      await runIndexMigration(mongoose.connection);

      // Create a combined assignment
      await DeliveryAssignment.create({
        orderId,
        assignmentType: "combined",
        status: "available",
        pickups: [
          {
            shop: shopId,
            shopOrderId,
            status: "pending",
          },
        ],
      });

      // Attempting rollback must be safely rejected
      const rollbackReport = await rollbackIndexMigration(mongoose.connection);

      expect(rollbackReport.success).toBe(false);
      expect(rollbackReport.errors).toHaveLength(1);
      expect(rollbackReport.errors[0]).toContain("Rollback aborted: Found 1 combined delivery assignment(s)");
      expect(rollbackReport.indexesDropped).toEqual([]);
      expect(rollbackReport.indexesRestored).toEqual([]);

      // Verify the combined document is still preserved
      const doc = await DeliveryAssignment.findOne({ orderId });
      expect(doc).not.toBeNull();
      expect(doc?.assignmentType).toBe("combined");
    });

    it("successfully performs rollback when only legacy assignments exist", async () => {
      const orderId = new mongoose.Types.ObjectId();
      const shopId = new mongoose.Types.ObjectId();
      const shopOrderId = new mongoose.Types.ObjectId();

      await runIndexMigration(mongoose.connection);

      // Create a legacy assignment
      await DeliveryAssignment.create({
        orderId,
        shopId,
        shopOrderId,
        assignmentType: "legacy",
        status: "available",
      });

      // Rollback should succeed
      const rollbackReport = await rollbackIndexMigration(mongoose.connection);

      expect(rollbackReport.success).toBe(true);
      expect(rollbackReport.errors).toEqual([]);
      expect(rollbackReport.indexesDropped).toContain("orderId_1");
      expect(rollbackReport.indexesRestored).toContain("orderId_1_shopOrderId_1");

      // Verify the legacy document is preserved
      const doc = await DeliveryAssignment.findOne({ orderId });
      expect(doc).not.toBeNull();
    });
  });
});
