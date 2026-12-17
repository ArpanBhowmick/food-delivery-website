export const ITEM_CATEGORIES = [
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
] as const;

export type ItemCategory = (typeof ITEM_CATEGORIES)[number];
