import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  configureInboundHandler,
  dialCall,
  endCall,
  findNumberIdByE164,
  playWhisper,
  purchaseNumber,
  releaseNumber,
  searchAvailable,
  TelephonyError,
} from "./signalwire";

// Unit tests for the SignalWire REST wrapper (task 5.1 / 5.3). The wrapper talks
// to the SignalWire REST API through the global `fetch` using Basic auth built
// from env vars, so these tests stub `fetch` and the three required env vars and
// assert both the success paths and the typed-error paths.
// Validates: Requirements 4.1, 4.5, 4.7, 4.8

const PROJECT_ID = "proj-test-123";
const API_TOKEN = "tok-test-456";
const SPACE_URL = "example.signalwire.com";

/** Expected Basic auth header for the stubbed credentials. */
const expectedAuthHeader = `Basic ${Buffer.from(`${PROJECT_ID}:${API_TOKEN}`).toString("base64")}`;

/**
 * Builds a minimal `Response`-like object good enough for the wrapper, which
 * only reads `ok`, `status`, `text()`, and (for 204) short-circuits the body.
 */
const jsonResponse = (status: number, body: unknown): Response =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => (body === undefined ? "" : JSON.stringify(body)),
  }) as unknown as Response;

/** Builds a non-2xx error response carrying a plain-text detail body. */
const errorResponse = (status: number, detail = ""): Response =>
  ({
    ok: false,
    status,
    text: async () => detail,
  }) as unknown as Response;

/** The current `fetch` mock, reset before each test. */
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubEnv("SIGNALWIRE_PROJECT_ID", PROJECT_ID);
  vi.stubEnv("SIGNALWIRE_API_TOKEN", API_TOKEN);
  vi.stubEnv("SIGNALWIRE_SPACE_URL", SPACE_URL);

  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("searchAvailable", () => {
  it("returns the first purchasable candidate on an ok response", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { data: [{ e164: "+15125550100" }] }));

    const result = await searchAvailable("TX");

    expect(result).toEqual({ e164: "+15125550100" });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      "https://example.signalwire.com/api/relay/rest/phone_numbers/search?region=TX&max_results=1",
    );
    expect(init.method).toBe("GET");
    expect(init.headers.Authorization).toBe(expectedAuthHeader);
  });

  it("falls back to the `number` field when `e164` is absent", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { data: [{ number: "+15125550101" }] }));

    const result = await searchAvailable("TX");

    expect(result).toEqual({ e164: "+15125550101" });
  });

  it("throws a TelephonyError when no candidates are returned", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { data: [] }));

    await expect(searchAvailable("TX")).rejects.toMatchObject({
      name: "TelephonyError",
      operation: "searchAvailable",
    });
  });

  it("throws a typed TelephonyError carrying the HTTP status on a non-ok response", async () => {
    fetchMock.mockResolvedValueOnce(errorResponse(502, "bad gateway"));

    await expect(searchAvailable("TX")).rejects.toMatchObject({
      name: "TelephonyError",
      operation: "searchAvailable",
      status: 502,
    });
  });
});

