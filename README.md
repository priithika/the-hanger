# the hanger

A shared digital wardrobe for two. One account, two completely separate closets (**His** and **Her**), each with its own clothes, outfits, wear history and stats.

- Photograph and catalogue clothing (multiple photos, camera capture, main photo, metadata)
- Visual gallery with categories, search and paging
- Outfit Studio: free-form canvas with drag, pinch, resize, rotate, layering, snap guides, zoom and auto-arrange
- Saved outfits (edit, duplicate, delete) and a wear diary
- Add clothes from a photo of you wearing them: a clothes model running on the phone finds each piece and cuts it out (transparent, 4:5). You can look a piece up online and pick the shop listing that is yours, and you check every piece before it is saved as its own item. Free, and the photo stays on the phone. Items saved from a full photo get "Cut out from photo" too.
- Optional AI extras: suggestions for item details and AI product photos, always reviewed before saving

## Stack

| Layer | Choice | Why |
|---|---|---|
| App | Next.js 16 (App Router, Server Actions), React 19, TypeScript | One deployable unit; server code never ships to the browser |
| Styling | Tailwind CSS 4, Pacifico (brand script) + Nunito Sans (UI) | Design tokens in `src/app/globals.css` |
| Database | PostgreSQL + Prisma 7 (`@prisma/adapter-pg`) | Migrations in `prisma/migrations` |
| Auth | In-app: bcrypt (12 rounds), random session tokens stored as SHA-256 hashes, httpOnly cookies, one-hour single-use reset tokens | Keeps users next to the data they own, so ownership checks live in one place |
| Photos | `sharp` re-encodes every upload (validates, strips EXIF/GPS, auto-rotates, 1600px + 600px WebP). Storage adapter: local disk, a **private** Vercel Blob store (production) or a private Supabase Storage bucket | Photos are only served through `/api/files`, which checks the account |
| Email | Resend (optional) | Reset links print to the server log in development |
| Outfit photos | On-device clothes segmentation: `segformer_b2_clothes` (MIT, 8-bit ONNX, 29 MB) on `onnxruntime-web` in a Web Worker; "Search with Google Lens" and "Paste shop link" per piece | Free and private: the photo never leaves the phone; a Lens search sends only one piece's cutout, and only on tap |
| AI | Claude (vision, structured output) via `@anthropic-ai/sdk`; product photos from Gemini image models via the AI SDK; both through Vercel AI Gateway | Optional extras, off until switched on; the app is complete without them |

## How closet separation is enforced

1. **Database.** Every outfit item and wear entry carries `closetId`, and composite foreign keys `(outfitId, closetId)` and `(clothingItemId, closetId)` point at `(id, closetId)` on the parent. Postgres itself refuses an outfit that mixes closets, even if application code is bypassed.
2. **Service layer.** Every read and write goes through `getCloset(auth, slug)` (`src/server/closets.ts`), which resolves the closet from the signed-in account. Records from the other closet or another account are reported as "not found", never as "forbidden".
3. **Files.** Photo keys start with the account id; `/api/files` serves a key only to that account.
4. **Tests.** `tests/isolation.test.ts` tries the cross-closet and cross-account attacks directly.

Deleting an item that is used in an outfit soft-deletes it, so past outfits and wear history stay intact. Deleting a worn outfit hides it from the gallery but keeps it in history. Unused items and unworn outfits are removed for good.

## Run it locally

Needs Node 20+ and Postgres 14+.

```bash
cp .env.example .env            # then set DATABASE_URL
npm install                     # also generates the Prisma client
npm run db:migrate              # applies migrations
npm run dev                     # http://localhost:3000
```

Optional demo data (separate account, clearly marked, local storage only):

```bash
npm run seed:demo               # demo@thehanger.local / demo-wardrobe
```

## Tests

Integration tests run against a real Postgres database (`hanger_test` by default, override with `TEST_DATABASE_URL`). They truncate that database, so never point them at real data.

```bash
createdb hanger_test
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/hanger_test npm run db:migrate
npm test
```

Also: `npm run typecheck`, `npm run lint`, `npm run build`.

## Deploy (Vercel + Supabase)

Production runs on Vercel (region `bom1`, Mumbai) with Supabase Postgres (`ap-south-1`) and a private Vercel Blob store for photos.

