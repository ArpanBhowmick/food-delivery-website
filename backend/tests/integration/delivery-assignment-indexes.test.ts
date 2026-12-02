import { describe, it, expect, beforeEach } from "vitest";
import mongoose from "mongoose";
import { DeliveryAssignment } from "../../src/models/deliveryAssignment.model.js";
import {
  runIndexMigration,
  rollbackIndexMigration,
} from "../../src/scripts/migrateDeliveryAssignmentIndexes.js";

describe("Integration Tests: DeliveryAssignment Indexes & Uniqueness", () => {
  beforeEach(async () => {
    // Ensure clean collection and synchronize indexes before each test
    await DeliveryAssignment.deleteMany({});
    await DeliveryAssignment.syncIndexes();
  });

  describe("Index Uniqueness & Historical Legacy Coexistence", () => {
    it("allows multiple historical legacy assignments for the same parent orderId without duplicate key errors", async () => {
      const parentOrderId = new mongoose.Types.ObjectId();
      const shop1 = new mongoose.Types.ObjectId();
      const shop2 = new mongoose.Types.ObjectId();
      const shopOrder1 = new mongoose.Types.ObjectId();
      const shopOrder2 = new mongoose.Types.ObjectId();

      // Legacy assignment 1
      const legacyDoc1 = await DeliveryAssignment.create({
        orderId: parentOrderId,
        shopId: shop1,
        shopOrderId: shopOrder1,
        assignmentType: "legacy",
        status: "available",
      });

      // Legacy assignment 2 for the same parent orderId
      const legacyDoc2 = await DeliveryAssignment.create({
        orderId: parentOrderId,
        shopId: shop2,
        shopOrderId: shopOrder2,
        assignmentType: "legacy",
        status: "available",
      });

      expect(legacyDoc1._id).toBeDefined();
      expect(legacyDoc2._id).toBeDefined();
      expect(legacyDoc1.orderId.toString()).toBe(parentOrderId.toString());
      expect(legacyDoc2.orderId.toString()).toBe(parentOrderId.toString());

      const count = await DeliveryAssignment.countDocuments({
        orderId: parentOrderId,
      });
      expect(count).toBe(2);
    });

    it("strictly prevents creating more than one combined assignment for the same parent orderId", async () => {
      const parentOrderId = new mongoose.Types.ObjectId();
      const shop1 = new mongoose.Types.ObjectId();
      const shop2 = new mongoose.Types.ObjectId();
      const shopOrder1 = new mongoose.Types.ObjectId();
      const shopOrder2 = new mongoose.Types.ObjectId();

      // Combined assignment 1 for parentOrderId
      await DeliveryAssignment.create({
        orderId: parentOrderId,
        assignmentType: "combined",
        status: "available",
        pickups: [
          {
            shop: shop1,
            shopOrderId: shopOrder1,
            status: "pending",
          },
        ],
      });

      // Attempting to create a second combined assignment for the same parentOrderId must fail
      let duplicateError: any = null;
      try {
        await DeliveryAssignment.create({
          orderId: parentOrderId,
          assignmentType: "combined",
          status: "available",
          pickups: [
            {
              shop: shop2,
              shopOrderId: shopOrder2,
              status: "pending",
            },
          ],
        });
      } catch (err) {
        duplicateError = err;
      }

      expect(duplicateError).not.toBeNull();
      // MongoDB duplicate key error code is 11000
      expect(duplicateError.code).toBe(11000);
      expect(duplicateError.message).toContain("orderId_1");
    });

    it("enforces uniqueness of pickupCode across all pickup stops when codes are defined", async () => {
      const parentOrder1 = new mongoose.Types.ObjectId();
      const parentOrder2 = new mongoose.Types.ObjectId();
      const shop = new mongoose.Types.ObjectId();
      const shopOrder1 = new mongoose.Types.ObjectId();
      const shopOrder2 = new mongoose.Types.ObjectId();

      const uniqueCode = "CODE-12345";

      // First assignment with pickupCode
      await DeliveryAssignment.create({
        orderId: parentOrder1,
        assignmentType: "combined",
        status: "available",
        pickups: [
          {
            shop,
            shopOrderId: shopOrder1,
            pickupCode: uniqueCode,
          },
        ],
      });

      // Second assignment attempting to use the same pickupCode must fail
      let duplicateError: any = null;
      try {
        await DeliveryAssignment.create({
          orderId: parentOrder2,
          assignmentType: "combined",
          status: "available",
          pickups: [
            {
              shop,
              shopOrderId: shopOrder2,
              pickupCode: uniqueCode,
            },
          ],
        });
      } catch (err) {
        duplicateError = err;
      }

      expect(duplicateError).not.toBeNull();
      expect(duplicateError.code).toBe(11000);
      expect(duplicateError.message).toContain("pickups.pickupCode_1");
    });

    it("does not cause collision when multiple pickup stops have undefined pickupCode", async () => {
      const parentOrder1 = new mongoose.Types.ObjectId();
      const parentOrder2 = new mongoose.Types.ObjectId();
      const shop = new mongoose.Types.ObjectId();
      const shopOrder1 = new mongoose.Types.ObjectId();
      const shopOrder2 = new mongoose.Types.ObjectId();

      // Two assignments where pickupCode is not yet set
      const doc1 = await DeliveryAssignment.create({
        orderId: parentOrder1,
        assignmentType: "combined",
        pickups: [{ shop, shopOrderId: shopOrder1 }],
      });

      const doc2 = await DeliveryAssignment.create({
        orderId: parentOrder2,
        assignmentType: "combined",
        pickups: [{ shop, shopOrderId: shopOrder2 }],
      });

      expect(doc1._id).toBeDefined();
      expect(doc2._id).toBeDefined();
    });
  });

  describe("Migration & Rollback Verification", () => {
    it("successfully runs migration and backfills legacy documents without assignmentType", async () => {
      const parentOrderId = new mongoose.Types.ObjectId();
      const shopId = new mongoose.Types.ObjectId();
      const shopOrderId = new mongoose.Types.ObjectId();

      const collection = mongoose.connection.collection("deliveryassignments");

      // Drop all indexes except _id to simulate pre-migration legacy database
      await collection.dropIndexes();
      // Create original non-partial legacy index
      await collection.createIndex({ orderId: 1, shopOrderId: 1 }, { unique: true });

      // Directly insert an unmigrated legacy document into the raw collection
      await collection.insertOne({
        orderId: parentOrderId,
        shopId,
        shopOrderId,
        status: "available",
        // Notice: assignmentType is deliberately omitted
      });

      // Run migration
      const report = await runIndexMigration(mongoose.connection);

      expect(report.success).toBe(true);
      expect(report.errors).toEqual([]);
      expect(report.legacyDocumentsBackfilled).toBeGreaterThanOrEqual(1);
      expect(report.indexesCreated).toContain("orderId_1");
      expect(report.indexesCreated).toContain("pickups.pickupCode_1");

      // Verify the document was backfilled
      const updatedDoc = await collection.findOne({ orderId: parentOrderId });
      expect(updatedDoc?.assignmentType).toBe("legacy");
    });

    it("successfully rolls back index migration without losing records", async () => {
      const parentOrderId = new mongoose.Types.ObjectId();
      const shopId = new mongoose.Types.ObjectId();
      const shopOrderId = new mongoose.Types.ObjectId();

      await DeliveryAssignment.create({
        orderId: parentOrderId,
        shopId,
        shopOrderId,
        assignmentType: "legacy",
        status: "available",
      });

      // Run rollback
      const rollbackReport = await rollbackIndexMigration(mongoose.connection);
      expect(rollbackReport.success).toBe(true);
      expect(rollbackReport.errors).toEqual([]);
      expect(rollbackReport.indexesDropped).toContain("orderId_1");
      expect(rollbackReport.indexesRestored).toContain("orderId_1_shopOrderId_1");

      // Verify existing document remains intact
      const count = await DeliveryAssignment.countDocuments({
        orderId: parentOrderId,
      });
      expect(count).toBe(1);
    });
  });
});
