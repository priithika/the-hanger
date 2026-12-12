"use server";

import { requireAuth } from "@/lib/auth/session";
import { categoryFromSlug } from "@/lib/catalog";
import { listItems } from "@/server/items";

export async function loadMoreItems(slug: string, params: { c?: string; q?: string; archived?: boolean }, cursor: string) {
  const auth = await requireAuth();
  return listItems(auth, slug, { category: categoryFromSlug(params.c), q: params.q, cursor, archived: params.archived });
}
