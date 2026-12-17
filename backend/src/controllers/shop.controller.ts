import mongoose from "mongoose";
import type { Response } from "express";
import type { AuthRequest } from "../types/types.js";
import {
  deleteFromCloudinary,
  uploadToCloudinary,
} from "../util/cloudinaryUploadAndDel.js";
import { cleanupUploadedFile } from "../util/cleanupUploadedFile.js";
import { Shop } from "../models/shop.modal.js";
import { Item } from "../models/item.modal.js";
import { Order } from "../models/order.model.js";
import { DeliveryAssignment } from "../models/deliveryAssignment.model.js";
import { User } from "../models/user.model.js";
import {
  parseAndValidateCategoryTags,
  validateDescription,
  validateEditCoordinates,
  validateEditTextField,
} from "../validators/shop.validator.js";

// create shop
export const createShop = async (req: AuthRequest, res: Response) => {
  try {
    const {
      name,
      state,
      city,
      address,
      latitude,
      longitude,
      description,
      categoryTags,
    } = req.body;

    if (
      !name ||
      !state ||
      !city ||
      !address ||
      latitude === undefined ||
      longitude === undefined
    ) {
      return res.status(400).json({
        success: false,
        message: "Please fill all the fields",
      });
    }

    if (!req.userId) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized in shop creation as user id is missing",
      });
    }

    const descriptionResult = validateDescription(description);
    if (descriptionResult.error || descriptionResult.value === undefined) {
      cleanupUploadedFile(req.file?.path);
      return res.status(400).json({
        success: false,
        message: descriptionResult.error,
      });
    }

    const tagsResult = parseAndValidateCategoryTags(categoryTags);
    if (tagsResult.error || tagsResult.value === undefined) {
      cleanupUploadedFile(req.file?.path);
      return res.status(400).json({
        success: false,
        message: tagsResult.error,
      });
    }

    console.time("duplicate check");
    const existingShop = await Shop.findOne({
      owner: req.userId,
      name: name.trim(),
      address: address.trim(),
    });

    if (existingShop) {
      return res.status(409).json({
        message: "A restaurant with the same name and address already exists.",
      });
    }

    // upload image to cloudinary

    let image;

    console.timeEnd("duplicate check");

    console.time("cloudinary upload");
    if (req.file) {
      const uploadedImage = await uploadToCloudinary(req.file.path);

      image = {
        url: uploadedImage.secure_url,
        publicId: uploadedImage.public_id,
      };
    }

    console.timeEnd("cloudinary upload");

    console.time("shop create");

    const shop = await Shop.create({
      name,
      state,
      city,
      address,
      description: descriptionResult.value,
      categoryTags: tagsResult.value,
      owner: req.userId,
      location: {
        type: "Point",
        coordinates: [Number(longitude), Number(latitude)],
      },
      ...(image && { image }), //onlyif the image exist
    });

    console.timeEnd("shop create");

    console.time("populate");

    await shop.populate("owner");

    console.timeEnd("populate");

    return res.status(201).json({
      success: true,
      message: "Shop created successfully",
      shop,
    });
  } catch (error) {
    console.log(error);
    return res
      .status(500)
      .json({ success: false, message: `Internal Server Error ${error}` });
  }
};

// update shop