describe("purchaseNumber", () => {
  it("searches by area code then purchases the first candidate (Req 4.1)", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { data: [{ e164: "+15125550123" }] }))
      .mockResolvedValueOnce(jsonResponse(201, { id: "pn-abc", number: "+15125550123" }));

    const result = await purchaseNumber({ areaCode: "512" });

    expect(result).toEqual({ e164: "+15125550123", signalwireId: "pn-abc" });

    const [searchUrl] = fetchMock.mock.calls[0];
    expect(searchUrl).toBe(
      "https://example.signalwire.com/api/relay/rest/phone_numbers/search?max_results=1&areacode=512",
    );

    const [purchaseUrl, purchaseInit] = fetchMock.mock.calls[1];
    expect(purchaseUrl).toBe("https://example.signalwire.com/api/relay/rest/phone_numbers");
    expect(purchaseInit.method).toBe("POST");
    expect(purchaseInit.headers["Content-Type"]).toBe("application/json");
    expect(JSON.parse(purchaseInit.body)).toEqual({ number: "+15125550123" });
  });

  it("omits the areacode filter when no area code is supplied (Req 2.1, 2.5)", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { data: [{ e164: "+13125550123" }] }))
      .mockResolvedValueOnce(jsonResponse(201, { id: "pn-any", number: "+13125550123" }));

    const result = await purchaseNumber({});

    expect(result).toEqual({ e164: "+13125550123", signalwireId: "pn-any" });

    const [searchUrl] = fetchMock.mock.calls[0];
    expect(searchUrl).toBe(
      "https://example.signalwire.com/api/relay/rest/phone_numbers/search?max_results=1",
    );
    expect(new URL(searchUrl).searchParams.has("areacode")).toBe(false);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ number: "+13125550123" });
  });

  it("omits the areacode filter for an empty area code string (Req 2.5)", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { data: [{ e164: "+13125550123" }] }))
      .mockResolvedValueOnce(jsonResponse(201, { id: "pn-any", number: "+13125550123" }));

    await purchaseNumber({ areaCode: "" });

    expect(new URL(fetchMock.mock.calls[0][0]).searchParams.has("areacode")).toBe(false);
  });

  it("throws a TelephonyError without purchasing when an unrestricted search is empty (Req 2.5)", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { data: [] }));

    await expect(purchaseNumber({})).rejects.toMatchObject({
      name: "TelephonyError",
      operation: "purchaseNumber",
      message: "No purchasable numbers found",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("throws a TelephonyError when the area-code search yields no candidate", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { data: [] }));

    await expect(purchaseNumber({ areaCode: "512" })).rejects.toMatchObject({
      name: "TelephonyError",
      operation: "purchaseNumber",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("throws a TelephonyError when the purchase response is missing id or number", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { data: [{ e164: "+15125550123" }] }))
      .mockResolvedValueOnce(jsonResponse(201, { id: "pn-abc" }));

    await expect(purchaseNumber({ areaCode: "512" })).rejects.toMatchObject({
      name: "TelephonyError",
      operation: "purchaseNumber",
    });
  });

  it("throws a typed TelephonyError with status when the purchase call fails (Req 4.8)", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { data: [{ e164: "+15125550123" }] }))
      .mockResolvedValueOnce(errorResponse(422, "unprocessable"));

    await expect(purchaseNumber({ areaCode: "512" })).rejects.toMatchObject({
      name: "TelephonyError",
      operation: "purchaseNumber",
      status: 422,
    });
  });
});

describe("configureInboundHandler", () => {
  it("PUTs a relay_script handler with a name and no laml_webhooks fields (Req 15.1-15.3)", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { id: "pn-abc" }));

    await expect(
      configureInboundHandler(
        "pn-abc",
        "Mabel +14155550123",
        "https://mabel.example.com/api/telephony/inbound",
      ),
    ).resolves.toBeUndefined();

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://example.signalwire.com/api/relay/rest/phone_numbers/pn-abc");
    expect(init.method).toBe("PUT");
    const body = JSON.parse(init.body);
    expect(body).toEqual({
      name: "Mabel +14155550123",
      call_handler: "relay_script",
      call_relay_script_url: "https://mabel.example.com/api/telephony/inbound",
    });
    expect(body).not.toHaveProperty("laml_webhooks");
    expect(body).not.toHaveProperty("call_request_url");
  });

  it("rejects an empty name without calling SignalWire (Req 15.2)", async () => {
    await expect(
      configureInboundHandler("pn-abc", "  ", "https://x.example/cb"),
    ).rejects.toMatchObject({ name: "TelephonyError", operation: "configureInboundHandler" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("throws a typed TelephonyError on a non-ok response (Req 15.4)", async () => {
    fetchMock.mockResolvedValueOnce(errorResponse(404, "not found"));

    await expect(
      configureInboundHandler("pn-missing", "Mabel +14155550123", "https://x.example/cb"),
    ).rejects.toMatchObject({
      name: "TelephonyError",
      operation: "configureInboundHandler",
      status: 404,
    });
  });
});

describe("findNumberIdByE164", () => {
  it("returns the id of the exactly matching owned number", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        data: [
          { id: "pn-other", number: "+12025550111" },
          { id: "pn-match", number: "+12025550100" },
        ],
      }),
    );

    await expect(findNumberIdByE164("+12025550100")).resolves.toBe("pn-match");

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      "https://example.signalwire.com/api/relay/rest/phone_numbers?filter_number=%2B12025550100",
    );
    expect(init.method).toBe("GET");
    expect(init.headers.Authorization).toBe(expectedAuthHeader);
  });

  it("returns null when no owned number matches", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, { data: [{ id: "pn-other", number: "+12025550111" }] }),
    );

    await expect(findNumberIdByE164("+12025550100")).resolves.toBeNull();
  });

  it("throws a TelephonyError on a non-ok response", async () => {
    fetchMock.mockResolvedValueOnce(errorResponse(401, "unauthorized"));

    await expect(findNumberIdByE164("+12025550100")).rejects.toMatchObject({
      name: "TelephonyError",
      operation: "findNumberIdByE164",
      status: 401,
    });
  });
});

