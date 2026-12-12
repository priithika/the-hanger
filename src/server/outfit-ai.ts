import "server-only";
import { generateText } from "ai";
import * as z from "zod/v4";
import sharp from "sharp";
import { Category } from "@/generated/prisma/enums";
import { boxFromCorners, type Box } from "@/lib/outfit-crop";
import { CATEGORY_RULE, askClaude, photoForModel } from "./ai";
import { friendlyAiError, imageMode, textMode } from "./ai-gateway";
import { productShot } from "./cutout";

/**
 * "Pull the clothes out of an outfit photo", in two steps the person controls:
 *
 * 1. findPieces: Claude lists each piece worn in the photo, with a box around it.
 * 2. renderPiece: an image model redraws one piece on its own as a clean
 *    product photo (hidden parts completed, person and background gone), which
 *    cutout.ts then turns into a transparent cutout for the closet.
 *
 * Nothing here saves anything: the person reviews the results and saves the
 * pieces they want as items through the normal item form actions.
 */

export const MAX_PIECES = 6;

const CATEGORIES = Object.values(Category) as [Category, ...Category[]];

export type Piece = {
  id: string;
  name: string;
  category: Category;
  subcategory: string;
  colour: string;
  description: string;
  /** White, cream or another very pale piece: rendered on grey so the cutout keeps its edges. */
  light: boolean;
  box: Box;
};

/** What the browser sends back to render one piece. Everything is re-checked. */
export const pieceInput = z.object({
  name: z.string().trim().min(1).max(80),
  category: z.enum(CATEGORIES),
  subcategory: z.string().trim().max(60).default(""),
  colour: z.string().trim().max(60).default(""),
  description: z.string().trim().max(300).default(""),
  light: z.boolean().default(false),
});
export type PieceInput = z.infer<typeof pieceInput>;

const PiecesSchema = z.object({
  is_outfit_photo: z.boolean().describe("false if no wearable clothing or accessories are visible"),
  pieces: z.array(
    z.object({
      name: z.string().describe("Short natural name, e.g. 'Blue floral midi dress'"),
      category: z.enum(CATEGORIES),
      subcategory: z.string().describe("Garment type, e.g. 'Midi dress', 'Sandals', 'Tote bag'"),
      colour: z.string().describe("Main colour in plain words, e.g. 'Navy', 'Cream with blue stripes'"),
      description: z.string().describe("One short sentence on fabric, pattern, cut and notable details"),
      light: z.boolean().describe("true if the piece is white, cream, ivory, beige or another very pale colour"),
      box: z
        .object({ x1: z.number(), y1: z.number(), x2: z.number(), y2: z.number() })
        .describe("The piece's bounding box in pixels of this image: x1,y1 top-left corner, x2,y2 bottom-right corner"),
    }),
  ),
});

const FIND_SYSTEM = `You catalogue clothing for a personal wardrobe app.
The photo shows someone wearing an outfit, or clothes laid out. List every separate piece that could go in a wardrobe: garments, footwear, bags, hats, belts, scarves, sunglasses and clearly visible jewellery.
Rules:
- One entry per physical piece. A pair of shoes or a pair of earrings is one piece.
- Skip pieces that are mostly hidden or too small to make out, and anything that isn't worn or carried (furniture, phones, scenery).
- At most ${MAX_PIECES} pieces, most prominent first.
- box: a tight box around the visible part of the piece, in pixels of this image.
- ${CATEGORY_RULE}
- Never guess a brand. Use British spelling ("colour", "grey"). Keep every value short.`;

const short = (v: string, max: number) => v.trim().replace(/\s+/g, " ").slice(0, max);

export async function findPieces(photo: Buffer): Promise<{ pieces: Piece[] } | { error: string }> {
  const mode = textMode();
  if (!mode) return { error: "AI isn't set up yet." };

  let img: Awaited<ReturnType<typeof photoForModel>>;
  try {
    img = await photoForModel(photo, 1024);
  } catch {
    return { error: "That file isn't a supported image." };
  }
  if (mode === "fake") return { pieces: FAKE_PIECES };

  const res = await askClaude({
    system: FIND_SYSTEM,
    jpeg: img.jpeg,
    text: `This photo is ${img.width}×${img.height} pixels. List the pieces in it.`,
    schema: PiecesSchema,
    maxTokens: 4000,
  });
  if ("error" in res) return { error: res.error };
  if ("refused" in res) return { error: "Couldn't read this photo. Try another one." };

  const pieces: Piece[] = [];
  for (const p of res.data.pieces) {
    const box = boxFromCorners(p.box, img.width, img.height);
    if (!box || !p.name.trim()) continue;
    pieces.push({
      id: crypto.randomUUID(),
      name: short(p.name, 80),
      category: p.category,
      subcategory: short(p.subcategory, 60),
      colour: short(p.colour, 60),
      description: short(p.description, 300),
      light: p.light,
      box,
    });
    if (pieces.length === MAX_PIECES) break;
  }
  if (!res.data.is_outfit_photo || pieces.length === 0) {
    return { error: "Couldn't spot any clothes in this photo. Try one where the outfit is clearly visible." };
  }
  return { pieces };
}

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
 * `photo` should already show the piece large (see cropRect in lib/outfit-crop).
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

const FAKE_PIECES: Piece[] = [
  {
    id: "fake-dress",
    name: "Blue floral dress",
    category: "DRESSES",
    subcategory: "Midi dress",
    colour: "Blue",
    description: "Fake piece for local tests.",
    light: false,
    box: { x: 0.3, y: 0.2, w: 0.4, h: 0.55 },
  },
  {
    id: "fake-shoes",
    name: "White trainers",
    category: "FOOTWEAR",
    subcategory: "Trainers",
    colour: "White",
    description: "Fake piece for local tests.",
    light: true,
    box: { x: 0.35, y: 0.82, w: 0.3, h: 0.12 },
  },
];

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
