import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";

import { configureInboundHandler } from "@/lib/signalwire";
import { swaigWebhookUrl } from "@/lib/telephony-urls";
import {
  buildAlertCallSwml,
  buildConnectTransferSwml,
  buildFamilyDialSwml,
  buildSeniorDialSwml,
  buildSidecarInstruction,
  buildUnknownCallerScreeningSwml,
} from "@/lib/swml";

// Feature: live-call-protection, Property 10: Built SWML and callback URLs never
// use removed/invented fields and always carry required identifiers. For any
// builder inputs, no document contains `conversation_timeout`; the Screener's
// `ai.params` uses only real timeout fields; the phone-number update sent to
// SignalWire always uses `relay_script` with a non-empty `name` and never
// `laml_webhooks`/`call_request_url`; and the Screener's `post_prompt_url`
// carries the Senior id.
//
// Validates: Requirements 4.1, 4.2, 15.1, 15.2, 15.3, 16.1, 16.2, 17.1, 20.8, 20.9

const ALLOWED_AI_PARAMS = new Set(["static_greeting", "inactivity_timeout", "attention_timeout"]);
const FORBIDDEN_KEYS = ["conversation_timeout", "laml_webhooks", "call_request_url", "sidecar_skip", "live_transcribe"];

/** Collects every `join_conference` object anywhere in a JSON value. */
const collectJoins = (value: unknown, into: Record<string, unknown>[] = []) => {
  if (Array.isArray(value)) value.forEach((item) => collectJoins(item, into));
  else if (value && typeof value === "object")
    for (const [key, child] of Object.entries(value)) {
      if (key === "join_conference") into.push(child as Record<string, unknown>);
      collectJoins(child, into);
    }
  return into;
};

const text = fc.string({ minLength: 0, maxLength: 40 });
const idArb = fc.stringMatching(/^[a-z0-9]{4,24}$/);

/** Collects every object key anywhere in a JSON value. */
const collectKeys = (value: unknown, into = new Set<string>()): Set<string> => {
  if (Array.isArray(value)) value.forEach((item) => collectKeys(item, into));
  else if (value && typeof value === "object")
    for (const [key, child] of Object.entries(value)) {
      into.add(key);
      collectKeys(child, into);
    }
  return into;
};

const expectNoForbiddenKeys = (doc: unknown) => {
  const keys = collectKeys(JSON.parse(JSON.stringify(doc)));
  for (const forbidden of FORBIDDEN_KEYS) expect(keys.has(forbidden)).toBe(false);
};

