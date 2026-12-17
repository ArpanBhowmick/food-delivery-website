import { z } from "zod";
import { ITEM_CATEGORIES } from "./itemSchema";

export const createRestaurantSchema = z.object({
  name: z
    .string()
    .trim()
    .min(3, "Restaurant name must be at least 3 characters.")
    .max(100, "Restaurant name cannot exceed 100 characters."),

  city: z
    .string()
    .trim()
    .min(1, "Please select a city."),

  state: z
    .string()
    .trim()
    .min(1, "Please select a state."),

  address: z
    .string()
    .trim()
    .min(10, "Address must be at least 10 characters.")
    .max(300, "Address cannot exceed 300 characters."),

  description: z
    .string()
    .trim()
    .min(10, "Description must be at least 10 characters.")
    .max(500, "Description cannot exceed 500 characters."),

  categoryTags: z
    .array(
      z.enum(ITEM_CATEGORIES, {
        error: "Please select valid categories from the predefined list.",
      })
    )
    .max(3, "You can add at most 3 category tags.")
    .refine(
      (tags) => {
        const normalized = tags.map((tag) => tag.toLowerCase());
        return new Set(normalized).size === normalized.length;
      },
      "Duplicate category tags are not allowed."
    ),

  image: z
    .instanceof(File)
    .optional()
    .refine(
      (file) => !file || file.size <= 5 * 1024 * 1024,
      "Image size must be less than 5MB."
    )
    .refine(
      (file) =>
        !file ||
        ["image/png", "image/jpeg", "image/jpg"].includes(file.type),
      "Only PNG, JPG and JPEG images are allowed."
    ),
});

export type CreateRestaurantForm = z.infer<
  typeof createRestaurantSchema
>;

export interface EditRestaurantSchemaOptions {
  allowEmptyDescription?: boolean;
  initialCategoryTags?: string[];
}

export const createEditRestaurantSchema = (
  options: EditRestaurantSchemaOptions = {},
) => {
  const { allowEmptyDescription = false, initialCategoryTags = [] } = options;
  const normalizedInitialTags = initialCategoryTags.map((tag) => tag.trim());

  return z.object({
    name: createRestaurantSchema.shape.name,
    city: createRestaurantSchema.shape.city,
    state: createRestaurantSchema.shape.state,
    address: createRestaurantSchema.shape.address,

    description: z
      .string()
      .trim()
      .superRefine((value, ctx) => {
        if (value.length === 0) {
          if (!allowEmptyDescription) {
            ctx.addIssue({
              code: "custom",
              message: "Description must be at least 10 characters.",
            });
          }
          return;
        }

        if (value.length < 10) {
          ctx.addIssue({
            code: "custom",
            message: "Description must be at least 10 characters.",
          });
        } else if (value.length > 500) {
          ctx.addIssue({
            code: "custom",
            message: "Description cannot exceed 500 characters.",
          });
        }
      }),

    categoryTags: z
      .array(z.string().trim().min(1, "Category tags cannot be empty."))
      .max(3, "You can add at most 3 category tags.")
      .refine((tags) => {
        const normalized = tags.map((tag) => tag.toLowerCase());
        return new Set(normalized).size === normalized.length;
      }, "Duplicate category tags are not allowed.")
      .superRefine((tags, ctx) => {
        const trimmedTags = tags.map((tag) => tag.trim());
        const isUnchanged =
          trimmedTags.length === normalizedInitialTags.length &&
          trimmedTags.every((tag, idx) => tag === normalizedInitialTags[idx]);

        if (isUnchanged) {
          return;
        }

        const hasInvalidTag = trimmedTags.some(
          (tag) => !(ITEM_CATEGORIES as readonly string[]).includes(tag),
        );

        if (hasInvalidTag) {
          ctx.addIssue({
            code: "custom",
            message:
              "Please select valid categories from the predefined list. Remove legacy custom categories before saving category changes.",
          });
        }
      }),

    image: createRestaurantSchema.shape.image,
  });
};

export const editRestaurantSchema = createEditRestaurantSchema();

export type EditRestaurantForm = z.infer<typeof editRestaurantSchema>;