import { connection } from "next/server";
import { prisma } from "@/lib/prisma";

/**
 * Health check endpoint (`GET /api/health`).
 *
 * Used by the Azure Container Apps liveness/readiness probes and by the deploy
 * workflow's post-rollout verification. It is public and unauthenticated, so it
 * returns only coarse status: no error messages, connection strings, or
 * version details beyond the deployed commit SHA.
 *
 * - 200 `{ status: "ok" }` when the app is up and the database answers `SELECT 1`.
 * - 503 `{ status: "degraded" }` when the database is unreachable or too slow.
 *
 * `GIT_SHA` is baked into the image at build time (Dockerfile build arg), which
 * lets the deploy workflow confirm the new revision is the one actually serving.
 */

/** How long the database may take to answer before the check counts as failed. */
const DB_TIMEOUT_MS = 3000;

/** Resolves true when the database answers a trivial query within the timeout. */
const isDatabaseUp = async (): Promise<boolean> => {
  const timeout = new Promise<false>((resolve) =>
    setTimeout(() => resolve(false), DB_TIMEOUT_MS),
  );
  const query = prisma.$queryRaw`SELECT 1`.then(
    () => true as const,
    () => false as const,
  );
  return Promise.race([query, timeout]);
};

export const GET = async (): Promise<Response> => {
  // Health must reflect the live state on every call, never a prerendered
  // snapshot, so opt this handler into request-time rendering explicitly.
  await connection();

  const databaseUp = await isDatabaseUp();

  return Response.json(
    {
      status: databaseUp ? "ok" : "degraded",
      database: databaseUp ? "up" : "down",
      commit: process.env.GIT_SHA ?? "unknown",
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    },
    {
      status: databaseUp ? 200 : 503,
      headers: { "Cache-Control": "no-store" },
    },
  );
};
