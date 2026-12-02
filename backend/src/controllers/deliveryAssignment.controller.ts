import mongoose from "mongoose";
import type { Response } from "express";
import {
  DeliveryAssignment,
  isCombinedAssignment,
  areAllPickupsCompleted,
} from "../models/deliveryAssignment.model.js";
import { Order } from "../models/order.model.js";
import { User } from "../models/user.model.js";
import { Shop } from "../models/shop.modal.js";
import type { AuthRequest } from "../types/types.js";
import generateBase62Code from "../util/generateBase62Code.js";
import generateDeliveryOtp from "../util/generateDeliveryOtp.js";
import sendEmail from "../util/sendEmail.js";
import getDeliveryOtpEmail from "../util/emailTemplates/deliveryOtpEmail.js";
import { calculateParentOrderStatus } from "../util/orderStatus.util.js";

// get available delivery assignments
export const getAvailableDeliveryAssignments = async (
  req: AuthRequest,
  res: Response,
) => {
  try {
    // Get the authenticated delivery boy.
    const deliveryBoyId = req.userId;

    // Require authentication.
    if (!deliveryBoyId) {
      return res.status(401).json({
        success: false,
        message: "User is not authenticated",
      });
    }

    // Confirm the user exists.
    const deliveryBoy = await User.findById(deliveryBoyId).select("role");

    // Reject missing users.
    if (!deliveryBoy) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    // Allow only delivery boys to view assignments.
    if (deliveryBoy.role !== "deliveryBoy") {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to access delivery assignments",
      });
    }

    // Find assignments broadcast to this delivery boy.
    // Supports both legacy and combined assignments.
    const assignments = await DeliveryAssignment.find({
      assignedTo: null,
      status: "available",
      broadcastedTo: {
        $elemMatch: {
          deliveryBoy: deliveryBoyId,
          status: "notified",
        },
      },
    })
      .populate("orderId", "user deliveryAddress pricing shopOrders")
      .populate("shopId", "name address location")
      .sort({ createdAt: -1 })
      .lean();

    // Format assignments for the frontend.
    const formattedAssignments = assignments.map((assignment: any) => {
      const order = assignment.orderId as any;

      if (isCombinedAssignment(assignment)) {
        const firstPickup = assignment.pickups[0];
        const allItems = assignment.pickups.flatMap((p: any) => p.items || []);
        const totalItemsAmount = assignment.pickups.reduce(
          (sum: number, p: any) => sum + (p.itemTotal || 0),
          0,
        );

        return {
          deliveryAssignmentId: assignment._id.toString(),
          assignmentType: "combined",
          orderId: order?._id?.toString() ?? assignment.orderId?.toString(),
          shopOrderId: firstPickup?.shopOrderId?.toString() ?? "",
          totalPickups: assignment.pickups.length,
          pickups: assignment.pickups.map((p: any) => ({
            shopId: p.shop?.toString(),
            shopOrderId: p.shopOrderId?.toString(),
            shopName: p.shopName || "",
            shopAddress: p.shopAddress || "",
            shopLocation: p.shopLocation || null,
            items: p.items || [],
            itemTotal: p.itemTotal || 0,
            status: p.status,
            sequence: p.sequence,
          })),
          shop: {
            name:
              assignment.pickups
                .map((p: any) => p.shopName)
                .filter(Boolean)
                .join(", ") || firstPickup?.shopName || "",
            address: firstPickup?.shopAddress || "",
            location: firstPickup?.shopLocation || null,
          },
          deliveryAddress: order?.deliveryAddress || assignment.deliveryAddress,
          items: allItems,
          itemTotal: totalItemsAmount,
          totalAmount:
            order?.pricing?.totalAmount ??
            totalItemsAmount + (order?.pricing?.deliveryFee || 0),
        };
      }

      // Legacy format
      const shop = assignment.shopId as any;
      const shopOrder = order?.shopOrders?.find(
        (candidate: any) =>
          candidate._id.toString() === assignment.shopOrderId?.toString(),
      );

      return {
        deliveryAssignmentId: assignment._id.toString(),
        assignmentType: "legacy",
        orderId: order?._id?.toString() ?? assignment.orderId?.toString(),
        shopOrderId: assignment.shopOrderId?.toString() ?? "",

        shop: {
          name: shop?.name ?? "",
          address: shop?.address ?? "",
          location: shop?.location ?? null,
        },

        deliveryAddress: order?.deliveryAddress,

        items: shopOrder?.items ?? [],

        itemTotal: shopOrder?.itemTotal ?? 0,
      };
    });

    return res.status(200).json({
      success: true,
      assignments: formattedAssignments,
    });
  } catch (error) {
    // Handle unexpected errors.
    console.error("getAvailableDeliveryAssignments:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch available delivery assignments",
    });
  }
};

