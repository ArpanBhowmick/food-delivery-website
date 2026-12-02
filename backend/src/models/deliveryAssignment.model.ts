import mongoose, { Schema } from "mongoose";
import type {
  AssignmentFormat,
  DeliveryAssignmentStatus,
  IBroadcast,
  IDeliveryAddressSnapshot,
  IDeliveryAssignment,
  IPickupStop,
  IPickupStopItem,
  PickupStopStatus,
} from "../types/delivery.types.js";

export type {
  AssignmentFormat,
  DeliveryAssignmentStatus,
  IBroadcast,
  IDeliveryAddressSnapshot,
  IDeliveryAssignment,
  IPickupStop,
  IPickupStopItem,
  PickupStopStatus,
};

const broadcastSchema = new Schema(
  {
    deliveryBoy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    status: {
      type: String,
      enum: ["notified", "accepted", "unavailable"],
      default: "notified",
      required: true,
    },

    notifiedAt: {
      type: Date,
      default: Date.now,
      required: true,
    },
  },
  { _id: false },
);

const pickupStopItemSchema = new Schema(
  {
    item: {
      type: Schema.Types.ObjectId,
      ref: "Item",
      required: true,
    },
    name: {
      type: String,
      required: true,
    },
    image: {
      type: String,
    },
    price: {
      type: Number,
      required: true,
      min: 0,
    },
    quantity: {
      type: Number,
      required: true,
      min: 1,
    },
    subtotal: {
      type: Number,
      required: true,
      min: 0,
    },
  },
  { _id: false },
);

const pickupStopSchema = new Schema(
  {
    shop: {
      type: Schema.Types.ObjectId,
      ref: "Shop",
      required: [true, "Pickup stop shop is required"],
    },

    shopOrderId: {
      type: Schema.Types.ObjectId,
      required: [true, "Pickup stop shopOrderId is required"],
    },

    status: {
      type: String,
      enum: ["pending", "verified", "pickedUp", "cancelled"],
      default: "pending",
      required: true,
    },

    pickupCode: {
      type: String,
      trim: true,
    },

    pickupCodeGeneratedAt: {
      type: Date,
    },

    sequence: {
      type: Number,
      default: 0,
    },

    shopName: {
      type: String,
    },

    shopAddress: {
      type: String,
    },

    shopLocation: {
      type: {
        type: String,
        enum: ["Point"],
        default: "Point",
      },
      coordinates: {
        type: [Number],
      },
    },

    items: {
      type: [pickupStopItemSchema],
      default: undefined,
    },

    itemTotal: {
      type: Number,
      min: 0,
    },

    verifiedAt: {
      type: Date,
    },

    pickedUpAt: {
      type: Date,
    },

    notes: {
      type: String,
    },
  },
  { _id: true, timestamps: true },
);

const deliveryAssignmentSchema = new Schema(
  {
    orderId: {
      type: Schema.Types.ObjectId,
      ref: "Order",
      required: [true, "Order reference is required"],
    },

    assignmentType: {
      type: String,
      enum: ["legacy", "combined"],
      default: function (this: any) {
        return Array.isArray(this.pickups) && this.pickups.length > 0
          ? "combined"
          : "legacy";
      },
      required: true,
    },

    // Legacy fields (scalar references preserved for backward compatibility)
    shopId: {
      type: Schema.Types.ObjectId,
      ref: "Shop",
      required: function (this: any) {
        return this.assignmentType === "legacy";
      },
    },

    shopOrderId: {
      type: Schema.Types.ObjectId,
      required: function (this: any) {
        return this.assignmentType === "legacy";
      },
    },

    pickupCode: {
      type: String,
      unique: true,
      sparse: true,
      trim: true,
    },

    // Combined multi-restaurant pickup stops
    pickups: {
      type: [pickupStopSchema],
      default: [],
      validate: [
        {
          validator: function (this: any, val: any[]) {
            if (this.assignmentType === "combined") {
              return Array.isArray(val) && val.length > 0;
            }
            return true;
          },
          message:
            "Combined delivery assignment must contain at least one pickup stop",
        },
        {
          validator: function (val: any[]) {
            if (!Array.isArray(val) || val.length <= 1) return true;
            const ids = val
              .map((p) => p.shopOrderId?.toString())
              .filter(Boolean);
            return new Set(ids).size === ids.length;
          },
          message:
            "Each pickup stop in an assignment must have a unique shopOrderId",
        },
        {
          validator: function (val: any[]) {
            if (!Array.isArray(val) || val.length <= 1) return true;
            const codes = val
              .map((p) =>
                typeof p.pickupCode === "string" ? p.pickupCode.trim() : "",
              )
              .filter(Boolean);
            return new Set(codes).size === codes.length;
          },
          message:
            "Each pickup stop in an assignment must have a unique pickupCode",
        },
      ],
    },

    assignedTo: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    broadcastedTo: {
      type: [broadcastSchema],
      default: [],
    },

    status: {
      type: String,
      enum: [
        "available",
        "accepted",
        "collecting",
        "pickedUp",
        "delivered",
        "cancelled",
      ],
      default: "available",
      required: true,
    },

    deliveryOtp: {
      type: String,
      trim: true,
    },

    deliveryOtpExpiresAt: {
      type: Date,
    },

    deliveryAddress: {
      text: { type: String },
      latitude: { type: Number },
      longitude: { type: Number },
    },

    acceptedAt: {
      type: Date,
    },

    pickedUpAt: {
      type: Date,
    },

    deliveredAt: {
      type: Date,
    },

    cancelledAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
  },
);

