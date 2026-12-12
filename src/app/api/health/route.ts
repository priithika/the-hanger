import { db } from "@/lib/db";

// Liveness + database check for uptime monitors. Reveals nothing beyond up/down.
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

export async function GET() {
  try {
    await db.$queryRaw`SELECT 1`;
    return Response.json({ ok: true, db: "up" }, { headers });
  } catch (err) {
    console.error("[health] database check failed", err);
    return Response.json({ ok: false, db: "down" }, { status: 503, headers });
  }
}