// accept delivery assignment
export const acceptDeliveryAssignment = async (
  req: AuthRequest,
  res: Response,
) => {
  try {
    // Read the authenticated user and assignment id.
    const deliveryBoyId = req.userId;
    const { deliveryAssignmentId } = req.params;

    // Require authentication.
    if (!deliveryBoyId) {
      return res.status(401).json({
        success: false,
        message: "User is not authenticated",
      });
    }

    // Confirm the user exists.
    const deliveryBoy = await User.findById(deliveryBoyId).select("role");

    // Reject missing users.
    if (!deliveryBoy) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    // Allow only delivery boys to accept assignments.
    if (deliveryBoy.role !== "deliveryBoy") {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to accept delivery assignments",
      });
    }

    // Validate the assignment id.
    if (
      typeof deliveryAssignmentId !== "string" ||
      !mongoose.Types.ObjectId.isValid(deliveryAssignmentId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid delivery assignment id is required",
      });
    }

    const candidate = await DeliveryAssignment.findById(deliveryAssignmentId);
    if (!candidate) {
      return res.status(404).json({
        success: false,
        message: "Delivery assignment not found",
      });
    }

    if (candidate.status !== "available" || candidate.assignedTo !== null) {
      return res.status(409).json({
        success: false,
        message: "Delivery assignment is no longer available",
      });
    }

    // Generate acceptance details.
    const acceptedAt = new Date();

    let assignment: any;

    if (isCombinedAssignment(candidate)) {
      // Combined assignment: generate a different unique pickupCode for every restaurant stop in pickups[]
      const generatedCodes = new Set<string>();
      while (generatedCodes.size < candidate.pickups.length) {
        generatedCodes.add(generateBase62Code());
      }
      const codeList = Array.from(generatedCodes);

      const updatedPickups = candidate.pickups.map((p: any, idx: number) => {
        const raw = typeof p.toObject === "function" ? p.toObject() : p;
        return {
          ...raw,
          pickupCode: codeList[idx],
          pickupCodeGeneratedAt: acceptedAt,
          status: "pending",
        };
      });

      assignment = await DeliveryAssignment.findOneAndUpdate(
        {
          _id: deliveryAssignmentId,
          assignedTo: null,
          status: "available",
          broadcastedTo: {
            $elemMatch: {
              deliveryBoy: deliveryBoyId,
              status: "notified",
            },
          },
        },
        {
          $set: {
            assignedTo: deliveryBoyId,
            status: "accepted",
            acceptedAt,
            pickups: updatedPickups,
            "broadcastedTo.$[deliveryBoy].status": "accepted",
          },
        },
        {
          arrayFilters: [
            {
              "deliveryBoy.deliveryBoy": deliveryBoyId,
              "deliveryBoy.status": "notified",
            },
          ],
          returnDocument: "after",
        },
      ).populate("orderId", "user deliveryAddress pricing shopOrders");
    } else {
      // Legacy assignment acceptance
      const pickupCode = generateBase62Code();

      assignment = await DeliveryAssignment.findOneAndUpdate(
        {
          _id: deliveryAssignmentId,
          assignedTo: null,
          status: "available",
          $or: [
            { assignmentType: "legacy" },
            { assignmentType: { $exists: false } },
          ],
          broadcastedTo: {
            $elemMatch: {
              deliveryBoy: deliveryBoyId,
              status: "notified",
            },
          },
        },
        {
          $set: {
            assignedTo: deliveryBoyId,
            status: "accepted",
            acceptedAt,
            pickupCode,
            "broadcastedTo.$[deliveryBoy].status": "accepted",
          },
        },
        {
          arrayFilters: [
            {
              "deliveryBoy.deliveryBoy": deliveryBoyId,
              "deliveryBoy.status": "notified",
            },
          ],
          returnDocument: "after",
        },
      )
        .populate("orderId", "user deliveryAddress pricing shopOrders")
        .populate("shopId", "name address location");
    }

    // Prevent accepting an assignment claimed by someone else.
    if (!assignment) {
      return res.status(409).json({
        success: false,
        message: "Delivery assignment is no longer available",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Delivery assignment accepted successfully",
      assignment,
    });
  } catch (error) {
    // Handle unexpected errors.
    console.error("acceptDeliveryAssignment:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to accept delivery assignment",
    });
  }
};