describe("releaseNumber", () => {
  it("DELETEs the number resource and resolves on a 204 (Req 4.7)", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(204, undefined));

    await expect(releaseNumber("pn-abc")).resolves.toBeUndefined();

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://example.signalwire.com/api/relay/rest/phone_numbers/pn-abc");
    expect(init.method).toBe("DELETE");
  });

  it("throws a typed TelephonyError on a failed release so the caller keeps the number active (Req 4.8)", async () => {
    fetchMock.mockResolvedValueOnce(errorResponse(500, "server error"));

    await expect(releaseNumber("pn-abc")).rejects.toMatchObject({
      name: "TelephonyError",
      operation: "releaseNumber",
      status: 500,
    });
  });

  it("wraps a transport-level fetch rejection in a TelephonyError without a status", async () => {
    fetchMock.mockRejectedValueOnce(new Error("network down"));

    const error = await releaseNumber("pn-abc").catch((caught) => caught);

    expect(error).toBeInstanceOf(TelephonyError);
    expect(error.operation).toBe("releaseNumber");
    expect(error.status).toBeUndefined();
    expect(error.cause).toBeInstanceOf(Error);
  });
});

describe("dialCall", () => {
  const swml = { version: "1.0.0", sections: { main: [{ answer: {} }] } } as never;

  it("POSTs a dial command with inline SWML and returns the call id", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { id: "call-1" }));

    const result = await dialCall({
      from: "+15550001111",
      to: "+15550002222",
      swml,
      statusUrl: "https://app.test/status",
      statusEvents: ["ringing", "answered", "ended"],
      timeoutSeconds: 30,
      customVariables: { k: "v" },
    });

    expect(result).toEqual({ callId: "call-1" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://example.signalwire.com/api/calling/calls");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe(expectedAuthHeader);
    expect(JSON.parse(init.body)).toEqual({
      command: "dial",
      params: {
        from: "+15550001111",
        to: "+15550002222",
        swml,
        status_url: "https://app.test/status",
        status_events: ["ringing", "answered", "ended"],
        timeout: 30,
        custom_variables: { k: "v" },
      },
    });
  });

  it("throws TelephonyError when the response has no id", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, {}));
    await expect(
      dialCall({ from: "a", to: "b", swml, statusUrl: "u", statusEvents: [] }),
    ).rejects.toMatchObject({ name: "TelephonyError", operation: "dialCall" });
  });

  it("throws TelephonyError on a provider error without leaking the token", async () => {
    fetchMock.mockResolvedValueOnce(errorResponse(500, "boom"));
    const error = await dialCall({
      from: "a",
      to: "b",
      swml,
      statusUrl: "u",
      statusEvents: [],
    }).catch((caught) => caught);
    expect(error).toBeInstanceOf(TelephonyError);
    expect(error.status).toBe(500);
    expect(error.message).not.toContain(API_TOKEN);
  });
});

describe("playWhisper", () => {
  it("sends calling.play with direction listen to the given leg", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, {}));

    await playWhisper({ callId: "leg-1", text: "Operator here.", controlId: "ctl-1" });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://example.signalwire.com/api/calling/calls");
    expect(JSON.parse(init.body)).toEqual({
      command: "calling.play",
      id: "leg-1",
      params: {
        control_id: "ctl-1",
        play: [{ type: "tts", params: { text: "Operator here." } }],
        direction: "listen",
      },
    });
  });

  it("throws TelephonyError on failure", async () => {
    fetchMock.mockResolvedValueOnce(errorResponse(404, "gone"));
    await expect(
      playWhisper({ callId: "x", text: "t", controlId: "c" }),
    ).rejects.toMatchObject({ name: "TelephonyError", operation: "playWhisper", status: 404 });
  });
});

describe("endCall", () => {
  it("sends calling.end for the call id", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, {}));

    await expect(endCall("leg-9")).resolves.toBeUndefined();

    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(init.body)).toEqual({ command: "calling.end", id: "leg-9", params: {} });
  });

  it("throws TelephonyError on transport failure", async () => {
    fetchMock.mockRejectedValueOnce(new Error("down"));
    await expect(endCall("leg-9")).rejects.toMatchObject({
      name: "TelephonyError",
      operation: "endCall",
    });
  });

  it("throws TelephonyError without a request when config is missing", async () => {
    vi.stubEnv("SIGNALWIRE_PROJECT_ID", "");
    await expect(endCall("leg-9")).rejects.toBeInstanceOf(TelephonyError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("missing configuration", () => {
  it("throws a TelephonyError before any request when an env var is absent", async () => {
    vi.stubEnv("SIGNALWIRE_API_TOKEN", "");

    await expect(searchAvailable("TX")).rejects.toMatchObject({
      name: "TelephonyError",
      operation: "searchAvailable",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
