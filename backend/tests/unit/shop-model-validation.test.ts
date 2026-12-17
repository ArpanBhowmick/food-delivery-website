import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { Shop } from "../../src/models/shop.modal.js";
import { Item } from "../../src/models/item.modal.js";
import { ITEM_CATEGORIES } from "../../src/constants/categories.js";

describe("Unit Tests: Shop & Item Category Validation", () => {
  const baseShopFields = {
    name: "Zest Heritage Kitchen",
    owner: new mongoose.Types.ObjectId(),
    city: "Kolkata",
    state: "West Bengal",
    address: "42 Park Street, Kolkata 700016",
    location: {
      type: "Point" as const,
      coordinates: [88.3639, 22.5726] as [number, number],
    },
  };

  it("exports the exact 11 predefined categories in canonical order", () => {
    expect(ITEM_CATEGORIES).toEqual([
      "Snacks",
      "Main Courses",
      "Desserts",
      "Pizza",
      "Burgers",
      "Sandwiches",
      "South Indian",
      "North Indian",
      "Chinese",
      "Fast Food",
      "Others",
    ]);
  });

  it("remains backward-compatible with legacy shop fields lacking description and categoryTags", async () => {
    const shop = new Shop(baseShopFields);

    await expect(shop.validate()).resolves.toBeUndefined();
    expect(shop.description).toBeUndefined();
    expect(shop.categoryTags).toEqual([]);
  });

  it("validates and trims valid description and 0 to 3 predefined categoryTags", async () => {
    const shop = new Shop({
      ...baseShopFields,
      description: "   Slow-cooked artisanal curries and classics.   ",
      categoryTags: ["  North Indian  ", "Main Courses", "  Desserts"],
    });

    await expect(shop.validate()).resolves.toBeUndefined();
    expect(shop.description).toBe("Slow-cooked artisanal curries and classics.");
    expect(shop.categoryTags).toEqual([
      "North Indian",
      "Main Courses",
      "Desserts",
    ]);
  });

  it("rejects custom categories and wrong casing on new shops", async () => {
    const customShop = new Shop({
      ...baseShopFields,
      description: "Valid restaurant description with enough detail.",
      categoryTags: ["Mughlai"],
    });
    await expect(customShop.validate()).rejects.toThrow();

    const wrongCasingShop = new Shop({
      ...baseShopFields,
      description: "Valid restaurant description with enough detail.",
      categoryTags: ["pizza"],
    });
    await expect(wrongCasingShop.validate()).rejects.toThrow();
  });

  it("protects existing legacy shop documents with previously saved custom tags during unrelated saves", async () => {
    const legacyCustomShop = new Shop({
      ...baseShopFields,
      description: "Valid restaurant description with enough detail.",
      categoryTags: ["Mughlai", "Biryani"],
    });
    // Simulate an existing persisted document whose categoryTags were not modified in this update
    legacyCustomShop.isNew = false;
    legacyCustomShop.unmarkModified("categoryTags");
    legacyCustomShop.name = "Updated Restaurant Name";

    await expect(legacyCustomShop.validate()).resolves.toBeUndefined();

    // Explicit modification to a custom tag still fails validation
    legacyCustomShop.categoryTags = ["CustomTag"];
    await expect(legacyCustomShop.validate()).rejects.toThrow();
  });

  it("rejects description shorter than 10 or longer than 500 characters", async () => {
    const tooShort = new Shop({
      ...baseShopFields,
      description: "   Too short   ",
    });
    await expect(tooShort.validate()).rejects.toThrow();

    const tooLong = new Shop({
      ...baseShopFields,
      description: "A".repeat(501),
    });
    await expect(tooLong.validate()).rejects.toThrow();
  });

  it("rejects more than 3 categoryTags, empty tags, and duplicates", async () => {
    const tooMany = new Shop({
      ...baseShopFields,
      description: "Valid restaurant description with enough detail.",
      categoryTags: ["Snacks", "Pizza", "Burgers", "Chinese"],
    });
    await expect(tooMany.validate()).rejects.toThrow();

    const emptyTag = new Shop({
      ...baseShopFields,
      description: "Valid restaurant description with enough detail.",
      categoryTags: ["   "],
    });
    await expect(emptyTag.validate()).rejects.toThrow();

    const duplicate = new Shop({
      ...baseShopFields,
      description: "Valid restaurant description with enough detail.",
      categoryTags: ["Pizza", "Pizza"],
    });
    await expect(duplicate.validate()).rejects.toThrow();
  });

  it("preserves existing Item model category enum validation", async () => {
    const validItem = new Item({
      name: "Margherita",
      description: "Classic cheese pizza",
      image: { url: "https://example.com/p.png", publicId: "p-1" },
      shop: new mongoose.Types.ObjectId(),
      category: "Pizza",
      price: 250,
      foodType: "veg",
    });
    await expect(validItem.validate()).resolves.toBeUndefined();

    const invalidItem = new Item({
      name: "Custom Item",
      description: "Invalid category item",
      image: { url: "https://example.com/c.png", publicId: "c-1" },
      shop: new mongoose.Types.ObjectId(),
      category: "InvalidCustomCategory",
      price: 150,
      foodType: "veg",
    });
    await expect(invalidItem.validate()).rejects.toThrow();
  });
});
