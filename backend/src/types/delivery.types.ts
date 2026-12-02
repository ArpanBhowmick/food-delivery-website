import type mongoose from "mongoose";

export type DeliveryAssignmentStatus =
  | "available"
  | "accepted"
  | "collecting"
  | "pickedUp"
  | "delivered"
  | "cancelled";

export type PickupStopStatus =
  | "pending"
  | "verified"
  | "pickedUp"
  | "cancelled";

export type AssignmentFormat = "legacy" | "combined";

export interface IBroadcast {
  deliveryBoy: mongoose.Types.ObjectId;
  status: "notified" | "accepted" | "unavailable";
  notifiedAt: Date;
}

export interface IPickupStopItem {
  item: mongoose.Types.ObjectId;
  name: string;
  image?: string | undefined;
  price: number;
  quantity: number;
  subtotal: number;
}

export interface IPickupStop {
  _id?: mongoose.Types.ObjectId | undefined;
  shop: mongoose.Types.ObjectId;
  shopOrderId: mongoose.Types.ObjectId;
  status: PickupStopStatus;
  pickupCode?: string | undefined;
  pickupCodeGeneratedAt?: Date | undefined;
  sequence?: number | undefined;
  shopName?: string | undefined;
  shopAddress?: string | undefined;
  shopLocation?:
    | {
        type: "Point";
        coordinates: [number, number];
      }
    | undefined;
  items?: IPickupStopItem[] | undefined;
  itemTotal?: number | undefined;
  verifiedAt?: Date | undefined;
  pickedUpAt?: Date | undefined;
  notes?: string | undefined;
}

export interface IDeliveryAddressSnapshot {
  text: string;
  latitude: number;
  longitude: number;
}

export interface IDeliveryAssignment {
  orderId: mongoose.Types.ObjectId;
  assignmentType: AssignmentFormat;

  // Legacy fields (scalar shop references for backward compatibility)
  shopId?: mongoose.Types.ObjectId | undefined;
  shopOrderId?: mongoose.Types.ObjectId | undefined;
  pickupCode?: string | undefined;

  // Multi-restaurant combined pickup stops
  pickups: IPickupStop[];

  // Assigned rider
  assignedTo: mongoose.Types.ObjectId | null;

  // Notification broadcast list
  broadcastedTo: IBroadcast[];

  // Assignment lifecycle status
  status: DeliveryAssignmentStatus;

  // Single customer OTP lifecycle for combined order
  deliveryOtp?: string | undefined;
  deliveryOtpExpiresAt?: Date | undefined;

  // Delivery customer destination snapshot
  deliveryAddress?: IDeliveryAddressSnapshot | undefined;

  // Overall assignment lifecycle timestamps
  acceptedAt?: Date | undefined;
  pickedUpAt?: Date | undefined;
  deliveredAt?: Date | undefined;
  cancelledAt?: Date | undefined;
}
