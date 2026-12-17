import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Response } from "express";
import type { AuthRequest } from "../../src/types/types.js";

const {
  mockUploadToCloudinary,
  mockDeleteFromCloudinary,
  mockFindOne,
  mockCreate,
  mockFindById,
} = vi.hoisted(() => ({
  mockUploadToCloudinary: vi.fn(async () => ({
    secure_url: "https://res.cloudinary.com/demo/image/upload/test.png",
    public_id: "test-public-id",
  })),
  mockDeleteFromCloudinary: vi.fn(async () => ({ result: "ok" })),
  mockFindOne: vi.fn(),
  mockCreate: vi.fn(),
  mockFindById: vi.fn(),
}));

vi.mock("../../src/util/cloudinaryUploadAndDel.js", () => ({
  uploadToCloudinary: mockUploadToCloudinary,
  deleteFromCloudinary: mockDeleteFromCloudinary,
}));

vi.mock("../../src/models/shop.modal.js", () => ({
  Shop: {
    findOne: mockFindOne,
    create: mockCreate,
    findById: mockFindById,
  },
}));

import { createShop, editShop } from "../../src/controllers/shop.controller.js";

const createMockResponse = () => {
  const res: Partial<Response> & { statusCode?: number; body?: any } = {};
  res.status = vi.fn((code: number) => {
    res.statusCode = code;
    return res as Response;
  });
  res.json = vi.fn((payload: any) => {
    res.body = payload;
    return res as Response;
  });
  return res as Response & { statusCode?: number; body?: any };
};

const createTempUploadFile = () => {
  const filePath = path.join(
    os.tmpdir(),
    `zest-test-upload-${Date.now()}-${Math.random().toString(36).slice(2)}.png`,
  );
  fs.writeFileSync(filePath, "mock-image-content");
  return filePath;
};