// get active delivery assignments
export const getMyActiveDeliveries = async (
  req: AuthRequest,
  res: Response,
) => {
  try {
    // Get the authenticated delivery boy.
    const deliveryBoyId = req.userId;

    // Require authentication.
    if (!deliveryBoyId) {
      return res.status(401).json({
        success: false,
        message: "User is not authenticated",
      });
    }

    // Confirm the user exists.
    const deliveryBoy = await User.findById(deliveryBoyId).select("role");

    // Reject missing users.
    if (!deliveryBoy) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    // Allow only delivery boys to view active deliveries.
    if (deliveryBoy.role !== "deliveryBoy") {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to access delivery assignments",
      });
    }

    // Find the delivery boy's active assignments (accepted, collecting, or pickedUp).
    const assignments = await DeliveryAssignment.find({
      assignedTo: deliveryBoyId,
      status: {
        $in: ["accepted", "collecting", "pickedUp"],
      },
    })
      .populate("orderId", "user deliveryAddress pricing shopOrders")
      .populate("shopId", "name address location")
      .sort({ acceptedAt: -1 })
      .lean();

    // Format assignments for the frontend.
    const formattedAssignments = assignments.map((assignment: any) => {
      const order = assignment.orderId as any;

      if (isCombinedAssignment(assignment)) {
        const firstPickup = assignment.pickups[0];
        const allItems = assignment.pickups.flatMap((p: any) => p.items || []);
        const totalItemAmount = assignment.pickups.reduce(
          (sum: number, p: any) => sum + (p.itemTotal || 0),
          0,
        );

        return {
          deliveryAssignmentId: assignment._id.toString(),
          assignmentType: "combined",
          orderId: order?._id?.toString() ?? assignment.orderId?.toString(),
          status: assignment.status,
          totalPickups: assignment.pickups.length,
          pickups: assignment.pickups.map((p: any) => ({
            shopId: p.shop?.toString(),
            shopOrderId: p.shopOrderId?.toString(),
            shopName: p.shopName || "",
            shopAddress: p.shopAddress || "",
            shopLocation: p.shopLocation || null,
            items: p.items || [],
            itemTotal: p.itemTotal || 0,
            status: p.status,
            sequence: p.sequence,
            pickupCode: p.pickupCode,
            pickedUpAt: p.pickedUpAt,
          })),
          deliveryAddress: order?.deliveryAddress || assignment.deliveryAddress,
          shopOrderId: firstPickup?.shopOrderId?.toString() ?? "",
          pickupCode: firstPickup?.pickupCode,
          shop: {
            name:
              assignment.pickups
                .map((p: any) => p.shopName)
                .filter(Boolean)
                .join(", ") || "",
            address: firstPickup?.shopAddress || "",
            location: firstPickup?.shopLocation || null,
          },
          items: allItems,
          itemTotal: totalItemAmount,
        };
      }

      // Legacy format
      const shop = assignment.shopId as any;
      const shopOrder = order?.shopOrders?.find(
        (candidate: any) =>
          candidate._id.toString() === assignment.shopOrderId?.toString(),
      );

      return {
        deliveryAssignmentId: assignment._id.toString(),
        assignmentType: "legacy",
        orderId: order?._id?.toString() ?? assignment.orderId?.toString(),
        shopOrderId: assignment.shopOrderId?.toString() ?? "",
        pickupCode: assignment.pickupCode,

        shop: {
          name: shop?.name ?? "",
          address: shop?.address ?? "",
          location: shop?.location ?? null,
        },

        deliveryAddress: order?.deliveryAddress,

        items: shopOrder?.items ?? [],

        itemTotal: shopOrder?.itemTotal ?? 0,

        status: assignment.status,
      };
    });

    return res.status(200).json({
      success: true,
      assignments: formattedAssignments,
    });
  } catch (error) {
    // Handle unexpected errors.
    console.error("getMyActiveDeliveries:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch active delivery assignments",
    });
  }
};

// verify code for pickup