export const editShop = async (req: AuthRequest, res: Response) => {
  let uploadedNewPublicId: string | undefined;

  try {
    const { shopId } = req.params;

    const {
      name,
      state,
      city,
      address,
      description,
      categoryTags,
      latitude,
      longitude,
    } = req.body;

    const shop = await Shop.findById(shopId);

    if (!shop) {
      cleanupUploadedFile(req.file?.path);
      return res.status(404).json({
        success: false,
        message: "Shop not found",
      });
    }

    // check ownership

    if (shop.owner.toString() !== req.userId) {
      cleanupUploadedFile(req.file?.path);
      return res.status(403).json({
        success: false,
        message: "Unauthorized in shop update as user id is not the owner",
      });
    }

    // validate explicitly supplied fields before uploading image

    let validatedName: string | undefined;
    if (name !== undefined) {
      const nameResult = validateEditTextField(name, {
        label: "Restaurant name",
        minLength: 3,
        maxLength: 100,
      });
      if (nameResult.error || nameResult.value === undefined) {
        cleanupUploadedFile(req.file?.path);
        return res.status(400).json({
          success: false,
          message: nameResult.error,
        });
      }
      validatedName = nameResult.value;
    }

    let validatedState: string | undefined;
    if (state !== undefined) {
      const stateResult = validateEditTextField(state, {
        label: "State",
        minLength: 1,
      });
      if (stateResult.error || stateResult.value === undefined) {
        cleanupUploadedFile(req.file?.path);
        return res.status(400).json({
          success: false,
          message: stateResult.error,
        });
      }
      validatedState = stateResult.value;
    }

    let validatedCity: string | undefined;
    if (city !== undefined) {
      const cityResult = validateEditTextField(city, {
        label: "City",
        minLength: 1,
      });
      if (cityResult.error || cityResult.value === undefined) {
        cleanupUploadedFile(req.file?.path);
        return res.status(400).json({
          success: false,
          message: cityResult.error,
        });
      }
      validatedCity = cityResult.value;
    }

    let validatedAddress: string | undefined;
    if (address !== undefined) {
      const addressResult = validateEditTextField(address, {
        label: "Address",
        minLength: 10,
        maxLength: 300,
      });
      if (addressResult.error || addressResult.value === undefined) {
        cleanupUploadedFile(req.file?.path);
        return res.status(400).json({
          success: false,
          message: addressResult.error,
        });
      }
      validatedAddress = addressResult.value;
    }

    let validatedDescription: string | undefined;
    if (description !== undefined) {
      const descriptionResult = validateDescription(description);
      if (descriptionResult.error || descriptionResult.value === undefined) {
        cleanupUploadedFile(req.file?.path);
        return res.status(400).json({
          success: false,
          message: descriptionResult.error,
        });
      }
      validatedDescription = descriptionResult.value;
    }

    let validatedTags: string[] | undefined;
    if (categoryTags !== undefined) {
      const tagsResult = parseAndValidateCategoryTags(categoryTags);
      if (tagsResult.error || tagsResult.value === undefined) {
        cleanupUploadedFile(req.file?.path);
        return res.status(400).json({
          success: false,
          message: tagsResult.error,
        });
      }
      validatedTags = tagsResult.value;
    }

    let validatedCoordinates: [number, number] | undefined;
    if (latitude !== undefined || longitude !== undefined) {
      const coordsResult = validateEditCoordinates(latitude, longitude);
      if (coordsResult.error || !coordsResult.coordinates) {
        cleanupUploadedFile(req.file?.path);
        return res.status(400).json({
          success: false,
          message: coordsResult.error,
        });
      }
      validatedCoordinates = coordsResult.coordinates;
    }

    // Prevent duplicate restaurant name + address combinations for the same owner
    if (validatedName !== undefined || validatedAddress !== undefined) {
      const nextName = (validatedName ?? shop.name).trim();
      const nextAddress = (validatedAddress ?? shop.address).trim();

      if (
        nextName !== shop.name.trim() ||
        nextAddress !== shop.address.trim()
      ) {
        const duplicateShop = await Shop.findOne({
          owner: shop.owner,
          name: nextName,
          address: nextAddress,
          _id: { $ne: shop._id },
        });

        if (duplicateShop) {
          cleanupUploadedFile(req.file?.path);
          return res.status(409).json({
            success: false,
            message:
              "A restaurant with the same name and address already exists.",
          });
        }
      }
    }

    const previousImagePublicId = shop.image?.publicId;

    // Upload replacement image only after all validation & duplicate checks pass
    if (req.file) {
      const uploadedImage = await uploadToCloudinary(req.file.path);
      uploadedNewPublicId = uploadedImage.public_id;

      shop.image = {
        url: uploadedImage.secure_url,
        publicId: uploadedImage.public_id,
      };
    }

    if (validatedName !== undefined) shop.name = validatedName;
    if (validatedState !== undefined) shop.state = validatedState;
    if (validatedCity !== undefined) shop.city = validatedCity;
    if (validatedAddress !== undefined) shop.address = validatedAddress;
    if (validatedDescription !== undefined) {
      shop.description = validatedDescription;
    }
    if (validatedTags !== undefined) {
      shop.categoryTags = validatedTags;
    }
    if (validatedCoordinates !== undefined) {
      shop.location = {
        type: "Point",
        coordinates: validatedCoordinates,
      };
    }

    await shop.save();

    // Delete old Cloudinary asset only after the database save succeeds
    if (
      uploadedNewPublicId &&
      previousImagePublicId &&
      previousImagePublicId !== uploadedNewPublicId
    ) {
      try {
        await deleteFromCloudinary(previousImagePublicId);
      } catch (deleteError) {
        console.error(
          "Failed to delete previous shop image from Cloudinary:",
          deleteError,
        );
      }
    }

    return res.status(200).json({
      success: true,
      message: "Shop updated successfully",
      shop,
    });
  } catch (error) {
    console.log(error);
    cleanupUploadedFile(req.file?.path);

    if (uploadedNewPublicId) {
      try {
        await deleteFromCloudinary(uploadedNewPublicId);
      } catch (rollbackError) {
        console.error(
          "Failed to roll back uploaded shop image from Cloudinary:",
          rollbackError,
        );
      }
    }

    if (error instanceof mongoose.Error.ValidationError) {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    return res.status(500).json({
      success: false,
      message: "update shop failed",
    });
  }
};

// delete shop

export const deleteShop = async (req: AuthRequest, res: Response) => {
  try {
    if (!req.userId) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized in shop deletion as user id is missing",
      });
    }

    const { shopId } = req.params;

    if (
      typeof shopId !== "string" ||
      !mongoose.Types.ObjectId.isValid(shopId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid shop id",
      });
    }

    const user = await User.findById(req.userId).select("role");

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    if (user.role !== "owner") {
      return res.status(403).json({
        success: false,
        message: "Only owners can delete shops",
      });
    }

    const shop = await Shop.findById(shopId);

    if (!shop) {
      return res.status(404).json({
        success: false,
        message: "Shop not found",
      });
    }

    if (shop.owner.toString() !== req.userId) {
      return res.status(403).json({
        success: false,
        message: "Unauthorized in shop deletion as user id is not the owner",
      });
    }

    // Reject while any of this shop's entries inside an order is still
    // unresolved. $elemMatch keeps the shop and status conditions on the
    // same shopOrders entry, so another shop's entry cannot match for us.
    const unresolvedOrder = await Order.findOne({
      shopOrders: {
        $elemMatch: {
          shop: shop._id,
          orderStatus: { $in: ["placed", "preparing", "outForDelivery"] },
        },
      },
    });

    if (unresolvedOrder) {
      return res.status(409).json({
        success: false,
        message:
          "Shop has unresolved orders and cannot be deleted or deactivated",
      });
    }

    // Reject while a delivery assignment for this shop is still open.
    const unresolvedAssignment = await DeliveryAssignment.findOne({
      $or: [{ shopId: shop._id }, { "pickups.shop": shop._id }],
      status: { $in: ["available", "accepted", "collecting", "pickedUp"] },
    });

    if (unresolvedAssignment) {
      return res.status(409).json({
        success: false,
        message:
          "Shop has unresolved delivery assignments and cannot be deleted or deactivated",
      });
    }

    // Resolved history exists → deactivate instead of deleting.
    const hasOrderHistory = await Order.exists({
      "shopOrders.shop": shop._id,
    });

    const hasAssignmentHistory = await DeliveryAssignment.exists({
      $or: [{ shopId: shop._id }, { "pickups.shop": shop._id }],
    });

    if (hasOrderHistory || hasAssignmentHistory) {
      await Shop.updateOne({ _id: shop._id }, { $set: { isActive: false } });

      return res.status(200).json({
        success: true,
        action: "deactivated",
        message:
          "Shop deactivated successfully. Its order and delivery history have been preserved.",
      });
    }

    // No order or delivery history at all → permanently delete the shop
    // and its items in one transaction.
    const session = await mongoose.startSession();

    try {
      const items = await session.withTransaction(async () => {
        const deleteResult = await Shop.deleteOne(
          { _id: shop._id, owner: shop.owner },
          { session },
        );

        if (deleteResult.deletedCount !== 1) {
          return null;
        }

        const itemsToDelete = await Item.find({
          shop: shop._id,
        })
          .select("image")
          .session(session);

        await Item.deleteMany({ shop: shop._id }, { session });

        return itemsToDelete;
      });

      if (!items) {
        return res.status(404).json({
          success: false,
          message: "Shop not found or already deleted",
        });
      }

      for (const item of items) {
        if (item.image?.publicId) {
          try {
            await deleteFromCloudinary(item.image.publicId);
          } catch (error) {
            console.error(
              "deleteShop: failed to delete item image from Cloudinary",
              error,
            );
          }
        }
      }

      if (shop.image?.publicId) {
        try {
          await deleteFromCloudinary(shop.image.publicId);
        } catch (error) {
          console.error(
            "deleteShop: failed to delete shop image from Cloudinary",
            error,
          );
        }
      }

      return res.status(200).json({
        success: true,
        action: "deleted",
        message: "Shop deleted successfully",
      });
    } finally {
      await session.endSession();
    }
  } catch (error) {
    console.error("deleteShop:", error);

    return res.status(500).json({
      success: false,
      message: "delete shop failed",
    });
  }
};