describe("Property 10: SWML builders", () => {
  beforeEach(() => {
    vi.stubEnv("APP_BASE_URL", "https://mabel.example.com");
    vi.stubEnv("TELEPHONY_WEBHOOK_SECRET", "prop-secret");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("never emit removed/invented fields for any input", () => {
    fc.assert(
      fc.property(
        text,
        text,
        text,
        idArb,
        fc.array(text, { maxLength: 5 }),
        (a, b, c, conf, hints) => {
          const url = `https://mabel.example.com/x?token=${encodeURIComponent(a)}`;
          const sidecar = buildSidecarInstruction({
            hints,
            webHookUrl: url,
            summaryPromptText: b,
            callbackUrl: url,
          });
          const transfer = buildConnectTransferSwml({ conferenceName: conf, sidecar, holdUrl: url });
          const senior = buildSeniorDialSwml(conf);
          const family = buildFamilyDialSwml(conf, c);
          expectNoForbiddenKeys(sidecar);
          expectNoForbiddenKeys(transfer);
          expectNoForbiddenKeys(senior);
          expectNoForbiddenKeys(family);

          // Every join_conference carries the token-protected status callback and "join leave end".
          const joins = [transfer, senior, family].flatMap((doc) => collectJoins(doc));
          expect(joins).toHaveLength(3);
          for (const join of joins) {
            expect(new URL(join.status_callback as string).pathname).toBe(
              "/api/telephony/conference-status",
            );
            expect(new URL(join.status_callback as string).searchParams.get("token")).toBe(
              "prop-secret",
            );
            expect(join.status_callback_event).toBe("join leave end");
          }

          // The sidecar pins the model and always carries the callback url.
          const sidecarBody = sidecar.ai_sidecar as Record<string, unknown>;
          expect(sidecarBody.model).toBe("gpt-4.1-mini");
          expect(sidecarBody.url).toBe(url);
          expectNoForbiddenKeys(
            buildAlertCallSwml({ seniorName: a, redFlagSentence: b, alertJoinUrl: url }),
          );
        },
      ),
    );
  });

  it("Screener ai.params uses only real timeouts (ms) and post_prompt_url carries the Senior id", () => {
    fc.assert(
      fc.property(idArb, idArb, idArb, (seniorId, token, callId) => {
        const url = new URL("https://mabel.example.com/api/telephony/report");
        url.searchParams.set("token", token);
        url.searchParams.set("call", callId);
        url.searchParams.set("senior", seniorId);

        const doc = buildUnknownCallerScreeningSwml({
          postPromptUrl: url.toString(),
          connectCallUrl: swaigWebhookUrl(seniorId),
        });
        expectNoForbiddenKeys(doc);

        const ai = doc.sections.main.find((i) => "ai" in i)?.ai as {
          params: Record<string, unknown>;
          post_prompt_url: string;
          SWAIG: { functions: { function: string; web_hook_url?: string }[] };
        };
        expect(Object.keys(ai.params).every((k) => ALLOWED_AI_PARAMS.has(k))).toBe(true);
        expect(ai.params.inactivity_timeout as number).toBeGreaterThanOrEqual(1000);
        expect(ai.params.attention_timeout as number).toBeGreaterThanOrEqual(1000);
        const connect = ai.SWAIG.functions.find((f) => f.function === "connect_call");
        const connectUrl = new URL(connect?.web_hook_url as string);
        expect(connectUrl.searchParams.get("senior")).toBe(seniorId);
        expect(connectUrl.searchParams.get("token")).toBe("prop-secret");
        expect(ai.SWAIG.functions.find((f) => f.function === "end_call")?.web_hook_url).toBeUndefined();
        expect(new URL(ai.post_prompt_url).searchParams.get("senior")).toBe(seniorId);
      }),
    );
  });

  it("Alert_Call keeps the prompt/switch field names and transfers to the given URL on 1", () => {
    fc.assert(
      fc.property(text, text, idArb, (name, flag, session) => {
        const alertJoinUrl = `https://mabel.example.com/alert-join?session=${session}&token=t`;
        const [prompt, sw] = buildAlertCallSwml({
          seniorName: name,
          redFlagSentence: flag,
          alertJoinUrl,
        }).sections.main as unknown as [
          { prompt: Record<string, unknown> },
          { switch: { variable: string; case: Record<string, unknown>; default: unknown } },
        ];
        expect(prompt.prompt.digit_timeout).toBe(10);
        expect(prompt.prompt.max_digits).toBe(1);
        expect(sw.switch.variable).toBe("prompt_value");
        expect(sw.switch.case["1"]).toEqual([{ transfer: { dest: alertJoinUrl } }]);
      }),
    );
  });
});

describe("Property 10: configureInboundHandler request body", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.stubEnv("SIGNALWIRE_PROJECT_ID", "proj");
    vi.stubEnv("SIGNALWIRE_API_TOKEN", "tok");
    vi.stubEnv("SIGNALWIRE_SPACE_URL", "example.signalwire.com");
    fetchMock = vi.fn(async () => ({ ok: true, status: 200, text: async () => "{}" }) as Response);
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("always sends relay_script with a non-empty name and no laml fields", async () => {
    await fc.assert(
      fc.asyncProperty(
        idArb,
        fc.string({ minLength: 1, maxLength: 40 }).filter((s) => s.trim() !== ""),
        idArb,
        async (numberId, name, path) => {
          fetchMock.mockClear();
          const swmlUrl = `https://mabel.example.com/${path}`;
          await configureInboundHandler(numberId, name, swmlUrl);

          const body = JSON.parse(fetchMock.mock.calls[0][1].body);
          expect(body).toEqual({ name, call_handler: "relay_script", call_relay_script_url: swmlUrl });
          expect(body.name.trim()).not.toBe("");
          expect(body).not.toHaveProperty("laml_webhooks");
          expect(body).not.toHaveProperty("call_request_url");
        },
      ),
    );
  });

  it("rejects any blank name without calling SignalWire", async () => {
    await fc.assert(
      fc.asyncProperty(fc.stringMatching(/^[ \t\n]{0,6}$/), async (name) => {
        fetchMock.mockClear();
        await expect(configureInboundHandler("pn", name, "https://x.example/cb")).rejects.toMatchObject({
          name: "TelephonyError",
        });
        expect(fetchMock).not.toHaveBeenCalled();
      }),
    );
  });
});