export const verifyPickupCode = async (req: AuthRequest, res: Response) => {
  try {
    // Read the authenticated owner and submitted code/identifiers.
    const ownerId = req.userId;
    const { pickupCode, deliveryAssignmentId, shopOrderId } = req.body as {
      pickupCode?: unknown;
      deliveryAssignmentId?: unknown;
      shopOrderId?: unknown;
    };

    // Require authentication.
    if (!ownerId) {
      return res.status(401).json({
        success: false,
        message: "User is not authenticated",
      });
    }

    // Confirm the user exists.
    const owner = await User.findById(ownerId).select("role");

    // Reject missing users.
    if (!owner) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    // Allow only restaurant owners to verify pickup codes.
    if (owner.role !== "owner") {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to verify pickup codes",
      });
    }

    // Validate the submitted pickup code.
    if (typeof pickupCode !== "string" || !pickupCode.trim()) {
      return res.status(400).json({
        success: false,
        message: "Pickup code is required",
      });
    }

    const trimmedCode = pickupCode.trim();

    // =========================================================================
    // BRANCH A: COMBINED ASSIGNMENT PICKUP VERIFICATION
    // Identified by presence of deliveryAssignmentId and shopOrderId
    // =========================================================================
    if (
      typeof deliveryAssignmentId === "string" &&
      deliveryAssignmentId.trim() &&
      typeof shopOrderId === "string" &&
      shopOrderId.trim()
    ) {
      if (
        !mongoose.Types.ObjectId.isValid(deliveryAssignmentId) ||
        !mongoose.Types.ObjectId.isValid(shopOrderId)
      ) {
        return res.status(400).json({
          success: false,
          message: "Valid deliveryAssignmentId and shopOrderId are required",
        });
      }

      const MAX_RETRIES = 10;
      let attempt = 0;

      while (attempt < MAX_RETRIES) {
        const assignment = await DeliveryAssignment.findById(deliveryAssignmentId);
        if (!assignment) {
          return res.status(404).json({
            success: false,
            message: "Delivery assignment not found",
          });
        }

        if (!assignment.assignedTo) {
          return res.status(409).json({
            success: false,
            message: "Delivery assignment is not assigned to a delivery boy",
          });
        }

        if (
          assignment.status !== "accepted" &&
          assignment.status !== "collecting" &&
          assignment.status !== "pickedUp"
        ) {
          return res.status(409).json({
            success: false,
            message: "Delivery assignment is not in an active pickup state",
          });
        }

        const pickupStop = assignment.pickups.find(
          (p) => p.shopOrderId?.toString() === shopOrderId,
        );

        if (!pickupStop) {
          return res.status(404).json({
            success: false,
            message: "Pickup stop not found for this shop order",
          });
        }

        // Verify that the authenticated owner manages this restaurant
        const shop = await Shop.findById(pickupStop.shop);
        if (!shop || shop.owner.toString() !== ownerId) {
          return res.status(403).json({
            success: false,
            message: "You are not authorized to verify this pickup",
          });
        }

        // Check if this pickup has already been completed
        if (pickupStop.status === "pickedUp") {
          return res.status(409).json({
            success: false,
            message: "Pickup has already been completed for this restaurant",
          });
        }

        // Validate the pickup code
        if (pickupStop.pickupCode !== trimmedCode) {
          return res.status(400).json({
            success: false,
            message: "Invalid pickup code",
          });
        }

        // Determine if confirming this pickup completes all required pickups
        const requiredPickups = assignment.pickups.filter(
          (p) => p.status !== "cancelled",
        );
        const willAllBePickedUp =
          requiredPickups.length > 0 &&
          requiredPickups.every((p) =>
            p.shopOrderId.toString() === shopOrderId
              ? true
              : p.status === "pickedUp",
          );

        const now = new Date();
        const setFields: Record<string, any> = {
          "pickups.$[stop].status": "pickedUp",
          "pickups.$[stop].pickedUpAt": now,
        };

        if (willAllBePickedUp) {
          setFields.status = "pickedUp";
          if (!assignment.pickedUpAt) {
            setFields.pickedUpAt = now;
          }
        } else if (assignment.status === "accepted") {
          setFields.status = "collecting";
        }

        // Atomic targeted update with version check
        const filter: Record<string, any> = {
          _id: deliveryAssignmentId,
          status: { $in: ["accepted", "collecting", "pickedUp"] },
          pickups: {
            $elemMatch: {
              shopOrderId: pickupStop.shopOrderId,
              status: { $ne: "pickedUp" },
            },
          },
        };

        if (typeof assignment.__v === "number") {
          filter.__v = assignment.__v;
        }

        let updatedAssignment = await DeliveryAssignment.findOneAndUpdate(
          filter,
          {
            $set: setFields,
            $inc: { __v: 1 },
          },
          {
            arrayFilters: [{ "stop.shopOrderId": pickupStop.shopOrderId }],
            returnDocument: "after",
          },
        );

        if (!updatedAssignment) {
          // Concurrency conflict occurred (another update modified the document/version).
          // Reload the latest assignment on the next iteration and retry.
          attempt++;
          if (attempt >= MAX_RETRIES) {
            return res.status(409).json({
              success: false,
              message:
                "Unable to complete pickup verification due to concurrent updates. Please retry.",
            });
          }
          await new Promise((resolve) => setTimeout(resolve, 10 * attempt));
          continue;
        }

        // Post-update safety check: If all required pickups are completed but status is not "pickedUp",
        // align the status atomically so OTP gating is unblocked
        if (
          updatedAssignment.status !== "pickedUp" &&
          areAllPickupsCompleted(updatedAssignment)
        ) {
          const finalized = await DeliveryAssignment.findOneAndUpdate(
            {
              _id: deliveryAssignmentId,
              status: { $ne: "pickedUp" },
              pickups: {
                $not: {
                  $elemMatch: {
                    status: { $nin: ["pickedUp", "cancelled"] },
                  },
                },
              },
            },
            {
              $set: {
                status: "pickedUp",
                pickedUpAt: now,
              },
              $inc: { __v: 1 },
            },
            { returnDocument: "after" },
          );
          if (finalized) {
            updatedAssignment = finalized;
          }
        }

        const updatedStop = updatedAssignment.pickups.find(
          (p: any) => p.shopOrderId?.toString() === shopOrderId,
        );

        return res.status(200).json({
          success: true,
          message: "Pickup verified and confirmed successfully",
          assignment: {
            deliveryAssignmentId: updatedAssignment._id.toString(),
            assignmentType: "combined",
            orderId: updatedAssignment.orderId.toString(),
            shopOrderId: pickupStop.shopOrderId.toString(),
            shopId: pickupStop.shop.toString(),
            pickupStatus: updatedStop?.status ?? "pickedUp",
            assignmentStatus: updatedAssignment.status,
            pickedUpAt: updatedStop?.pickedUpAt ?? now,
          },
        });
      }
    }

    // =========================================================================
    // BRANCH B: LEGACY PICKUP VERIFICATION (Read-Only)
    // Preserves existing legacy contract: verifies code and returns metadata
    // =========================================================================
    const assignment = await DeliveryAssignment.findOne({
      pickupCode: trimmedCode,
      status: "accepted",
      assignedTo: {
        $ne: null,
      },
      $or: [
        { assignmentType: "legacy" },
        { assignmentType: { $exists: false } },
      ],
    })
      .populate("orderId", "shopOrders")
      .populate("shopId", "owner")
      .populate("assignedTo", "role")
      .lean();

    // Reject invalid or unavailable codes.
    if (!assignment) {
      return res.status(404).json({
        success: false,
        message: "Invalid or unavailable pickup code",
      });
    }

    // Confirm the shop reference exists.
    const shop = assignment.shopId as any;

    // Reject assignments with missing shop data.
    if (!shop || !shop.owner) {
      return res.status(404).json({
        success: false,
        message: "Shop not found",
      });
    }

    // Verify that the owner manages this shop.
    if (shop.owner.toString() !== ownerId) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to verify this pickup",
      });
    }

    const order = assignment.orderId as any;
    const deliveryBoy = assignment.assignedTo as any;

    // Confirm the order and delivery boy references exist.
    if (!order || !deliveryBoy) {
      return res.status(404).json({
        success: false,
        message: "Delivery assignment details not found",
      });
    }

    // Confirm the assignment belongs to a delivery boy.
    if (deliveryBoy.role !== "deliveryBoy") {
      return res.status(409).json({
        success: false,
        message: "Delivery assignment is not assigned to a delivery boy",
      });
    }

    // Confirm the assignment points to this shop's order.
    const shopOrderExists = order.shopOrders?.some(
      (shopOrder: any) =>
        shopOrder._id.toString() === assignment.shopOrderId?.toString() &&
        shopOrder.shop.toString() === shop._id.toString(),
    );

    // Reject assignments with a missing shop order.
    if (!shopOrderExists) {
      return res.status(404).json({
        success: false,
        message: "Shop order not found",
      });
    }

    // Return identifiers for the existing owner order.
    return res.status(200).json({
      success: true,
      message: "Pickup code verified successfully",
      assignment: {
        deliveryAssignmentId: assignment._id.toString(),
        assignmentType: "legacy",
        orderId: order._id.toString(),
        shopOrderId: assignment.shopOrderId?.toString() ?? "",
        shopId: shop._id.toString(),
        deliveryBoyId: deliveryBoy._id.toString(),
        status: assignment.status,
      },
    });
  } catch (error) {
    // Handle unexpected errors.
    console.error("verifyPickupCode:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to verify pickup code",
    });
  }
};