// Prevent duplicate legacy assignments for the same parent order and shop order.
deliveryAssignmentSchema.index(
  { orderId: 1, shopOrderId: 1 },
  {
    unique: true,
    partialFilterExpression: { shopOrderId: { $exists: true } },
  },
);

// Allow only one combined delivery assignment per parent order.
deliveryAssignmentSchema.index(
  { orderId: 1 },
  {
    unique: true,
    partialFilterExpression: { assignmentType: "combined" },
  },
);

// Prevent duplicate pickup codes across different assignment documents.
deliveryAssignmentSchema.index(
  { "pickups.pickupCode": 1 },
  {
    unique: true,
    partialFilterExpression: {
      "pickups.pickupCode": { $type: "string" },
    },
  },
);

// Query optimization indexes
deliveryAssignmentSchema.index({ "pickups.shop": 1 });
deliveryAssignmentSchema.index({ "pickups.shopOrderId": 1 });
deliveryAssignmentSchema.index({ assignedTo: 1, status: 1 });
deliveryAssignmentSchema.index({ status: 1 });

/**
 * Checks whether an assignment is a new-format combined multi-pickup assignment.
 */
export const isCombinedAssignment = (
  assignment: Partial<IDeliveryAssignment> | null | undefined,
): boolean => {
  if (!assignment) return false;
  return (
    assignment.assignmentType === "combined" ||
    (Array.isArray(assignment.pickups) && assignment.pickups.length > 0)
  );
};

/**
 * Returns all participating shop ObjectIds for either legacy or combined assignments.
 */
export const getAssignmentShopIds = (
  assignment: Partial<IDeliveryAssignment> | null | undefined,
): mongoose.Types.ObjectId[] => {
  if (!assignment) return [];
  if (isCombinedAssignment(assignment) && Array.isArray(assignment.pickups)) {
    return assignment.pickups
      .map((p) => p.shop)
      .filter((s): s is mongoose.Types.ObjectId => Boolean(s));
  }
  return assignment.shopId ? [assignment.shopId] : [];
};

/**
 * Returns all participating shopOrder ObjectIds for either legacy or combined assignments.
 */
export const getAssignmentShopOrderIds = (
  assignment: Partial<IDeliveryAssignment> | null | undefined,
): mongoose.Types.ObjectId[] => {
  if (!assignment) return [];
  if (isCombinedAssignment(assignment) && Array.isArray(assignment.pickups)) {
    return assignment.pickups
      .map((p) => p.shopOrderId)
      .filter((so): so is mongoose.Types.ObjectId => Boolean(so));
  }
  return assignment.shopOrderId ? [assignment.shopOrderId] : [];
};

/**
 * Determines whether all pickup stops for an assignment are completed (pickedUp or cancelled).
 */
export const areAllPickupsCompleted = (
  assignment: Partial<IDeliveryAssignment> | null | undefined,
): boolean => {
  if (!assignment) return false;
  if (isCombinedAssignment(assignment) && Array.isArray(assignment.pickups)) {
    if (assignment.pickups.length === 0) return false;
    return assignment.pickups.every(
      (p) => p.status === "pickedUp" || p.status === "cancelled",
    );
  }
  return assignment.status === "pickedUp" || assignment.status === "delivered";
};

export const DeliveryAssignment = mongoose.model<IDeliveryAssignment>(
  "DeliveryAssignment",
  deliveryAssignmentSchema,
);
