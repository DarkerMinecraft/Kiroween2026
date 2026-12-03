import { NextResponse } from "next/server";
import { recordAuditEvent } from "@/lib/audit";
import { buildDataExport } from "@/lib/data-export";
import { prisma } from "@/lib/prisma";
import { getActualRole } from "@/lib/session-role";

export const dynamic = "force-dynamic";

const EXPORT_LIMIT = 5;
const EXPORT_WINDOW_MS = 60 * 60 * 1000;
const NO_STORE = { "Cache-Control": "no-store" } as const;

const jsonError = (status: number, error: string, extra?: Record<string, unknown>) =>
  NextResponse.json({ error, ...extra }, { status, headers: NO_STORE });

export const GET = async () => {
  const state = await getActualRole();
  if (state.status === "signed_out") return jsonError(401, "Please sign in to export your data.");
  if (state.status === "no_role") return jsonError(403, "Your account cannot export data.");

  const { userId, role } = state;

  try {
    const since = new Date(Date.now() - EXPORT_WINDOW_MS);
    const recent = await prisma.auditEvent.findMany({
      where: { userId, action: "data_export", occurredAt: { gte: since } },
      orderBy: { occurredAt: "desc" },
      take: EXPORT_LIMIT,
      select: { occurredAt: true },
    });

    if (recent.length >= EXPORT_LIMIT) {
      // The oldest of the latest five leaves the window first, freeing a slot.
      const nextAllowedAt = new Date(recent[EXPORT_LIMIT - 1].occurredAt.getTime() + EXPORT_WINDOW_MS);
      const retryAfterSeconds = Math.max(1, Math.ceil((nextAllowedAt.getTime() - Date.now()) / 1000));
      return NextResponse.json(
        {
          error: `You can export your data up to ${EXPORT_LIMIT} times per hour. Try again after ${nextAllowedAt.toISOString()}.`,
          nextAllowedAt: nextAllowedAt.toISOString(),
        },
        { status: 429, headers: { ...NO_STORE, "Retry-After": String(retryAfterSeconds) } },
      );
    }

    const data = await buildDataExport(userId, role);
    // Buffer fully so a failure never yields partial file content.
    const body = JSON.stringify(data, null, 2);
    await recordAuditEvent(userId, "data_export");

    const date = data.generatedAt.slice(0, 10);
    return new NextResponse(body, {
      status: 200,
      headers: {
        ...NO_STORE,
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="mabel-data-export-${date}.json"`,
      },
    });
  } catch {
    return jsonError(500, "We couldn't prepare your data export. Please try again.");
  }
};
