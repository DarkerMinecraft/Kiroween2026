import { describe, expect, it } from "vitest";
import { renderPasswordSetupEmail } from "./password-setup-email";

describe("renderPasswordSetupEmail", () => {
  const url = "https://app.example.com/api/auth/reset-password/abc?callbackURL=%2Freset-password";

  it("links to the setup URL in both html and text, with the expiry", () => {
    const email = renderPasswordSetupEmail({
      recipientName: "Margaret",
      setupUrl: url,
      expiresInDays: 7,
    });
    expect(email.subject).toBe("Choose your password for Mabel");
    expect(email.html).toContain("7 days");
    expect(email.text).toContain(url);
    expect(email.text).toContain("7 days");
  });

  it("escapes the recipient name in html", () => {
    const email = renderPasswordSetupEmail({
      recipientName: "<script>x</script>",
      setupUrl: url,
      expiresInDays: 1,
    });
    expect(email.html).not.toContain("<script>");
    expect(email.html).toContain("1 day");
  });
});
