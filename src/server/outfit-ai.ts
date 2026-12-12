import "server-only";
import { generateText } from "ai";
import sharp from "sharp";
import type { Category } from "@/generated/prisma/enums";
import { photoForModel } from "./ai";
import { friendlyAiError, imageMode } from "./ai-gateway";
import { productShot } from "./cutout";

/**
 * Optional AI product photo of a saved item (item page, only when AI Gateway
 * is switched on): an image model redraws the piece on its own as a clean
 * product photo (hidden parts completed, person and background gone), which
 * cutout.ts then turns into a transparent cutout. The free, on-device cutout
 * (lib/outfit-finder) is the default; this is an extra.
 */

export type PieceInput = {
  name: string;
  category: Category;
  subcategory: string;
  colour: string;
  description: string;
  /** White, cream or another very pale piece: rendered on grey so the cutout keeps its edges. */
  light: boolean;
};

function renderPrompt(p: PieceInput) {
  const what = [p.name, p.colour && `colour: ${p.colour}`, p.subcategory && `type: ${p.subcategory}`].filter(Boolean).join("; ");
  const pose =
    p.category === "FOOTWEAR"
      ? "Show the pair together, side by side, from a three-quarter front angle."
      : p.category === "ACCESSORIES"
        ? "Show it on its own from the front, the whole piece in view."
        : "Show it from the front, shaped naturally as if on an invisible mannequin, the whole garment in view.";
  const backdrop = p.light ? "light grey (#B8B8B8)" : "pure white (#FFFFFF)";
  return `Create an online-shop product photo of one item from this photo: ${what}.${p.description ? ` ${p.description}` : ""}

- Only this item. No person, face, skin, hair or hands, no mannequin or hanger, no other clothing, no props.
- ${pose} Centre it with a little space around it.
- Keep it faithful to the photo: the same colours, pattern, print, fabric, texture, trims, buttons and length. Where the body, arms, hair or a bag hide part of it, complete that part to match. Don't add logos, text or details that aren't in the photo.
- Background: plain, seamless, evenly lit ${backdrop}. No shadow, no gradient, no floor line.`;
}

/** Error status from the AI SDK or AI Gateway, including one wrapped by a retry. */
function statusOf(e: unknown): number | undefined {
  const err = e as { statusCode?: unknown; lastError?: unknown } | null;
  if (typeof err?.statusCode === "number") return err.statusCode;
  if (err?.lastError) return statusOf(err.lastError);
  return undefined;
}

/**
 * Redraws one piece as a product photo and cuts it out.
 */
export async function renderPiece(photo: Buffer, piece: PieceInput): Promise<{ image: Buffer; transparent: boolean } | { error: string }> {
  const mode = imageMode();
  if (!mode) return { error: "Product photos aren't set up yet." };

  let jpeg: Buffer;
  try {
    ({ jpeg } = await photoForModel(photo, 1280));
  } catch {
    return { error: "That file isn't a supported image." };
  }

  let generated: Buffer;
  if (mode === "fake") {
    generated = await fakeProductPhoto(piece);
  } else {
    try {
      const result = await generateText({
        // A plain "provider/model" id goes through Vercel AI Gateway, which
        // authenticates with AI_GATEWAY_API_KEY or, on Vercel, the deployment's OIDC token.
        model: process.env.AI_IMAGE_MODEL ?? "google/gemini-3.1-flash-image",
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: renderPrompt(piece) },
              { type: "file", data: jpeg, mediaType: "image/jpeg" },
            ],
          },
        ],
        providerOptions: {
          google: { responseModalities: ["TEXT", "IMAGE"], imageConfig: { aspectRatio: "4:5" } },
          vertex: { responseModalities: ["TEXT", "IMAGE"], imageConfig: { aspectRatio: "4:5" } },
        },
        maxRetries: 1,
        abortSignal: AbortSignal.timeout(50_000),
      });
      const file = result.files.find((f) => f.mediaType.startsWith("image/"));
      if (!file) {
        console.warn("[ai] image model returned no image (finish: %s): %s", result.finishReason, result.text.slice(0, 200));
        return { error: "Couldn't make a photo of this piece. Try again." };
      }
      generated = Buffer.from(file.uint8Array);
    } catch (e) {
      if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) {
        return { error: "That took too long. Try again." };
      }
      return { error: friendlyAiError("image", statusOf(e), e) };
    }
  }

  try {
    const shot = await productShot(generated);
    return { image: shot.data, transparent: shot.transparent };
  } catch (e) {
    console.error("[ai] could not process generated image", e);
    return { error: "Couldn't make a photo of this piece. Try again." };
  }
}

// ---- Fake mode (AI_FAKE=1, local tests only) -------------------------------

const FAKE_COLOURS: [RegExp, string][] = [
  [/navy/i, "#1F2A44"], [/blue/i, "#3B5BA9"], [/black/i, "#1E1E1E"], [/white|ivory/i, "#F7F7F2"],
  [/cream|beige/i, "#E9DCC2"], [/red/i, "#B23A3A"], [/green/i, "#3E7B4F"], [/pink/i, "#E7A1B0"],
  [/brown/i, "#7A5235"], [/gr[ae]y/i, "#8A8A8A"], [/yellow/i, "#E5C55A"],
];

async function fakeProductPhoto(p: PieceInput): Promise<Buffer> {
  const fill = FAKE_COLOURS.find(([re]) => re.test(p.colour))?.[1] ?? "#76243B";
  const bg = p.light ? "#B8B8B8" : "#FFFFFF";
  const shape =
    p.category === "FOOTWEAR"
      ? `<rect x="180" y="560" width="200" height="120" rx="50" fill="${fill}"/><rect x="420" y="560" width="200" height="120" rx="50" fill="${fill}"/>`
      : `<path d="M330 150 h140 l40 120 l120 600 h-500 l120 -600 z" fill="${fill}"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1000"><rect width="800" height="1000" fill="${bg}"/>${shape}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}
