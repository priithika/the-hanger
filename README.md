# the hanger

A shared digital wardrobe for two. One account, two completely separate closets (**His** and **Her**), each with its own clothes, outfits, wear history and stats.

- Photograph and catalogue clothing (multiple photos, camera capture, main photo, metadata)
- Visual gallery with categories, search and paging
- Outfit Studio: free-form canvas with drag, pinch, resize, rotate, layering, snap guides, zoom and auto-arrange
- Saved outfits (edit, duplicate, delete) and a wear diary
- Optional AI suggestions for item details, always reviewed before saving

## Stack

| Layer | Choice | Why |
|---|---|---|
| App | Next.js 16 (App Router, Server Actions), React 19, TypeScript | One deployable unit; server code never ships to the browser |
| Styling | Tailwind CSS 4, Pacifico (brand script) + Nunito Sans (UI) | Design tokens in `src/app/globals.css` |
| Database | PostgreSQL + Prisma 7 (`@prisma/adapter-pg`) | Migrations in `prisma/migrations` |
| Auth | In-app: bcrypt (12 rounds), random session tokens stored as SHA-256 hashes, httpOnly cookies, one-hour single-use reset tokens | Keeps users next to the data they own, so ownership checks live in one place |
| Photos | `sharp` re-encodes every upload (validates, strips EXIF/GPS, auto-rotates, 1600px + 600px WebP). Storage adapter: local disk or a **private** Supabase Storage bucket | Photos are only served through `/api/files`, which checks the account |
| Email | Resend (optional) | Reset links print to the server log in development |
| AI | Claude vision via `@anthropic-ai/sdk`, structured output | Optional; the app is complete without it |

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

1. **Supabase:** create a project. Copy the pooled connection string (Project settings > Database). In Storage, create a **private** bucket named `wardrobe`. Copy the `service_role` key (Project settings > API). Keep it server-side only.
2. **Migrate:** `DATABASE_URL=<direct connection string> npm run db:migrate`
3. **Vercel:** import the repo and set these environment variables:
   - `DATABASE_URL` (pooled URL, append `?pgbouncer=true&connection_limit=1`)
   - `APP_URL` (e.g. `https://thehanger.vercel.app`)
   - `STORAGE_DRIVER=supabase`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_BUCKET=wardrobe`
   - `RESEND_API_KEY`, `MAIL_FROM` (needed for password reset emails in production)
   - `ANTHROPIC_API_KEY` (optional, enables AI suggestions)
4. Deploy. `npm run build` runs `prisma generate` first.

Uploads are compressed in the browser before sending (about 300 KB a photo), so a full 8-photo item stays under Vercel's 4.5 MB request limit.

## Project layout

```
prisma/schema.prisma        data model (+ migrations, demo seed)
src/server/                 service layer: accounts, closets, items, outfits, ai
src/lib/                    db client, auth (session, tokens, password), storage, images
src/app/(auth)/             welcome, sign up, sign in, password reset
src/app/closets/            "whose wardrobe?"
src/app/closet/[slug]/      gallery, add, items, studio, outfits, history, profile, archive
src/components/             brand (logo), ui kit, closet, outfits (Studio canvas)
tests/                      integration tests (Vitest + Postgres)
```

## Brand

Colours: burgundy `#76243B`, ivory `#FFF8F2`, blush `#F1CFD1`, rose `#D9B2B7`, text `#35272A`, muted `#927D80`. His closet uses burgundy and ivory, Her closet adds soft blush.

The logo in `src/components/brand/Logo.tsx` is a **placeholder** drawn from the brief. To use the final artwork, replace the SVG inside `Logo` (keep its props) and every screen updates.

## Not done yet / needs configuration

- Final logo artwork (placeholder in use)
- `ANTHROPIC_API_KEY` for AI suggestions (feature hidden until set)
- `RESEND_API_KEY` for password reset emails in production
- Automatic background removal for photos (the canvas blends white backgrounds into the ivory canvas meanwhile)
- Login rate limiting (add at the edge, e.g. Vercel Firewall rule on `POST /login`)
