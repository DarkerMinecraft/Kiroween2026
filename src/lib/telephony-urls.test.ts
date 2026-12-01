import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  conferenceStatusUrl,
  dialStatusUrl,
  sidecarCallbackUrl,
  swaigWebhookUrl,
} from "./telephony-urls";

describe("telephony URL builders", () => {
  beforeEach(() => {
    vi.stubEnv("APP_BASE_URL", "https://mabel.example.com/");
    vi.stubEnv("TELEPHONY_WEBHOOK_SECRET", "a b&c");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    [conferenceStatusUrl, "/api/telephony/conference-status"],
    [sidecarCallbackUrl, "/api/telephony/sidecar"],
    [swaigWebhookUrl, "/api/telephony/swaig"],
    [dialStatusUrl, "/api/telephony/dial-status"],
  ])("points at its route and carries the encoded Webhook_Token", (build, path) => {
    const url = new URL(build());
    expect(url.origin).toBe("https://mabel.example.com");
    expect(url.pathname).toBe(path);
    expect(url.searchParams.get("token")).toBe("a b&c");
  });
});
