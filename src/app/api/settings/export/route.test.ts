import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  getActualRole: vi.fn(),
  findMany: vi.fn(),
  buildDataExport: vi.fn(),
  recordAuditEvent: vi.fn(),
}));

vi.mock("@/lib/session-role", () => ({ getActualRole: m.getActualRole }));
vi.mock("@/lib/prisma", () => ({ prisma: { auditEvent: { findMany: m.findMany } } }));
vi.mock("@/lib/data-export", () => ({ buildDataExport: m.buildDataExport }));
vi.mock("@/lib/audit", () => ({ recordAuditEvent: m.recordAuditEvent }));

import { GET } from "./route";

const signedIn = { status: "ok", userId: "user-1", role: "SENIOR" };

beforeEach(() => {
  vi.resetAllMocks();
  m.getActualRole.mockResolvedValue(signedIn);
  m.findMany.mockResolvedValue([]);
  m.recordAuditEvent.mockResolvedValue(undefined);
  m.buildDataExport.mockResolvedValue({ generatedAt: "2030-01-02T03:04:05.000Z", profile: { name: "Test" } });
});

describe("GET /api/settings/export", () => {
  it("returns the export with attachment filename and no-store headers, and records an audit event", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="mabel-data-export-2030-01-02.json"');
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(JSON.parse(await res.text()).profile.name).toBe("Test");
    expect(m.recordAuditEvent).toHaveBeenCalledWith("user-1", "data_export");
  });

  it("returns 401 with no-store when signed out", async () => {
    m.getActualRole.mockResolvedValue({ status: "signed_out" });
    const res = await GET();
    expect(res.status).toBe(401);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(m.buildDataExport).not.toHaveBeenCalled();
  });

  it("returns 429 with the next allowed time after 5 exports in an hour", async () => {
    const now = Date.now();
    const oldest = new Date(now - 10 * 60 * 1000);
    const fifth = new Date(oldest.getTime());
    m.findMany.mockResolvedValue([1, 2, 3, 4].map((i) => ({ occurredAt: new Date(now - i * 1000) })).concat({ occurredAt: fifth }));

    const res = await GET();
    const body = await res.json();
    const expected = new Date(fifth.getTime() + 60 * 60 * 1000).toISOString();
    expect(res.status).toBe(429);
    expect(body.nextAllowedAt).toBe(expected);
    expect(body.error).toContain(expected);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(m.buildDataExport).not.toHaveBeenCalled();
    expect(m.recordAuditEvent).not.toHaveBeenCalled();
  });

  it("allows the export when only 4 were made in the last hour", async () => {
    m.findMany.mockResolvedValue([1, 2, 3, 4].map((i) => ({ occurredAt: new Date(Date.now() - i * 1000) })));
    expect((await GET()).status).toBe(200);
  });

  it("returns a generic error with no partial export content when generation fails", async () => {
    m.buildDataExport.mockRejectedValue(new Error("db exploded: secret detail"));
    const res = await GET();
    const text = await res.text();
    expect(res.status).toBe(500);
    expect(res.headers.get("Content-Disposition")).toBeNull();
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(Object.keys(JSON.parse(text))).toEqual(["error"]);
    expect(text).not.toContain("secret detail");
    expect(m.recordAuditEvent).not.toHaveBeenCalled();
  });

  it("returns an error and no file when recording the audit event fails", async () => {
    m.recordAuditEvent.mockRejectedValue(new Error("audit down"));
    const res = await GET();
    expect(res.status).toBe(500);
    expect(res.headers.get("Content-Disposition")).toBeNull();
    expect(Object.keys(await res.json())).toEqual(["error"]);
  });
});