// get all owner shops
export const getOwnerShops = async (req: AuthRequest, res: Response) => {
  try {
    const ownerId = req.userId;

    if (!ownerId) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized in shop update as user id is not the owner",
      });
    }

    const shops = await Shop.find({ owner: ownerId });

    if (shops.length === 0) {
      return res.status(200).json({
        success: true,
        message: "No shops found",
        shops: [],
      });
    }

    return res.status(200).json({
      success: true,
      message: "Shops found",
      shops,
    });
  } catch (error) {
    console.log(error);
    return res.status(500).json({
      success: false,
      message: "get shops failed",
    });
  }
};

// get shop by id

export const getShopById = async (req: AuthRequest, res: Response) => {
  try {
    const { shopId } = req.params;

    const shop = await Shop.findById(shopId);

    if (!shop) {
      return res.status(400).json({
        success: false,
        message: "Shop not found",
      });
    }

    // Verify the logged-in owner owns this shop
    if (shop.owner.toString() !== req.userId) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to access this shop",
      });
    }

    return res.status(200).json({
      success: true,
      shop,
    });
  } catch (error) {
    console.error(error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch shop",
    });
  }
};

// get shops by city

export const getShopsByCity = async (req: AuthRequest, res: Response) => {
  try {
    const { city } = req.query;

    if (typeof city !== "string" || !city.trim()) {
      return res.status(400).json({
        success: false,
        message: "City is required",
      });
    }

    const shops = await Shop.find({
      city: city.trim(),
      isActive: { $ne: false },
    })
      .lean()
      .limit(4);

    return res.status(200).json({
      success: true,
      shops,
    });
  } catch (error) {
    console.error("getShopsByCity:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch shops",
    });
  }
};

// get public shop by id (user facing, no ownership check)

export const getPublicShopById = async (req: AuthRequest, res: Response) => {
  try {
    const { shopId } = req.params as { shopId: string };

    const shop = await Shop.findById(shopId);

    if (!shop) {
      return res.status(404).json({
        success: false,
        message: "Shop not found",
      });
    }

    return res.status(200).json({
      success: true,
      shop,
    });
  } catch (error) {
    console.error("getPublicShopById:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch shop",
    });
  }
};