1. **Database role.** The app connects as a dedicated role (`hanger_app`), not `postgres`. It owns the app's tables and is not a superuser. RLS is enabled on every table with no policies and all privileges revoked from `anon`/`authenticated`, so Supabase's public Data API can't read wardrobe data even with the anon key.
2. **Migrate.** Apply `prisma/migrations` as that role (`npm run db:migrate` with a session-mode or direct URL), or run the SQL in the Supabase SQL editor after `set role hanger_app;` and record the row in `_prisma_migrations`.
3. **Connection string.** Use the Supavisor **transaction pooler** (port `6543`) with the role's tenant-qualified user:
   `postgresql://hanger_app.<project-ref>:<password>@aws-1-<region>.pooler.supabase.com:6543/postgres`
   Leave out `sslmode`: `src/lib/db-config.ts` turns on TLS for Supabase hosts and verifies the server against the pinned Supabase Root 2021 CA (`src/lib/supabase-ca.ts`). Check the pooler host in Project settings > Database > Connect; some projects are on `aws-0`.
4. **Photos.** Create a **private** Blob store in Vercel (Storage > Blob) and connect it to the project, which adds `BLOB_READ_WRITE_TOKEN`. Photos are never public: the browser only ever sees `/api/files/...`, which checks the account before streaming the file.
5. **Vercel environment variables:**
   - `DATABASE_URL` (pooler URL above, marked Sensitive)
   - `APP_URL` (only for a custom domain; on Vercel it defaults to the project's production domain, used in reset emails)
   - `STORAGE_DRIVER=vercel-blob` (`BLOB_READ_WRITE_TOKEN` comes from the store connection)
   - `RESEND_API_KEY`, `MAIL_FROM` (password reset emails)
6. **Deploy.** `npm run build` runs `prisma generate` first. `GET /api/health` returns `{ ok, db }` for uptime checks.

### Outfit photos (on the phone, free)

"From an outfit photo" on the Add screen and "Cut out from photo" on an item need no AI service and cost nothing:

- **Model.** [`Xenova/segformer_b2_clothes`](https://huggingface.co/Xenova/segformer_b2_clothes) (MIT licence), the 8-bit ONNX file, 29 MB. `npm run build` first runs `scripts/web-assets.mjs`, which downloads the file pinned in `src/lib/outfit-finder/model.json` (exact commit, size and SHA-256 checked) into `public/models/`. The app then serves it from its own domain with a one-year immutable cache. On Vercel a failed download fails the build; locally it only warns, and the browser falls back to the same pinned file on Hugging Face. To change the model, change `model.json` (new file name, size and hash).
- **In the browser.** `src/lib/outfit-finder/` runs the model with `onnxruntime-web` (WebAssembly, one thread) in a Web Worker, keeps the downloaded model in the Cache API (checked against the hash), and cuts each piece out with a feathered mask. The photo never leaves the phone. The pure image maths (finding pieces, cleaning masks, colours, names) is in `src/lib/garments.ts`.
- **Coats.** The model has no label for coats: it calls a long coat a top, a dress and a skirt. `joinGarments` puts same-colour top, dress and skirt parts that touch (or meet at a belt) back together: a coat when trousers are also in the photo, otherwise a dress. A top and a skirt alone stay apart, since they are often a set.
- **Search with Google Lens.** Free, no key. Google Lens has no API, and Google refuses pictures posted to it from other sites, but it takes a picture by its address (`lens.google.com/uploadbyurl`). So the tap uploads that one cutout to `/api/lens-photo` (signed in, same site), which flattens it onto white and keeps it in storage under `lens/<expiry>-<uuid>.jpg` (Blob deletes it after a day). `/api/lens-photo/<name>` serves it without sign-in, for Google to fetch, for 10 minutes only. The browser opens the tab during the tap and points it at Lens once the upload is done (a link appears instead if the tab was blocked).
- **Paste shop link.** Free, no key. Under each piece the person pastes the product page they found (shop apps' share text like "Check this out https://myntr.it/x" works too). `/api/shop-link` reads that page like a chat app's link preview: schema.org `Product` JSON-LD first, then Open Graph and `product:price` tags, for the name, photo, price, brand and shop. Only public https hosts are fetched (every redirect checked again, private addresses refused, 3 MB and 12 s at most), tracking parameters are dropped from the saved link. The person sees what was read before saving: the name fills in (unless they typed one), the brand and a note with title, shop, price and link are saved, and the shop's photo becomes the main photo (fetched on save, image types only, at least 300 px). When a shop won't answer, the link is still saved.

| Variable | Effect |
|---|---|
| `NEXT_PUBLIC_SEG_FAKE=1` | Build-time switch: a colour-matching stand-in for the model, for local tests |

### AI extras (optional)

Detail suggestions and the AI product photo go through **Vercel AI Gateway**. They are off until `AI_GATEWAY=1` is set; on Vercel the deployment's own OIDC token then authenticates, so no AI key is stored anywhere. Usage is billed to the team's AI Gateway credits (Vercel > AI Gateway). Roughly: suggesting details is about $0.01-0.02 (Claude Opus 5.5), and each product photo is about $0.07 (`google/gemini-3.1-flash-image`).

AI Gateway won't spend anything, even its free monthly credit, until the team has a card on file (Vercel > AI Gateway > add card). Until then AI requests fail with `customer_verification_required` and the app says so. The free credit covers only Vercel's "Free Tier eligible" models; for any other model, buy AI Gateway credits.

| Variable | Effect |
|---|---|
| `AI_GATEWAY=1` | Switch the AI extras on through AI Gateway |
| `AI_TEXT_MODEL` | Gateway model for suggestions (default `anthropic/claude-opus-5-5`) |
| `AI_IMAGE_MODEL` | Gateway model for product photos (default `google/gemini-3.1-flash-image`) |
| `AI_GATEWAY_API_KEY` | Use the gateway with a key instead (local development); also switches it on |
| `ANTHROPIC_API_KEY` | Call Claude directly for suggestions (`ANTHROPIC_MODEL` to change the model). Product photos still need the gateway |
| `AI_DISABLED=1` | Hide every AI feature |
| `AI_FAKE=1` | Canned AI answers for local tests (ignored on Vercel) |

Every account gets a daily allowance for paid calls (`src/server/ai-quota.ts`: 100 detail suggestions, and 30 AI product photos or online look-ups, per UTC day), so open sign-up can't run up the bill. Set a budget in AI Gateway for a hard monthly cap.

Supabase Storage still works instead of Blob: `STORAGE_DRIVER=supabase`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_BUCKET` (private bucket).

Uploads are compressed in the browser before sending (about 300 KB a photo), so a full 8-photo item stays under Vercel's 4.5 MB request limit.

## Project layout

```
prisma/schema.prisma        data model (+ migrations, demo seed)
src/server/                 service layer: accounts, closets, items, outfits, ai (+ outfit-ai, cutout, ai-quota), lens (online look-up)
src/lib/                    db client, auth (session, tokens, password), storage, images
src/lib/outfit-finder/      on-device clothes model (Web Worker) + garments.ts image maths
scripts/web-assets.mjs      fetches the pinned clothes model into public/models at build time
src/app/(auth)/             welcome, sign up, sign in, password reset
src/app/closets/            "whose wardrobe?"
src/app/closet/[slug]/      gallery, add, items, studio, outfits, history, profile, archive
src/components/             brand (logo), ui kit, closet, outfits (Studio canvas)
tests/                      integration tests (Vitest + Postgres)
```

## Brand

Colours: burgundy `#76243B`, ivory `#FFF8F2`, blush `#F1CFD1`, rose `#D9B2B7`, text `#35272A`, muted `#927D80`. His closet uses burgundy and ivory, Her closet adds soft blush.

The logo in `src/components/brand/Logo.tsx` is traced from the approved hand-drawn artwork into a single SVG path, so it stays crisp at any size and takes the burgundy or ivory tone. App icons, favicon, Open Graph image and the web app manifest live in `src/app/` and `public/`.

## Not done yet / needs configuration

- `RESEND_API_KEY` for password reset emails in production
- AI extras: a card on the team's AI Gateway, then `AI_GATEWAY=1`
- Login rate limiting (add at the edge, e.g. Vercel Firewall rule on `POST /login`)
