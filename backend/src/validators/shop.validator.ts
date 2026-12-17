import { ITEM_CATEGORIES } from "../constants/categories.js";

const ALLOWED_CATEGORY_SET = new Set<string>(ITEM_CATEGORIES);

export const validateDescription = (
  rawDescription: unknown,
): { value?: string; error?: string } => {
  if (typeof rawDescription !== "string") {
    return { error: "Restaurant description is required." };
  }

  const trimmed = rawDescription.trim();

  if (trimmed.length === 0) {
    return { error: "Restaurant description cannot be empty." };
  }

  if (trimmed.length < 10) {
    return { error: "Description must be at least 10 characters." };
  }

  if (trimmed.length > 500) {
    return { error: "Description cannot exceed 500 characters." };
  }

  return { value: trimmed };
};

export const parseAndValidateCategoryTags = (
  rawTags: unknown,
): { value?: string[]; error?: string } => {
  if (rawTags === undefined) {
    return { value: [] };
  }

  let parsed: unknown;

  if (typeof rawTags === "string") {
    try {
      parsed = JSON.parse(rawTags);
    } catch {
      return {
        error: "Invalid categoryTags format. Expected a JSON array of strings.",
      };
    }
  } else if (Array.isArray(rawTags)) {
    parsed = rawTags;
  } else {
    return { error: "categoryTags must be an array of strings." };
  }

  if (!Array.isArray(parsed)) {
    return { error: "categoryTags must be an array of strings." };
  }

  if (parsed.length > 3) {
    return { error: "You can add at most 3 category tags." };
  }

  const cleaned: string[] = [];
  const seen = new Set<string>();

  for (const item of parsed) {
    if (typeof item !== "string") {
      return { error: "Each category tag must be a string." };
    }

    const trimmed = item.trim();

    if (!trimmed) {
      return { error: "Category tags cannot be empty." };
    }

    if (!ALLOWED_CATEGORY_SET.has(trimmed)) {
      return {
        error: `Invalid category tag "${trimmed}". Please select from the predefined categories.`,
      };
    }

    const normalized = trimmed.toLowerCase();
    if (seen.has(normalized)) {
      return { error: "Duplicate category tags are not allowed." };
    }

    seen.add(normalized);
    cleaned.push(trimmed);
  }

  return { value: cleaned };
};

// Edit-specific validation helpers
export const validateEditTextField = (
  rawValue: unknown,
  options: { label: string; minLength?: number; maxLength?: number },
): { value?: string; error?: string } => {
  if (typeof rawValue !== "string") {
    return { error: `${options.label} must be a valid string.` };
  }

  const trimmed = rawValue.trim();

  if (trimmed.length === 0) {
    return { error: `${options.label} cannot be empty.` };
  }

  if (options.minLength !== undefined && trimmed.length < options.minLength) {
    return {
      error: `${options.label} must be at least ${options.minLength} characters.`,
    };
  }

  if (options.maxLength !== undefined && trimmed.length > options.maxLength) {
    return {
      error: `${options.label} cannot exceed ${options.maxLength} characters.`,
    };
  }

  return { value: trimmed };
};

export const hasCoordinateValue = (value: unknown): boolean => {
  if (typeof value === "number") return true;
  if (typeof value === "string") return value.trim().length > 0;
  return false;
};

export const validateEditCoordinates = (
  rawLatitude: unknown,
  rawLongitude: unknown,
): { coordinates?: [number, number]; error?: string } => {
  if (!hasCoordinateValue(rawLatitude) || !hasCoordinateValue(rawLongitude)) {
    return {
      error: "Both latitude and longitude are required when updating location.",
    };
  }

  const parsedLat =
    typeof rawLatitude === "number"
      ? rawLatitude
      : Number(String(rawLatitude).trim());
  const parsedLng =
    typeof rawLongitude === "number"
      ? rawLongitude
      : Number(String(rawLongitude).trim());

  if (!Number.isFinite(parsedLat) || !Number.isFinite(parsedLng)) {
    return { error: "Latitude and longitude must be valid numbers." };
  }

  if (parsedLat < -90 || parsedLat > 90) {
    return { error: "Latitude must be between -90 and 90." };
  }

  if (parsedLng < -180 || parsedLng > 180) {
    return { error: "Longitude must be between -180 and 180." };
  }

  return { coordinates: [parsedLng, parsedLat] };
};
