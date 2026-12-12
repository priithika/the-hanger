import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import * as z from "zod/v4";
import sharp from "sharp";
import { Category } from "@/generated/prisma/enums";
import { OCCASIONS, SEASONS, STYLES } from "@/lib/catalog";
import { GATEWAY_BASE_URL, friendlyAiError, gatewayToken, textMode } from "./ai-gateway";

/**
 * AI-assisted clothing details. Modular on purpose: the app works fully
 * without it, and nothing here writes to the database. Suggestions go back to
 * the form, the person reviews them, and only their confirmed values are saved.
 *
 * Claude is reached directly with ANTHROPIC_API_KEY (model: ANTHROPIC_MODEL),
 * or through Vercel AI Gateway (model: AI_TEXT_MODEL), see ai-gateway.ts.
 */
export function aiAvailable() {
  return textMode() !== null;
}

export type ClaudeResult<T> = { data: T } | { refused: true } | { error: string };

/** A photo, downscaled and flattened to JPEG: faster, cheaper, and plenty for identification. */
export async function photoForModel(input: Buffer, maxSide = 1024): Promise<{ jpeg: Buffer; width: number; height: number }> {
  const { data, info } = await sharp(input)
    .rotate()
    .resize({ width: maxSide, height: maxSide, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 85 })
    .toBuffer({ resolveWithObject: true });
  return { jpeg: data, width: info.width, height: info.height };
}

let direct: Anthropic | undefined;

/** One image plus an instruction in, JSON matching `schema` out. */
export async function askClaude<S extends z.ZodType>(opts: {
  system: string;
  jpeg: Buffer;
  text: string;
  schema: S;
  maxTokens?: number;
}): Promise<ClaudeResult<z.infer<S>>> {
  const mode = textMode();
  const image = { type: "image" as const, source: { type: "base64" as const, media_type: "image/jpeg" as const, data: opts.jpeg.toString("base64") } };
  const messages = [{ role: "user" as const, content: [image, { type: "text" as const, text: opts.text }] }];
  const max_tokens = opts.maxTokens ?? 2000;

  try {
    if (mode === "anthropic") {
      direct ??= new Anthropic();
      const res = await direct.beta.messages.parse({
        model: process.env.ANTHROPIC_MODEL ?? "claude-opus-5-5",
        max_tokens,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "low", format: betaZodOutputFormat(opts.schema) },
        system: opts.system,
        messages,
      });
      if (res.stop_reason === "refusal" || !res.parsed_output) return { refused: true };
      return { data: res.parsed_output as z.infer<S> };
    }
    if (mode === "gateway") {
      // The OIDC token rotates, so build the client per call.
      const viaGateway = new Anthropic({ apiKey: await gatewayToken(), baseURL: GATEWAY_BASE_URL });
      const res = await viaGateway.messages.parse({
        model: process.env.AI_TEXT_MODEL ?? "anthropic/claude-opus-5-5",
        max_tokens,
        output_config: { effort: "low", format: zodOutputFormat(opts.schema) },
        system: opts.system,
        messages,
      });
      if (res.stop_reason === "refusal" || !res.parsed_output) return { refused: true };
      return { data: res.parsed_output as z.infer<S> };
    }
    return { error: "AI isn't set up yet." };
  } catch (e) {
    if (e instanceof Anthropic.APIError) return { error: friendlyAiError("claude", e.status, e.message) };
    throw e;
  }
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

export const CATEGORY_RULE =
  "category must be one of: TOPS, BOTTOMS, DRESSES (incl. jumpsuits), OUTERWEAR (coats, jackets, blazers), FOOTWEAR, ACCESSORIES (bags, belts, jewellery, hats, scarves, sunglasses), OTHER.";

const SYSTEM = `You catalogue clothing for a personal wardrobe app.
Look at the photo and describe the single main clothing item or accessory in it.
Rules:
- ${CATEGORY_RULE}
- season, if you can tell, should be one of: ${SEASONS.join(", ")}.
- occasion, if you can tell, should be one of: ${OCCASIONS.join(", ")}.
- style, if you can tell, should be one of: ${STYLES.join(", ")}.
- Never guess a brand. Use null unless a logo or label is clearly readable.
- Use British spelling ("colour", "grey"). Keep every value short.`;

const clean = (v: string | null | undefined, max = 120) => (v && v.trim() ? v.trim().slice(0, max) : undefined);

export async function suggestFromPhoto(file: File): Promise<Suggestion | { error: string }> {
  if (!aiAvailable()) return { error: "Suggestions aren't set up yet." };

  let jpeg: Buffer;
  try {
    ({ jpeg } = await photoForModel(Buffer.from(await file.arrayBuffer())));
  } catch {
    return { error: "That file isn't a supported image." };
  }

  if (textMode() === "fake") {
    return { name: "Blue floral dress", category: "DRESSES", subcategory: "Mini dress", colour: "Blue", description: "Fake suggestion for local tests." };
  }

  const res = await askClaude({ system: SYSTEM, jpeg, text: "Describe this item for my wardrobe.", schema: SuggestionSchema });
  if ("error" in res) return { error: res.error };
  if ("refused" in res) return { error: "Couldn't read this photo. Fill the details in by hand." };
  const out = res.data;
  if (!out.is_clothing) return { error: "That doesn't look like a clothing item. Try a clearer photo." };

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
}
