import { describe, expect, it, vi } from "vitest";
import {
  AI_SUMMARY_PROMPT_TEXT,
  buildListenerPrompt,
  LISTENER_CUSTOMER_ROLE,
  LISTENER_LABEL_LINES,
  LISTENER_PROMPT_TEXT,
} from "./listener-prompt";

// Feature: live-call-protection, Listener prompt text.
// **Validates: Requirements 7.1, 7.3, 7.7**

const PROMPTS = {
  LISTENER_PROMPT_TEXT,
  AI_SUMMARY_PROMPT_TEXT,
} as const;

const GENDERED_PRONOUNS =
  /\b(he|she|him|her|hers|his|himself|herself|he's|she's)\b/i;
const EXAMPLE_MARKERS =
  /\b(e\.g\.|i\.e\.|for example|for instance|such as|example:)/i;
const QUESTION_OPENERS =
  /^\s*[-*]?\s*(did|does|do|was|were|is|are|why|how|who|what|when|where|isn't|wasn't|didn't)\b/i;

describe.each(Object.entries(PROMPTS))("%s", (_name, text) => {
  it("is a non-empty string", () => {
    expect(typeof text).toBe("string");
    expect(text.trim().length).toBeGreaterThan(0);
  });

  it("uses no gendered pronouns", () => {
    expect(text).not.toMatch(GENDERED_PRONOUNS);
  });

  it("contains no example dialogue or example sentences", () => {
    expect(text).not.toMatch(EXAMPLE_MARKERS);
    expect(text).not.toMatch(/["“”]/);
  });

  it("refers to the other party as the caller", () => {
    expect(text).toMatch(/\bthe caller\b/);
  });

  it("treats speaker labels as correct", () => {
    expect(text).toMatch(/speaker labels/i);
    expect(text).toMatch(/correct/i);
  });
});

describe("LISTENER_PROMPT_TEXT", () => {
  it("names each declared tool and never mentions the undeclared sidecar_skip", () => {
    for (const tool of ["warn_senior", "reply_to_senior", "add_family"])
      expect(LISTENER_PROMPT_TEXT).toContain(tool);
    expect(LISTENER_PROMPT_TEXT).not.toContain("sidecar_skip");
  });

  it("maps the sidecar transcript labels", () => {
    expect(LISTENER_PROMPT_TEXT).toContain("[customer] is the caller. [agent] is the senior, not you.");
    expect(LISTENER_PROMPT_TEXT).toContain(LISTENER_LABEL_LINES[LISTENER_CUSTOMER_ROLE]);
  });

  it("always calls add_family when the senior asks the Operator to reach a family member", () => {
    expect(LISTENER_PROMPT_TEXT).toMatch(
      /Any time the senior asks the Operator to get, call, bring in or reach a family member by name, call add_family\./,
    );
    expect(LISTENER_PROMPT_TEXT).toMatch(/even if the caller has used that name and even when there is no scam sign/);
    expect(LISTENER_PROMPT_TEXT).toMatch(/Doing nothing is never the answer to a request addressed to the Operator/);
  });

  it("instructs a repeat warning when the senior goes along", () => {
    expect(LISTENER_PROMPT_TEXT).toMatch(/warn_senior again/);
  });

  it("forbids vouching for the caller in replies", () => {
    expect(LISTENER_PROMPT_TEXT).toMatch(/never tell the senior the caller is trustworthy/i);
    expect(LISTENER_PROMPT_TEXT).toMatch(/safe to do what the caller asks/i);
  });

  it("fills scheme, why, advice and senior_going_along from the transcript, with advice from the enum", () => {
    for (const field of ["scheme", "why", "advice", "senior_going_along", "risk_score"])
      expect(LISTENER_PROMPT_TEXT).toContain(field);
    for (const value of ["hang_up_call_known_number", "dont_share", "dont_pay", "call_back_later"])
      expect(LISTENER_PROMPT_TEXT).toContain(value);
    expect(LISTENER_PROMPT_TEXT).toMatch(/never write the advice text/i);
    expect(LISTENER_PROMPT_TEXT).not.toMatch(/\bwarning\b.*\bsentence\b/i);
  });

  it("tells reply_to_senior to answer the actual question briefly, say why, then give a safe next step", () => {
    expect(LISTENER_PROMPT_TEXT).toMatch(/question the senior actually asked in one or two short sentences/i);
    expect(LISTENER_PROMPT_TEXT).toMatch(/say why/i);
    expect(LISTENER_PROMPT_TEXT).toMatch(/safe next step/i);
  });

  it("contains none of the illustrative example sentences", () => {
    const illustrative = [
      "go ahead and pay",
      "give them your card",
      "sound legitimate",
      "you can trust them",
      "gift card",
      "bank information",
      "call them back",
      "Hang up and call",
      "Don't give any numbers",
      "Don't pay or buy",
      "Say you'll call back",
    ];
    for (const sentence of illustrative)
      expect(LISTENER_PROMPT_TEXT.toLowerCase()).not.toContain(sentence.toLowerCase());
  });

  it("tells the Listener to ignore echoes of the Operator's own whispers", () => {
    expect(LISTENER_PROMPT_TEXT).toContain(
      "Lines that repeat the Operator's own whispers (anything starting with 'Operator here', or the advice sentences) are echoes. Ignore them and never warn about them.",
    );
  });

  it("limits statements to transcript content", () => {
    expect(LISTENER_PROMPT_TEXT).toMatch(/only content that appears in the transcript/);
  });
});

describe("AI_SUMMARY_PROMPT_TEXT", () => {
  it("asks no leading questions", () => {
    expect(AI_SUMMARY_PROMPT_TEXT).not.toContain("?");
    for (const line of AI_SUMMARY_PROMPT_TEXT.split("\n"))
      expect(line).not.toMatch(QUESTION_OPENERS);
  });

  it("limits the summary to facts in the transcript", () => {
    expect(AI_SUMMARY_PROMPT_TEXT).toMatch(/only facts that appear in the transcript/i);
  });
});

describe("customer_role and prompt labels", () => {
  it("uses remote-caller and derives the labels from the role", () => {
    expect(LISTENER_CUSTOMER_ROLE).toBe("remote-caller");
    expect(buildListenerPrompt("remote-caller")).toContain("[customer] is the caller. [agent] is the senior, not you.");
    expect(buildListenerPrompt("local-caller")).toContain("[customer] is the senior. [agent] is the caller, not you.");
    expect(buildListenerPrompt("local-caller")).not.toContain("[customer] is the caller.");
  });

  it("changing the constant changes both the sidecar config and the prompt", async () => {
    vi.resetModules();
    vi.doMock("./listener-prompt", async (orig) => {
      const real = await orig<typeof import("./listener-prompt")>();
      return {
        ...real,
        LISTENER_CUSTOMER_ROLE: "local-caller",
        LISTENER_PROMPT_TEXT: real.buildListenerPrompt("local-caller"),
      };
    });
    const swml = await import("./swml");
    const instr = swml.buildSidecarInstruction({
      callbackUrl: "https://fake.example/cb",
      webHookUrl: "https://fake.example/hook",
      summaryPromptText: "summary",
      hints: ["Operator"],
    }) as { ai_sidecar: { customer_role: string; prompt: string } };
    vi.doUnmock("./listener-prompt");
    expect(instr.ai_sidecar.customer_role).toBe("local-caller");
    expect(instr.ai_sidecar.prompt).toContain("[customer] is the senior.");
  });
});
