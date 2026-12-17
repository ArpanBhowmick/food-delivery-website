import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";

const { mockUploadToCloudinary, mockDeleteFromCloudinary } = vi.hoisted(() => ({
  mockUploadToCloudinary: vi.fn(async (filePath: string) => {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    return {
      secure_url: "https://res.cloudinary.com/demo/image/upload/test-shop.png",
      public_id: "test-shop-public-id",
    };
  }),
  mockDeleteFromCloudinary: vi.fn(async () => ({ result: "ok" })),
}));

vi.mock("../../src/util/cloudinaryUploadAndDel.js", () => ({
  uploadToCloudinary: mockUploadToCloudinary,
  deleteFromCloudinary: mockDeleteFromCloudinary,
}));

import { createTestApp } from "../helpers/app.helper.js";
import { createTestUser } from "../helpers/auth.helper.js";
import { Shop } from "../../src/models/shop.modal.js";

describe("Integration Tests: Create & Edit Shop Predefined Category Tags", () => {
  const app = createTestApp();

  beforeEach(() => {
    mockUploadToCloudinary.mockClear();
    mockDeleteFromCloudinary.mockClear();
  });

  const baseFields = {
    name: "Saffron Courtyard",
    state: "West Bengal",
    city: "Kolkata",
    address: "24 Park Street, Kolkata 700016",
    latitude: "22.5726",
    longitude: "88.3639",
  };

  it("creates a restaurant with trimmed description and 0, 1, 2, or 3 predefined category tags", async () => {
    const owner = await createTestUser("owner");

    const resZero = await request(app)
      .post("/api/shop")
      .set("Authorization", owner.authHeader)
      .field("name", `${baseFields.name} Zero`)
      .field("state", baseFields.state)
      .field("city", baseFields.city)
      .field("address", baseFields.address)
      .field("latitude", baseFields.latitude)
      .field("longitude", baseFields.longitude)
      .field("description", "  Authentic wood-fired kitchen and lounge.  ")
      .field("categoryTags", JSON.stringify([]));

    expect(resZero.status).toBe(201);
    expect(resZero.body.success).toBe(true);
    expect(resZero.body.shop.description).toBe(
      "Authentic wood-fired kitchen and lounge.",
    );
    expect(resZero.body.shop.categoryTags).toEqual([]);

    const resOne = await request(app)
      .post("/api/shop")
      .set("Authorization", owner.authHeader)
      .field("name", `${baseFields.name} One`)
      .field("state", baseFields.state)
      .field("city", baseFields.city)
      .field("address", baseFields.address)
      .field("latitude", baseFields.latitude)
      .field("longitude", baseFields.longitude)
      .field("description", "Signature stone-baked pizzas and sides.")
      .field("categoryTags", JSON.stringify(["  Pizza  "]));

    expect(resOne.status).toBe(201);
    expect(resOne.body.shop.categoryTags).toEqual(["Pizza"]);

    const resTwo = await request(app)
      .post("/api/shop")
      .set("Authorization", owner.authHeader)
      .field("name", `${baseFields.name} Two`)
      .field("state", baseFields.state)
      .field("city", baseFields.city)
      .field("address", baseFields.address)
      .field("latitude", baseFields.latitude)
      .field("longitude", baseFields.longitude)
      .field("description", "Traditional curries and slow-simmered dals.")
      .field("categoryTags", JSON.stringify(["North Indian", "Main Courses"]));

    expect(resTwo.status).toBe(201);
    expect(resTwo.body.shop.categoryTags).toEqual([
      "North Indian",
      "Main Courses",
    ]);

    const resThree = await request(app)
      .post("/api/shop")
      .set("Authorization", owner.authHeader)
      .field("name", `${baseFields.name} Three`)
      .field("state", baseFields.state)
      .field("city", baseFields.city)
      .field("address", baseFields.address)
      .field("latitude", baseFields.latitude)
      .field("longitude", baseFields.longitude)
      .field("description", "Handcrafted snacks, Chinese noodles, and desserts.")
      .field(
        "categoryTags",
        JSON.stringify(["  Snacks ", "Chinese", "Desserts  "]),
      )
      .attach("image", Buffer.from("fake-image-payload"), "cover-valid.png");

    expect(resThree.status).toBe(201);
    expect(mockUploadToCloudinary).toHaveBeenCalledTimes(1);
    expect(resThree.body.shop.categoryTags).toEqual([
      "Snacks",
      "Chinese",
      "Desserts",
    ]);

    const saved = await Shop.findById(resThree.body.shop._id).lean();
    expect(saved?.description).toBe(
      "Handcrafted snacks, Chinese noodles, and desserts.",
    );
    expect(saved?.categoryTags).toEqual(["Snacks", "Chinese", "Desserts"]);
  });

  it("rejects invalid descriptions and cleans up temporary uploaded Multer files without calling Cloudinary", async () => {
    const owner = await createTestUser("owner");
    const uploadsDir = path.resolve("uploads");
    const existingFiles = fs.existsSync(uploadsDir)
      ? fs.readdirSync(uploadsDir)
      : [];

    const invalidCases = [
      { label: "missing", sendDescription: false, value: "" },
      { label: "whitespace only", sendDescription: true, value: "          " },
      { label: "too short", sendDescription: true, value: "   Short   " },
      { label: "too long", sendDescription: true, value: "A".repeat(501) },
    ];

    for (const testCase of invalidCases) {
      const req = request(app)
        .post("/api/shop")
        .set("Authorization", owner.authHeader)
        .field("name", `${baseFields.name} ${testCase.label}`)
        .field("state", baseFields.state)
        .field("city", baseFields.city)
        .field("address", baseFields.address)
        .field("latitude", baseFields.latitude)
        .field("longitude", baseFields.longitude);

      if (testCase.sendDescription) {
        req.field("description", testCase.value);
      }

      req.attach("image", Buffer.from("invalid-case-image"), "temp-cleanup.png");

      const res = await req;
      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    }

    expect(mockUploadToCloudinary).not.toHaveBeenCalled();

    const filesAfter = fs.existsSync(uploadsDir)
      ? fs.readdirSync(uploadsDir)
      : [];
    expect(filesAfter).toEqual(existingFiles);
  });

  it("rejects custom categories, wrong casing, duplicates, > 3 tags, and malformed payloads", async () => {
    const owner = await createTestUser("owner");

    const invalidPayloads: string[] = [
      "[not-valid-json",
      JSON.stringify({ tag: "Pizza" }),
      JSON.stringify("Pizza"),
      JSON.stringify([123, "Pizza"]),
      JSON.stringify(["   "]),
      JSON.stringify(["Mughlai"]),
      JSON.stringify(["pizza"]),
      JSON.stringify(["north indian"]),
      JSON.stringify(["Pizza", "Pizza"]),
      JSON.stringify(["Snacks", "Pizza", "Burgers", "Chinese"]),
    ];

    for (const [idx, payload] of invalidPayloads.entries()) {
      const res = await request(app)
        .post("/api/shop")
        .set("Authorization", owner.authHeader)
        .field("name", `${baseFields.name} TagErr ${idx}`)
        .field("state", baseFields.state)
        .field("city", baseFields.city)
        .field("address", baseFields.address)
        .field("latitude", baseFields.latitude)
        .field("longitude", baseFields.longitude)
        .field("description", "Valid restaurant description for negative tag tests.")
        .field("categoryTags", payload)
        .attach("image", Buffer.from("invalid-tag-image"), "tag-cleanup.png");

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    }

    expect(mockUploadToCloudinary).not.toHaveBeenCalled();
  });

  it("protects legacy shops without tags or with previously saved custom tags during reads and unrelated edits", async () => {
    const owner = await createTestUser("owner");

    const legacyNoTagsShop = await Shop.create({
      name: "Legacy Bistro",
      owner: owner.user._id,
      city: "Kolkata",
      state: "West Bengal",
      address: "100 Old Street, Kolkata",
      location: { type: "Point", coordinates: [88.36, 22.57] },
    });

    // Simulate a pre-existing shop document storing previously allowed custom tags
    const legacyCustomShop = await Shop.collection.insertOne({
      name: "Legacy Custom Tag Kitchen",
      owner: owner.user._id,
      city: "Kolkata",
      state: "West Bengal",
      address: "102 Old Street, Kolkata",
      location: { type: "Point", coordinates: [88.36, 22.57] },
      description: "Legacy shop saved during custom-tag phase.",
      categoryTags: ["Mughlai", "Biryani"],
      isActive: true,
    });

    const readOwnerRes = await request(app)
      .get("/api/shop/owner")
      .set("Authorization", owner.authHeader);
    expect(readOwnerRes.status).toBe(200);
    expect(readOwnerRes.body.shops).toHaveLength(2);

    // Unrelated update omitting categoryTags succeeds on legacy doc with custom tags
    const editLegacyCustomRes = await request(app)
      .put(`/api/shop/${legacyCustomShop.insertedId}`)
      .set("Authorization", owner.authHeader)
      .field("name", "Legacy Custom Tag Kitchen Renamed");
    expect(editLegacyCustomRes.status).toBe(200);
    expect(editLegacyCustomRes.body.shop.categoryTags).toEqual([
      "Mughlai",
      "Biryani",
    ]);

    // Explicit update with custom tags fails with 400
    const rejectCustomEditRes = await request(app)
      .put(`/api/shop/${legacyNoTagsShop._id}`)
      .set("Authorization", owner.authHeader)
      .field("categoryTags", JSON.stringify(["Mughlai"]));
    expect(rejectCustomEditRes.status).toBe(400);

    // Explicit update with predefined categories succeeds
    const validUpdateRes = await request(app)
      .put(`/api/shop/${legacyNoTagsShop._id}`)
      .set("Authorization", owner.authHeader)
      .field("description", "Updated heritage kitchen serving regional classics.")
      .field("categoryTags", JSON.stringify(["South Indian", "North Indian"]));
    expect(validUpdateRes.status).toBe(200);
    expect(validUpdateRes.body.shop.categoryTags).toEqual([
      "South Indian",
      "North Indian",
    ]);

    // Explicit empty array clears categoryTags
    const clearTagsRes = await request(app)
      .put(`/api/shop/${legacyNoTagsShop._id}`)
      .set("Authorization", owner.authHeader)
      .field("categoryTags", JSON.stringify([]));
    expect(clearTagsRes.status).toBe(200);
    expect(clearTagsRes.body.shop.categoryTags).toEqual([]);
  });

  it("supports editing coordinates, enforcing duplicate/ownership checks, and preserving or safely replacing images", async () => {
    const owner = await createTestUser("owner");
    const otherOwner = await createTestUser("owner");

    const shopA = await Shop.create({
      name: "Bistro Alpha",
      owner: owner.user._id,
      city: "Kolkata",
      state: "West Bengal",
      address: "10 Park Street, Kolkata 700016",
      description: "First heritage bistro with wood-fired plates.",
      categoryTags: ["Pizza"],
      image: {
        url: "https://res.cloudinary.com/demo/alpha-old.png",
        publicId: "alpha-old-id",
      },
      location: { type: "Point", coordinates: [88.36, 22.57] },
    });

    await Shop.create({
      name: "Bistro Beta",
      owner: owner.user._id,
      city: "Kolkata",
      state: "West Bengal",
      address: "20 Park Street, Kolkata 700016",
      description: "Second heritage bistro with classic snacks.",
      categoryTags: ["Snacks"],
      location: { type: "Point", coordinates: [88.37, 22.58] },
    });

    // Another owner cannot retrieve or edit shopA
    const otherGetRes = await request(app)
      .get(`/api/shop/${shopA._id}`)
      .set("Authorization", otherOwner.authHeader);
    expect(otherGetRes.status).toBe(403);

    const otherPutRes = await request(app)
      .put(`/api/shop/${shopA._id}`)
      .set("Authorization", otherOwner.authHeader)
      .field("name", "Unauthorized Edit");
    expect(otherPutRes.status).toBe(403);

    // Invalid / partial coordinates are rejected with 400
    const badCoordsRes = await request(app)
      .put(`/api/shop/${shopA._id}`)
      .set("Authorization", owner.authHeader)
      .field("latitude", "22.60");
    expect(badCoordsRes.status).toBe(400);

    // Duplicate name + address matching Bistro Beta is rejected with 409
    const dupRes = await request(app)
      .put(`/api/shop/${shopA._id}`)
      .set("Authorization", owner.authHeader)
      .field("name", "Bistro Beta")
      .field("address", "20 Park Street, Kolkata 700016");
    expect(dupRes.status).toBe(409);

    // Updating coordinates without image preserves existing image
    const coordUpdateRes = await request(app)
      .put(`/api/shop/${shopA._id}`)
      .set("Authorization", owner.authHeader)
      .field("latitude", "19.0760")
      .field("longitude", "72.8777");
    expect(coordUpdateRes.status).toBe(200);
    expect(coordUpdateRes.body.shop.location.coordinates).toEqual([
      72.8777,
      19.076,
    ]);
    expect(coordUpdateRes.body.shop.image.publicId).toBe("alpha-old-id");
    expect(mockDeleteFromCloudinary).not.toHaveBeenCalled();

    // Updating with a replacement image uploads new and deletes old asset after save
    const replaceImgRes = await request(app)
      .put(`/api/shop/${shopA._id}`)
      .set("Authorization", owner.authHeader)
      .attach("image", Buffer.from("replacement-image"), "replacement.png");
    expect(replaceImgRes.status).toBe(200);
    expect(mockUploadToCloudinary).toHaveBeenCalledTimes(1);
    expect(mockDeleteFromCloudinary).toHaveBeenCalledWith("alpha-old-id");
    expect(replaceImgRes.body.shop.image.publicId).toBe("test-shop-public-id");
  });
});