// confirm pickup

export const confirmPickup = async (req: AuthRequest, res: Response) => {
  try {
    // Read the authenticated owner and assignment id.
    const ownerId = req.userId;
    const { deliveryAssignmentId } = req.params;

    // Require authentication.
    if (!ownerId) {
      return res.status(401).json({
        success: false,
        message: "User is not authenticated",
      });
    }

    // Confirm the user exists.
    const owner = await User.findById(ownerId).select("role");

    // Reject missing users.
    if (!owner) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    // Allow only restaurant owners to confirm pickup.
    if (owner.role !== "owner") {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to confirm pickup",
      });
    }

    // Validate the assignment id.
    if (
      typeof deliveryAssignmentId !== "string" ||
      !mongoose.Types.ObjectId.isValid(deliveryAssignmentId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid delivery assignment id is required",
      });
    }

    // Find the assignment.
    const assignment = await DeliveryAssignment.findOne({
      _id: deliveryAssignmentId,
      assignedTo: {
        $ne: null,
      },
    }).populate("shopId", "owner");

    // Reject missing assignments.
    if (!assignment) {
      return res.status(404).json({
        success: false,
        message: "Delivery assignment not found",
      });
    }

    // For combined assignments, pickups are verified and confirmed directly in verifyPickupCode
    if (isCombinedAssignment(assignment)) {
      return res.status(200).json({
        success: true,
        message: "Pickup confirmed successfully",
        assignment,
      });
    }

    // Legacy assignment confirm pickup
    if (assignment.status !== "accepted") {
      return res.status(409).json({
        success: false,
        message: "Delivery assignment is not assigned or accepted",
      });
    }

    // Confirm the shop reference exists.
    const shop = assignment.shopId as any;

    if (!shop || !shop.owner) {
      return res.status(404).json({
        success: false,
        message: "Shop not found",
      });
    }

    // Verify that the owner manages this shop.
    if (shop.owner.toString() !== ownerId) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to confirm this pickup",
      });
    }

    // Mark the legacy assignment as picked up and record the pickup time.
    assignment.status = "pickedUp";
    assignment.pickedUpAt = new Date();
    await assignment.save();

    return res.status(200).json({
      success: true,
      message: "Pickup confirmed successfully",
      assignment,
    });
  } catch (error) {
    // Handle unexpected errors.
    console.error("confirmPickup:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to confirm pickup",
    });
  }
};

