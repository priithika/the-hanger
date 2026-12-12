# the hanger

A shared digital wardrobe for two. One account, two completely separate closets (**His** and **Her**), each with its own clothes, outfits, wear history and stats.

- Photograph and catalogue clothing (multiple photos, camera capture, main photo, metadata)
- Visual gallery with categories, search and paging
- Outfit Studio: free-form canvas with drag, pinch, resize, rotate, layering, snap guides, zoom and auto-arrange
- Saved outfits (edit, duplicate, delete) and a wear diary
- Optional AI suggestions for item details, always reviewed before saving
- Add clothes from a photo of you wearing them: AI finds each piece, makes a clean product photo (cut out, 4:5) of the ones you pick, and you check them before they are saved as separate items. Saved items get a "Make product photo" button too.

## Stack

| Layer | Choice | Why |
|---|---|---|
| App | Next.js 16 (App Router, Server Actions), React 19, TypeScript | One deployable unit; server code never ships to the browser |
| Styling | Tailwind CSS 4, Pacifico (brand script) + Nunito Sans (UI) | Design tokens in `src/app/globals.css` |
| Database | PostgreSQL + Prisma 7 (`@prisma/adapter-pg`) | Migrations in `prisma/migrations` |
| Auth | In-app: bcrypt (12 rounds), random session tokens stored as SHA-256 hashes, httpOnly cookies, one-hour single-use reset tokens | Keeps users next to the data they own, so ownership checks live in one place |
| Photos | `sharp` re-encodes every upload (validates, strips EXIF/GPS, auto-rotates, 1600px + 600px WebP). Storage adapter: local disk, a **private** Vercel Blob store (production) or a private Supabase Storage bucket | Photos are only served through `/api/files`, which checks the account |
| Email | Resend (optional) | Reset links print to the server log in development |
| AI | Claude (vision, structured output) via `@anthropic-ai/sdk`; product photos from Gemini image models via the AI SDK; both through Vercel AI Gateway | Optional; the app is complete without it |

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

### AI (optional)

On Vercel, AI goes through **Vercel AI Gateway** and authenticates with the deployment's own OIDC token, so no AI key is stored anywhere. Usage is billed to the team's AI Gateway credits (Vercel > AI Gateway). Roughly: finding the pieces in a photo or suggesting details is about $0.01-0.02 (Claude Opus 5.5), and each product photo is about $0.07 (`google/gemini-3.1-flash-image`).

AI Gateway won't spend anything, even its free monthly credit, until the team has a card on file (Vercel > AI Gateway > add card). Until then AI requests fail with `customer_verification_required` and the app says so. The free credit covers only Vercel's "Free Tier eligible" models; for any other model, buy AI Gateway credits.

| Variable | Effect |
|---|---|
| `AI_TEXT_MODEL` | Gateway model for suggestions and finding pieces (default `anthropic/claude-opus-5-5`) |
| `AI_IMAGE_MODEL` | Gateway model for product photos (default `google/gemini-3.1-flash-image`) |
| `AI_GATEWAY_API_KEY` | Use the gateway outside Vercel (local development) |
| `ANTHROPIC_API_KEY` | Call Claude directly instead of through the gateway (`ANTHROPIC_MODEL` to change the model). Product photos still need the gateway |
| `AI_DISABLED=1` | Hide every AI feature |
| `AI_FAKE=1` | Canned AI answers for local tests (ignored on Vercel) |

Every account gets a daily AI allowance (`src/server/ai-quota.ts`: 100 suggestions or piece searches and 30 product photos per UTC day), so open sign-up can't run up the bill. Set a budget in AI Gateway for a hard monthly cap.

Supabase Storage still works instead of Blob: `STORAGE_DRIVER=supabase`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_BUCKET` (private bucket).

Uploads are compressed in the browser before sending (about 300 KB a photo), so a full 8-photo item stays under Vercel's 4.5 MB request limit.

## Project layout

```
prisma/schema.prisma        data model (+ migrations, demo seed)
src/server/                 service layer: accounts, closets, items, outfits, ai (+ outfit-ai, cutout, ai-quota)
src/lib/                    db client, auth (session, tokens, password), storage, images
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
- Background removal for photos added the normal way ("Make product photo" on the item covers it with AI meanwhile)
- Login rate limiting (add at the edge, e.g. Vercel Firewall rule on `POST /login`)
