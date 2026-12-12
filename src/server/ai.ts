import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import * as z from "zod/v4";
import sharp from "sharp";
import { Category } from "@/generated/prisma/enums";
import { OCCASIONS, SEASONS, STYLES } from "@/lib/catalog";

/**
 * AI-assisted clothing details (Phase 6). Modular on purpose: the app works
 * fully without it, and nothing here writes to the database. Suggestions go
 * back to the form, the person reviews them, and only their confirmed values
 * are saved.
 *
 * Needs ANTHROPIC_API_KEY. Model can be overridden with ANTHROPIC_MODEL.
 */
export function aiAvailable() {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

const SuggestionSchema = z.object({
  is_clothing: z.boolean().describe("false if the photo does not show a wearable item"),
  name: z.string().describe("Short, natural item name, e.g. 'Cream linen shirt'"),
  category: z.enum(Object.values(Category) as [Category, ...Category[]]),
  subcategory: z.string().describe("Garment type, e.g. 'Shirt', 'Midi skirt', 'Loafers'"),
  colour: z.string().describe("Main colour in plain words, e.g. 'Navy', 'Cream with blue stripes'"),
  brand: z.string().nullable().describe("Only if a logo or label is clearly legible, else null"),
  season: z.string().nullable(),
  occasion: z.string().nullable(),
  style: z.string().nullable(),
  description: z.string().describe("One short sentence on fabric, fit or details visible in the photo"),
});

export type Suggestion = {
  name?: string;
  category?: Category;
  subcategory?: string;
  colour?: string;
  brand?: string;
  season?: string;
  occasion?: string;
  style?: string;
  description?: string;
};

const SYSTEM = `You catalogue clothing for a personal wardrobe app.
Look at the photo and describe the single main clothing item or accessory in it.
Rules:
- category must be one of: TOPS, BOTTOMS, DRESSES (incl. jumpsuits), OUTERWEAR (coats, jackets, blazers), FOOTWEAR, ACCESSORIES (bags, belts, jewellery, hats, scarves), OTHER.
- season, if you can tell, should be one of: ${SEASONS.join(", ")}.
- occasion, if you can tell, should be one of: ${OCCASIONS.join(", ")}.
- style, if you can tell, should be one of: ${STYLES.join(", ")}.
- Never guess a brand. Use null unless a logo or label is clearly readable.
- Use British spelling ("colour", "grey"). Keep every value short.`;

let client: Anthropic | undefined;

export async function suggestFromPhoto(file: File): Promise<Suggestion | { error: string }> {
  if (!aiAvailable()) return { error: "Suggestions aren't set up yet." };
  client ??= new Anthropic();

  // Downscale before sending: faster, cheaper, and plenty for identification.
  let jpeg: Buffer;
  try {
    jpeg = await sharp(Buffer.from(await file.arrayBuffer()))
      .rotate()
      .resize({ width: 1024, height: 1024, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 85 })
      .toBuffer();
  } catch {
    return { error: "That file isn't a supported image." };
  }

  try {
    const response = await client.beta.messages.parse({
      model: process.env.ANTHROPIC_MODEL ?? "claude-opus-5-5",
      max_tokens: 2000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: betaZodOutputFormat(SuggestionSchema) },
      system: SYSTEM,
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpeg.toString("base64") } },
            { type: "text", text: "Describe this item for my wardrobe." },
          ],
        },
      ],
    });

    if (response.stop_reason === "refusal") return { error: "Couldn't read this photo. Fill the details in by hand." };
    const out = response.parsed_output;
    if (!out) return { error: "Couldn't read this photo. Fill the details in by hand." };
    if (!out.is_clothing) return { error: "That doesn't look like a clothing item. Try a clearer photo." };

    const clean = (v: string | null | undefined) => (v && v.trim() ? v.trim().slice(0, 120) : undefined);
    return {
      name: clean(out.name),
      category: out.category,
      subcategory: clean(out.subcategory),
      colour: clean(out.colour),
      brand: clean(out.brand),
      season: clean(out.season),
      occasion: clean(out.occasion),
      style: clean(out.style),
      description: out.description?.trim().slice(0, 500) || undefined,
    };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) {
      console.error("[ai] ANTHROPIC_API_KEY was rejected");
      return { error: "Suggestions are misconfigured. Fill the details in by hand." };
    }
    if (e instanceof Anthropic.RateLimitError) return { error: "Too many requests right now. Try again in a minute." };
    if (e instanceof Anthropic.APIError) {
      console.error("[ai] API error %s: %s", e.status, e.message);
      return { error: "Suggestions are unavailable right now." };
    }
    throw e;
  }
}