// Request a delivery OTP
export const requestDeliveryOtp = async (req: AuthRequest, res: Response) => {
  try {
    // Read the authenticated delivery boy and assignment identifier.
    const deliveryBoyId = req.userId;
    const { deliveryAssignmentId } = req.params;

    // Require an authenticated user.
    if (!deliveryBoyId) {
      return res.status(401).json({
        success: false,
        message: "User is not authenticated",
      });
    }

    // Confirm that the authenticated user exists.
    const deliveryBoy = await User.findById(deliveryBoyId).select("role");

    if (!deliveryBoy) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    // Allow only delivery boys to request delivery OTPs.
    if (deliveryBoy.role !== "deliveryBoy") {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to request delivery OTPs",
      });
    }

    // Validate the delivery assignment identifier.
    if (
      typeof deliveryAssignmentId !== "string" ||
      !mongoose.Types.ObjectId.isValid(deliveryAssignmentId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid delivery assignment id is required",
      });
    }

    // Find the assignment assigned to the authenticated delivery boy.
    const assignment = await DeliveryAssignment.findOne({
      _id: deliveryAssignmentId,
      assignedTo: deliveryBoyId,
    }).populate({
      path: "orderId",
      select: "user",
      populate: {
        path: "user",
        select: "email name",
      },
    });

    // Reject unassigned or mismatched assignments.
    if (!assignment) {
      return res.status(409).json({
        success: false,
        message: "Delivery assignment is not assigned to you",
      });
    }

    // STRICT GATING:
    // For combined assignments, all required restaurant pickups must be completed
    if (isCombinedAssignment(assignment)) {
      if (!areAllPickupsCompleted(assignment) || assignment.status !== "pickedUp") {
        return res.status(409).json({
          success: false,
          message:
            "Cannot request delivery OTP until all restaurant pickups are completed",
        });
      }
    } else {
      // Legacy gating
      if (assignment.status !== "pickedUp") {
        return res.status(409).json({
          success: false,
          message: "Delivery assignment is not picked up or assigned to you",
        });
      }
    }

    // Read the customer from the populated order relationship.
    const order = assignment.orderId as any;
    const customer = order?.user as any;

    // Require a customer email before attempting to send the OTP.
    if (!customer?.email) {
      return res.status(404).json({
        success: false,
        message: "Customer email not found",
      });
    }

    // Generate and store the OTP on the delivery assignment.
    const deliveryOtp = generateDeliveryOtp();
    const deliveryOtpExpiresAt = new Date(Date.now() + 10 * 60 * 1000);

    assignment.deliveryOtp = deliveryOtp;
    assignment.deliveryOtpExpiresAt = deliveryOtpExpiresAt;
    await assignment.save();

    // Send the OTP to the customer through the shared email utility.
    const email = getDeliveryOtpEmail(deliveryOtp);

    await sendEmail({
      to: customer.email,
      ...email,
    });

    // Confirm that the OTP request was completed successfully.
    return res.status(200).json({
      success: true,
      message: "Delivery OTP sent successfully",
    });
  } catch (error) {
    // Log unexpected errors and return a server error response.
    console.error("requestDeliveryOtp:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to send delivery OTP",
    });
  }
};

// verify delivery OTP
export const verifyDeliveryOtp = async (req: AuthRequest, res: Response) => {
  try {
    // Read the authenticated delivery boy, assignment identifier, and OTP.
    const deliveryBoyId = req.userId;
    const { deliveryAssignmentId } = req.params;
    const { deliveryOtp } = req.body as { deliveryOtp?: unknown };

    // Require an authenticated user.
    if (!deliveryBoyId) {
      return res.status(401).json({
        success: false,
        message: "User is not authenticated",
      });
    }

    // Confirm that the authenticated user exists.
    const deliveryBoy = await User.findById(deliveryBoyId).select("role");

    if (!deliveryBoy) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    // Allow only delivery boys to verify delivery OTPs.
    if (deliveryBoy.role !== "deliveryBoy") {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to verify delivery OTPs",
      });
    }

    // Validate the delivery assignment identifier.
    if (
      typeof deliveryAssignmentId !== "string" ||
      !mongoose.Types.ObjectId.isValid(deliveryAssignmentId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid delivery assignment id is required",
      });
    }

    // Validate the submitted OTP.
    if (typeof deliveryOtp !== "string" || !deliveryOtp.trim()) {
      return res.status(400).json({
        success: false,
        message: "Delivery OTP is required",
      });
    }

    // Find the picked-up assignment belonging to the authenticated delivery boy.
    const assignment = await DeliveryAssignment.findOne({
      _id: deliveryAssignmentId,
      assignedTo: deliveryBoyId,
      status: "pickedUp",
    });

    // Reject assignments that are missing, unassigned, or not picked up yet.
    if (!assignment) {
      return res.status(409).json({
        success: false,
        message: "Delivery assignment is not picked up or assigned to you",
      });
    }

    // Ensure an OTP was requested and has not expired.
    if (
      !assignment.deliveryOtp ||
      !assignment.deliveryOtpExpiresAt ||
      assignment.deliveryOtpExpiresAt.getTime() <= Date.now()
    ) {
      assignment.deliveryOtp = undefined;
      assignment.deliveryOtpExpiresAt = undefined;

      await assignment.save();

      return res.status(409).json({
        success: false,
        message: "Delivery OTP is invalid or expired",
      });
    }

    // Compare the submitted OTP with the stored OTP.
    if (assignment.deliveryOtp !== deliveryOtp.trim()) {
      return res.status(400).json({
        success: false,
        message: "Invalid delivery OTP",
      });
    }

    // Load the linked parent order.
    const order = await Order.findById(assignment.orderId);

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    // Mark this assignment as delivered.
    assignment.status = "delivered";
    assignment.deliveredAt = new Date();
    assignment.deliveryOtp = undefined;
    assignment.deliveryOtpExpiresAt = undefined;

    // Update child shopOrders
    if (isCombinedAssignment(assignment)) {
      const pickupShopOrderIds = new Set(
        assignment.pickups.map((p) => p.shopOrderId.toString()),
      );

      for (const so of order.shopOrders) {
        // Only update shopOrders that belong to this assignment's pickups[]
        if (pickupShopOrderIds.has(so._id.toString())) {
          // Safety rule: Never overwrite a cancelled shopOrder!
          if (so.orderStatus !== "cancelled") {
            so.orderStatus = "delivered";
          }
        }
      }
    } else {
      // Legacy assignment update
      const targetShopOrder = order.shopOrders.find(
        (candidate) =>
          candidate._id.toString() === assignment.shopOrderId?.toString(),
      );
      if (targetShopOrder && targetShopOrder.orderStatus !== "cancelled") {
        targetShopOrder.orderStatus = "delivered";
      }
    }

    // Recalculate the parent order status using calculateParentOrderStatus utility
    const nextParentStatus = calculateParentOrderStatus(order.shopOrders);
    order.orderStatus = nextParentStatus;
    if (nextParentStatus === "delivered") {
      order.deliveredAt = new Date();
    }

    await Promise.all([assignment.save(), order.save()]);

    return res.status(200).json({
      success: true,
      message: "Delivery OTP verified successfully",
      assignment: {
        deliveryAssignmentId: assignment._id.toString(),
        assignmentType: assignment.assignmentType,
        orderId: assignment.orderId.toString(),
        shopOrderId: assignment.shopOrderId?.toString() ?? "",
        status: assignment.status,
        deliveredAt: assignment.deliveredAt,
      },
    });
  } catch (error) {
    // Handle unexpected errors.
    console.error("verifyDeliveryOtp:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to verify delivery OTP",
    });
  }
};

