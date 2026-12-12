import "server-only";
import { db } from "@/lib/db";

/**
 * Per-account daily allowance for paid calls. AI calls are billed to the app
 * owner's Vercel AI Gateway credits, online look-ups use the owner's SerpApi
 * searches, and sign-up is open, so each account gets a fixed number of calls
 * per UTC day. Counting happens in one atomic UPDATE, so parallel requests
 * can't overshoot the limit.
 *
 * text:  detail suggestions (Claude)
 * image: AI product photos (image model) and "Find it online" (Google Lens via SerpApi)
 */
export const AI_DAILY_LIMITS = { text: 100, image: 30 } as const;
export type AiUse = keyof typeof AI_DAILY_LIMITS;

export const AI_LIMIT_MESSAGE = "That's today's AI limit for this account. It resets at midnight UTC.";

/** Counts `n` uses against today's allowance. Returns false, counting nothing, when they don't fit. */
export async function takeAiAllowance(accountId: string, kind: AiUse, n = 1): Promise<boolean> {
  const limit = AI_DAILY_LIMITS[kind];
  if (n > limit) return false;
  // In SET, every column reference reads the row as it was before the update.
  const rows =
    kind === "image"
      ? await db.$queryRaw<{ id: string }[]>`
          UPDATE "accounts" SET
            "aiImageUses" = CASE WHEN "aiUsageDay" = CURRENT_DATE THEN "aiImageUses" + ${n} ELSE ${n} END,
            "aiTextUses"  = CASE WHEN "aiUsageDay" = CURRENT_DATE THEN "aiTextUses" ELSE 0 END,
            "aiUsageDay"  = CURRENT_DATE
          WHERE "id" = ${accountId}
            AND ("aiUsageDay" IS DISTINCT FROM CURRENT_DATE OR "aiImageUses" + ${n} <= ${limit})
          RETURNING "id"`
      : await db.$queryRaw<{ id: string }[]>`
          UPDATE "accounts" SET
            "aiTextUses"  = CASE WHEN "aiUsageDay" = CURRENT_DATE THEN "aiTextUses" + ${n} ELSE ${n} END,
            "aiImageUses" = CASE WHEN "aiUsageDay" = CURRENT_DATE THEN "aiImageUses" ELSE 0 END,
            "aiUsageDay"  = CURRENT_DATE
          WHERE "id" = ${accountId}
            AND ("aiUsageDay" IS DISTINCT FROM CURRENT_DATE OR "aiTextUses" + ${n} <= ${limit})
          RETURNING "id"`;
  return rows.length === 1;
}
