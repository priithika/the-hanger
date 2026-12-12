import type { Category } from "@/generated/prisma/enums";

export const CATEGORIES: { value: Category; label: string; slug: string }[] = [
  { value: "TOPS", label: "Tops", slug: "tops" },
  { value: "BOTTOMS", label: "Bottoms", slug: "bottoms" },
  { value: "DRESSES", label: "Dresses", slug: "dresses" },
  { value: "OUTERWEAR", label: "Outerwear", slug: "outerwear" },
  { value: "FOOTWEAR", label: "Footwear", slug: "footwear" },
  { value: "ACCESSORIES", label: "Accessories", slug: "accessories" },
  { value: "OTHER", label: "Other", slug: "other" },
];

export const categoryLabel = (c: Category) => CATEGORIES.find((x) => x.value === c)?.label ?? "Other";
export const categoryFromSlug = (s?: string | null) => CATEGORIES.find((x) => x.slug === s)?.value;

export const SEASONS = ["All seasons", "Spring", "Summer", "Autumn", "Winter"];
export const OCCASIONS = ["Everyday", "Work", "Evening", "Formal", "Party", "Sport", "Travel", "Lounge"];
export const STYLES = ["Casual", "Classic", "Minimal", "Smart", "Street", "Romantic", "Boho", "Sporty", "Edgy"];