// get delivery assignments details

export const getDeliveryAssignmentDetails = async (
  req: AuthRequest,
  res: Response,
) => {
  try {
    // Read the authenticated owner and selected order identifiers.
    const ownerId = req.userId;
    const { orderId, shopOrderId } = req.params;

    // Require authentication.
    if (!ownerId) {
      return res.status(401).json({
        success: false,
        message: "User is not authenticated",
      });
    }

    // Confirm the authenticated user exists.
    const owner = await User.findById(ownerId).select("role");

    if (!owner) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    // Allow only restaurant owners to view delivery details.
    if (owner.role !== "owner") {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to access delivery details",
      });
    }

    // Validate the selected order identifiers.
    if (
      typeof orderId !== "string" ||
      !mongoose.Types.ObjectId.isValid(orderId) ||
      typeof shopOrderId !== "string" ||
      !mongoose.Types.ObjectId.isValid(shopOrderId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid order and shop order ids are required",
      });
    }

    // Load the assignment matching either legacy or combined stop.
    const assignment = await DeliveryAssignment.findOne({
      orderId,
      $or: [
        { shopOrderId },
        { "pickups.shopOrderId": shopOrderId },
      ],
    })
      .populate({
        path: "orderId",
        select: "user deliveryAddress pricing shopOrders",
        populate: { path: "user", select: "name email mobile" },
      })
      .populate("shopId", "name address location owner")
      .populate("assignedTo", "name email mobile role")
      .populate("broadcastedTo.deliveryBoy", "name email mobile role")
      .lean();

    if (!assignment) {
      return res.status(404).json({
        success: false,
        message: "Delivery assignment not found",
      });
    }

    const order = assignment.orderId as any;

    // Confirm the populated order exists.
    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    // Handle combined assignment details
    if (isCombinedAssignment(assignment)) {
      const pickupStop = assignment.pickups.find(
        (p: any) => p.shopOrderId?.toString() === shopOrderId,
      );

      if (!pickupStop) {
        return res.status(404).json({
          success: false,
          message: "Pickup stop not found",
        });
      }

      const shop = await Shop.findById(pickupStop.shop).lean();
      if (!shop || !shop.owner) {
        return res.status(404).json({
          success: false,
          message: "Shop not found",
        });
      }

      if (shop.owner.toString() !== ownerId) {
        return res.status(403).json({
          success: false,
          message: "You are not authorized to access this delivery",
        });
      }

      const shopOrder = order.shopOrders?.find(
        (candidate: any) => candidate._id.toString() === shopOrderId,
      );

      const broadcastedTo = (assignment.broadcastedTo as any[]).map(
        (broadcast) => ({
          deliveryBoy: broadcast.deliveryBoy,
          status: broadcast.status,
          notifiedAt: broadcast.notifiedAt,
        }),
      );

      const pickups = (assignment.pickups as any[]).map((p: any) => ({
        shopId: p.shop?.toString(),
        shopOrderId: p.shopOrderId?.toString(),
        shopName: p.shopName || "",
        shopAddress: p.shopAddress || "",
        status: p.status,
        sequence: p.sequence,
        pickedUpAt: p.pickedUpAt,
        isCurrentShop: p.shopOrderId?.toString() === shopOrderId,
      }));

      return res.status(200).json({
        success: true,
        assignment: {
          deliveryAssignmentId: assignment._id.toString(),
          assignmentType: "combined",
          orderId: order._id.toString(),
          shopOrderId,
          shopId: shop._id.toString(),
          shop,
          shopOrder,
          pickupStop,
          pickups,
          status: assignment.status,
          pickupStatus: pickupStop.status,
          assignedTo: assignment.assignedTo,
          acceptedBy: assignment.assignedTo,
          broadcastedTo,
          deliveryAddress: order?.deliveryAddress || assignment.deliveryAddress,
          customer: order?.user
            ? {
                name: order.user.name,
                mobile: order.user.mobile,
                email: order.user.email,
              }
            : null,
          createdAt: (assignment as any).createdAt,
          acceptedAt: assignment.acceptedAt,
          pickedUpAt: pickupStop.pickedUpAt || assignment.pickedUpAt,
          deliveredAt: assignment.deliveredAt,
        },
      });
    }

    // Legacy assignment details
    const shop = assignment.shopId as any;

    if (!shop || !shop.owner) {
      return res.status(404).json({
        success: false,
        message: "Shop not found",
      });
    }

    // Verify that the authenticated owner manages this shop.
    if (shop.owner.toString() !== ownerId) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to access this delivery",
      });
    }

    // Confirm that the assignment points to the selected shop order.
    const shopOrder = order.shopOrders?.find(
      (candidate: any) =>
        candidate._id.toString() === assignment.shopOrderId?.toString() &&
        candidate.shop.toString() === shop._id.toString(),
    );

    if (!shopOrder) {
      return res.status(404).json({
        success: false,
        message: "Shop order not found",
      });
    }

    // Return owner-facing assignment details without exposing OTP secrets.
    const broadcastedTo = (assignment.broadcastedTo as any[]).map(
      (broadcast) => ({
        deliveryBoy: broadcast.deliveryBoy,
        status: broadcast.status,
        notifiedAt: broadcast.notifiedAt,
      }),
    );

    return res.status(200).json({
      success: true,
      assignment: {
        deliveryAssignmentId: assignment._id.toString(),
        assignmentType: "legacy",
        orderId: order._id.toString(),
        shopOrderId: assignment.shopOrderId?.toString() ?? "",
        shopId: shop._id.toString(),
        shop,
        shopOrder,
        status: assignment.status,
        assignedTo: assignment.assignedTo,
        acceptedBy: assignment.assignedTo,
        broadcastedTo,
        deliveryAddress: order?.deliveryAddress || assignment.deliveryAddress,
        customer: order?.user
          ? {
              name: order.user.name,
              mobile: order.user.mobile,
              email: order.user.email,
            }
          : null,
        createdAt: (assignment as any).createdAt,
        acceptedAt: assignment.acceptedAt,
        pickedUpAt: assignment.pickedUpAt,
        deliveredAt: assignment.deliveredAt,
      },
    });
  } catch (error) {
    // Handle unexpected database or population errors.
    console.error("getDeliveryAssignmentDetails:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch delivery assignment details",
    });
  }
};