describe("Unit Tests: Shop Controller Predefined Category Validation & Cleanup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFindOne.mockResolvedValue(null);
  });

  const baseBody = {
    name: "Zest Bistro",
    state: "West Bengal",
    city: "Kolkata",
    address: "42 Park Street, Kolkata 700016",
    latitude: "22.5726",
    longitude: "88.3639",
  };

  it("validates, trims, persists, and returns description and 0-3 predefined categoryTags in createShop", async () => {
    const createdDoc = {
      _id: "shop-1",
      ...baseBody,
      description: "Authentic heritage kitchen.",
      categoryTags: ["North Indian", "Main Courses", "Desserts"],
      populate: vi.fn().mockResolvedValue(undefined),
    };
    mockCreate.mockResolvedValue(createdDoc);

    const req = {
      userId: "owner-1",
      body: {
        ...baseBody,
        description: "  Authentic heritage kitchen.  ",
        categoryTags: JSON.stringify([
          "  North Indian ",
          "Main Courses",
          "Desserts",
        ]),
      },
    } as unknown as AuthRequest;
    const res = createMockResponse();

    await createShop(req, res);

    expect(res.statusCode).toBe(201);
    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        description: "Authentic heritage kitchen.",
        categoryTags: ["North Indian", "Main Courses", "Desserts"],
      }),
    );
    expect(res.body.success).toBe(true);
    expect(res.body.shop.description).toBe("Authentic heritage kitchen.");
    expect(res.body.shop.categoryTags).toEqual([
      "North Indian",
      "Main Courses",
      "Desserts",
    ]);
  });

  it("cleans up temporary uploaded files and avoids Cloudinary upload when description or predefined category validation fails", async () => {
    const invalidPayloads = [
      { ...baseBody },
      { ...baseBody, description: "   " },
      { ...baseBody, description: "Too short" },
      { ...baseBody, description: "A".repeat(501) },
      { ...baseBody, description: "Valid restaurant description.", categoryTags: "[bad-json" },
      { ...baseBody, description: "Valid restaurant description.", categoryTags: JSON.stringify("Pizza") },
      { ...baseBody, description: "Valid restaurant description.", categoryTags: JSON.stringify([123]) },
      { ...baseBody, description: "Valid restaurant description.", categoryTags: JSON.stringify(["   "]) },
      { ...baseBody, description: "Valid restaurant description.", categoryTags: JSON.stringify(["Mughlai"]) },
      { ...baseBody, description: "Valid restaurant description.", categoryTags: JSON.stringify(["pizza"]) },
      { ...baseBody, description: "Valid restaurant description.", categoryTags: JSON.stringify(["Pizza", "Pizza"]) },
      {
        ...baseBody,
        description: "Valid restaurant description.",
        categoryTags: JSON.stringify(["Snacks", "Pizza", "Burgers", "Chinese"]),
      },
    ];

    for (const body of invalidPayloads) {
      const tempPath = createTempUploadFile();
      const req = {
        userId: "owner-1",
        body,
        file: { path: tempPath },
      } as unknown as AuthRequest;
      const res = createMockResponse();

      await createShop(req, res);

      expect(res.statusCode).toBe(400);
      expect(res.body.success).toBe(false);
      expect(fs.existsSync(tempPath)).toBe(false);
    }

    expect(mockUploadToCloudinary).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("preserves legacy custom categoryTags when omitted in editShop, rejects invalid updates, and supports clearing with empty array", async () => {
    const existingShop = {
      _id: "shop-legacy",
      owner: "owner-1",
      name: "Old Kitchen",
      state: "West Bengal",
      city: "Kolkata",
      address: "10 Old St, Kolkata",
      description: "Existing restaurant description.",
      categoryTags: ["LegacyCustomTag"],
      save: vi.fn().mockResolvedValue(undefined),
    };
    mockFindById.mockResolvedValue(existingShop);

    const omitReq = {
      userId: "owner-1",
      params: { shopId: "shop-legacy" },
      body: { name: "Renamed Kitchen" },
    } as unknown as AuthRequest;
    const omitRes = createMockResponse();

    await editShop(omitReq, omitRes);
    expect(omitRes.statusCode).toBe(200);
    expect(existingShop.categoryTags).toEqual(["LegacyCustomTag"]);

    const invalidUpdateReq = {
      userId: "owner-1",
      params: { shopId: "shop-legacy" },
      body: {
        categoryTags: JSON.stringify(["CustomNotAllowed"]),
      },
    } as unknown as AuthRequest;
    const invalidUpdateRes = createMockResponse();

    await editShop(invalidUpdateReq, invalidUpdateRes);
    expect(invalidUpdateRes.statusCode).toBe(400);
    expect(invalidUpdateRes.body.success).toBe(false);
    expect(existingShop.categoryTags).toEqual(["LegacyCustomTag"]);

    const validUpdateReq = {
      userId: "owner-1",
      params: { shopId: "shop-legacy" },
      body: {
        description: "  Updated heritage dining experience.  ",
        categoryTags: JSON.stringify(["South Indian", "Fast Food"]),
      },
    } as unknown as AuthRequest;
    const validUpdateRes = createMockResponse();

    await editShop(validUpdateReq, validUpdateRes);
    expect(validUpdateRes.statusCode).toBe(200);
    expect(existingShop.description).toBe("Updated heritage dining experience.");
    expect(existingShop.categoryTags).toEqual(["South Indian", "Fast Food"]);

    const clearTagsReq = {
      userId: "owner-1",
      params: { shopId: "shop-legacy" },
      body: {
        categoryTags: JSON.stringify([]),
      },
    } as unknown as AuthRequest;
    const clearTagsRes = createMockResponse();

    await editShop(clearTagsReq, clearTagsRes);
    expect(clearTagsRes.statusCode).toBe(200);
    expect(existingShop.categoryTags).toEqual([]);
  });

  it("validates and persists coordinates in editShop, rejects partial/invalid coordinates, and preserves location when omitted", async () => {
    const existingShop = {
      _id: "shop-loc",
      owner: "owner-1",
      name: "Location Bistro",
      state: "West Bengal",
      city: "Kolkata",
      address: "24 Park Street, Kolkata 700016",
      location: { type: "Point" as const, coordinates: [88.3639, 22.5726] },
      save: vi.fn().mockResolvedValue(undefined),
    };
    mockFindById.mockResolvedValue(existingShop);

    // Omitting coordinates preserves existing location
    const omitCoordsReq = {
      userId: "owner-1",
      params: { shopId: "shop-loc" },
      body: { city: "  Howrah  " },
    } as unknown as AuthRequest;
    const omitCoordsRes = createMockResponse();

    await editShop(omitCoordsReq, omitCoordsRes);
    expect(omitCoordsRes.statusCode).toBe(200);
    expect(existingShop.city).toBe("Howrah");
    expect(existingShop.location.coordinates).toEqual([88.3639, 22.5726]);

    // Invalid coordinate payloads return 400 and clean up uploaded temp file
    const invalidCoordBodies = [
      { latitude: "22.58" },
      { longitude: "88.37" },
      { latitude: "", longitude: "88.37" },
      { latitude: "abc", longitude: "88.37" },
      { latitude: "91", longitude: "88.37" },
      { latitude: "22.58", longitude: "-181" },
    ];

    for (const body of invalidCoordBodies) {
      const tempPath = createTempUploadFile();
      const req = {
        userId: "owner-1",
        params: { shopId: "shop-loc" },
        body,
        file: { path: tempPath },
      } as unknown as AuthRequest;
      const res = createMockResponse();

      await editShop(req, res);
      expect(res.statusCode).toBe(400);
      expect(res.body.success).toBe(false);
      expect(fs.existsSync(tempPath)).toBe(false);
    }

    expect(mockUploadToCloudinary).not.toHaveBeenCalled();

    // Valid coordinates persist as GeoJSON [longitude, latitude]
    const validCoordReq = {
      userId: "owner-1",
      params: { shopId: "shop-loc" },
      body: { latitude: "19.0760", longitude: "72.8777" },
    } as unknown as AuthRequest;
    const validCoordRes = createMockResponse();

    await editShop(validCoordReq, validCoordRes);
    expect(validCoordRes.statusCode).toBe(200);
    expect(existingShop.location).toEqual({
      type: "Point",
      coordinates: [72.8777, 19.076],
    });
  });

  it("enforces text field validation, duplicate check excluding self, ownership, and safe image rollback in editShop", async () => {
    const existingShop = {
      _id: "shop-1",
      owner: "owner-1",
      name: "Spice Courtyard",
      state: "West Bengal",
      city: "Kolkata",
      address: "12 Park Street, Kolkata 700016",
      image: { url: "https://res.cloudinary.com/demo/old.png", publicId: "old-public-id" },
      save: vi.fn().mockResolvedValue(undefined),
    };
    mockFindById.mockResolvedValue(existingShop);

    // Non-owner rejected with 403 and temp file cleaned up
    const nonOwnerTemp = createTempUploadFile();
    const nonOwnerReq = {
      userId: "owner-2",
      params: { shopId: "shop-1" },
      body: { name: "Hijacked Name" },
      file: { path: nonOwnerTemp },
    } as unknown as AuthRequest;
    const nonOwnerRes = createMockResponse();
    await editShop(nonOwnerReq, nonOwnerRes);
    expect(nonOwnerRes.statusCode).toBe(403);
    expect(fs.existsSync(nonOwnerTemp)).toBe(false);

    // Blank / short text rejected with 400
    const badNameReq = {
      userId: "owner-1",
      params: { shopId: "shop-1" },
      body: { name: "  " },
    } as unknown as AuthRequest;
    const badNameRes = createMockResponse();
    await editShop(badNameReq, badNameRes);
    expect(badNameRes.statusCode).toBe(400);

    // Duplicate name + address on another shop rejected with 409 before Cloudinary upload
    mockFindOne.mockResolvedValueOnce({ _id: "shop-other" });
    const dupTemp = createTempUploadFile();
    const dupReq = {
      userId: "owner-1",
      params: { shopId: "shop-1" },
      body: { name: "Existing Other Restaurant" },
      file: { path: dupTemp },
    } as unknown as AuthRequest;
    const dupRes = createMockResponse();
    await editShop(dupReq, dupRes);
    expect(dupRes.statusCode).toBe(409);
    expect(fs.existsSync(dupTemp)).toBe(false);
    expect(mockUploadToCloudinary).not.toHaveBeenCalled();

    // If save() fails after Cloudinary upload, new asset is rolled back & old asset is NOT deleted
    existingShop.save.mockRejectedValueOnce(new Error("DB write failure"));
    const failSaveTemp = createTempUploadFile();
    const failSaveReq = {
      userId: "owner-1",
      params: { shopId: "shop-1" },
      body: { city: "Siliguri" },
      file: { path: failSaveTemp },
    } as unknown as AuthRequest;
    const failSaveRes = createMockResponse();
    await editShop(failSaveReq, failSaveRes);
    expect(failSaveRes.statusCode).toBe(500);
    expect(mockUploadToCloudinary).toHaveBeenCalledTimes(1);
    expect(mockDeleteFromCloudinary).toHaveBeenCalledTimes(1);
    expect(mockDeleteFromCloudinary).toHaveBeenCalledWith("test-public-id");
    expect(mockDeleteFromCloudinary).not.toHaveBeenCalledWith("old-public-id");

    // When save() succeeds with replacement image, old Cloudinary asset is deleted afterward
    vi.clearAllMocks();
    existingShop.image = {
      url: "https://res.cloudinary.com/demo/old.png",
      publicId: "old-public-id",
    };
    existingShop.save.mockResolvedValueOnce(undefined);
    const okTemp = createTempUploadFile();
    const okReq = {
      userId: "owner-1",
      params: { shopId: "shop-1" },
      body: { name: "  Spice Courtyard Updated  " },
      file: { path: okTemp },
    } as unknown as AuthRequest;
    const okRes = createMockResponse();
    await editShop(okReq, okRes);
    expect(okRes.statusCode).toBe(200);
    expect(existingShop.name).toBe("Spice Courtyard Updated");
    expect(existingShop.image.publicId).toBe("test-public-id");
    expect(mockDeleteFromCloudinary).toHaveBeenCalledTimes(1);
    expect(mockDeleteFromCloudinary).toHaveBeenCalledWith("old-public-id");
  });
});
