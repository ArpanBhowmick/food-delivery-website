import mongoose, { Document } from "mongoose";
import { ITEM_CATEGORIES } from "../constants/categories.js";

interface IGeoLocation {
  type: "Point";
  coordinates: [number, number];
}

export interface IShop extends Document {
  name: string;
  description?: string;
  categoryTags?: string[];
  image?: {
    url: string;
    publicId: string;
  };
  owner: mongoose.Types.ObjectId;
  city: string;
  state: string;
  address: string;
  location: IGeoLocation;
  isActive: boolean;
}

const shopSchema = new mongoose.Schema<IShop>(
  {
    name: {
      type: String,
      required: true,
    },

    // Optional at schema level so legacy Shop documents without description
    // remain valid on read and edit; requiredness is enforced in createShop.
    description: {
      type: String,
      trim: true,
      minlength: [10, "Description must be at least 10 characters."],
      maxlength: [500, "Description cannot exceed 500 characters."],
    },

    categoryTags: {
      type: [String],
      default: [],
      set: (tags: unknown) =>
        Array.isArray(tags)
          ? tags.map((tag) => (typeof tag === "string" ? tag.trim() : tag))
          : tags,
      validate: [
        {
          validator: (tags: unknown) =>
            Array.isArray(tags) && tags.length <= 3,
          message: "You can add at most 3 category tags.",
        },
        {
          validator: function (this: IShop, tags: string[]) {
            // Preserve legacy documents holding previously saved custom tags
            // when unrelated fields are updated without modifying categoryTags.
            if (!this.isNew && !this.isModified("categoryTags")) {
              return true;
            }
            return tags.every((tag) =>
              (ITEM_CATEGORIES as readonly string[]).includes(tag.trim()),
            );
          },
          message: "All category tags must be selected from the predefined list.",
        },
        {
          validator: (tags: string[]) => {
            const normalized = tags.map((tag) => tag.trim().toLowerCase());
            return new Set(normalized).size === normalized.length;
          },
          message: "Duplicate category tags are not allowed.",
        },
      ],
    },

    image: {
      url: {
        type: String,
        // default: "",
      },
      publicId: {
        type: String,
        // default: "",
      },
    },

    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    // Shops saved before this field existed are treated as active
    // (queries must filter with isActive: { $ne: false }).
    isActive: {
      type: Boolean,
      default: true,
    },

    city: {
      type: String,
      required: true,
    },

    state: {
      type: String,
      required: true,
    },

    address: {
      type: String,
      required: true,
    },

    location: {
      type: {
        type: String,
        enum: ["Point"],
        required: true,
      },
      coordinates: {
        type: [Number],
        required: true,
      },
    },
  },
  { timestamps: true },
);

shopSchema.index({ location: "2dsphere" });

export const Shop = mongoose.model<IShop>("Shop", shopSchema);

// User (U1)
//       │
//       │ owns
//       ▼
// Shop (S1)
//       │
//       │ has
//       ▼
// Item (I1)