// Get delivery tracking details for the customer.
export const getUserDeliveryTracking = async (
  req: AuthRequest,
  res: Response,
) => {
  try {
    const userId = req.userId;
    const { orderId } = req.params;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "User is not authenticated",
      });
    }

    const user = await User.findById(userId).select("role");

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    if (user.role !== "user") {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to access delivery tracking",
      });
    }

    if (
      typeof orderId !== "string" ||
      !mongoose.Types.ObjectId.isValid(orderId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid order id is required",
      });
    }

    // Verify that this order belongs to the authenticated customer.
    const order = await Order.findOne({
      _id: orderId,
      user: userId,
    })
      .select("_id")
      .lean();

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    // Get all delivery assignments belonging to this order.
    const assignments = await DeliveryAssignment.find({
      orderId,
    })
      .populate("assignedTo", "name email mobile role currentLocation")
      .lean();

    if (assignments.length === 0) {
      return res.status(404).json({
        success: false,
        message: "No delivery assignments found for this order",
      });
    }

    const tracking = assignments.map((assignment: any) => {
      const deliveryBoy = assignment.assignedTo as any;

      if (isCombinedAssignment(assignment)) {
        return {
          deliveryAssignmentId: assignment._id.toString(),
          assignmentType: "combined",
          orderId: assignment.orderId.toString(),
          status: assignment.status,
          totalPickups: assignment.pickups.length,
          pickups: assignment.pickups.map((p: any) => ({
            shopId: p.shop?.toString(),
            shopOrderId: p.shopOrderId?.toString(),
            shopName: p.shopName,
            status: p.status,
            pickedUpAt: p.pickedUpAt,
          })),
          deliveryBoy: deliveryBoy
            ? {
                id: deliveryBoy._id.toString(),
                name: deliveryBoy.name,
                mobile: deliveryBoy.mobile,
                currentLocation: deliveryBoy.currentLocation ?? null,
              }
            : null,
          acceptedAt: assignment.acceptedAt,
          pickedUpAt: assignment.pickedUpAt,
          deliveredAt: assignment.deliveredAt,
        };
      }

      return {
        deliveryAssignmentId: assignment._id.toString(),
        assignmentType: "legacy",
        orderId: assignment.orderId.toString(),
        shopOrderId: assignment.shopOrderId?.toString() ?? "",
        status: assignment.status,
        deliveryBoy: deliveryBoy
          ? {
              id: deliveryBoy._id.toString(),
              name: deliveryBoy.name,
              mobile: deliveryBoy.mobile,
              currentLocation: deliveryBoy.currentLocation ?? null,
            }
          : null,
        acceptedAt: assignment.acceptedAt,
        pickedUpAt: assignment.pickedUpAt,
        deliveredAt: assignment.deliveredAt,
      };
    });

    return res.status(200).json({
      success: true,
      tracking,
    });
  } catch (error) {
    console.error("getUserDeliveryTracking:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch delivery tracking details",
    });
  }
};
