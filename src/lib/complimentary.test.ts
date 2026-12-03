import { describe, expect, it } from "vitest";

import { isBilledByStripe, isComplimentarySubscription } from "./complimentary";

describe("complimentary subscriptions", () => {
  it("recognises admin free seats", () => {
    expect(isComplimentarySubscription("comp_cmi4x9a0000abcd")).toBe(true);
    expect(isBilledByStripe("comp_cmi4x9a0000abcd")).toBe(false);
  });

  it("treats demo trials as not billed by Stripe, but not as free seats", () => {
    expect(isComplimentarySubscription("demo-trial-senior1")).toBe(false);
    expect(isBilledByStripe("demo-trial-senior1")).toBe(false);
  });

  it("treats real Stripe ids as billed", () => {
    expect(isComplimentarySubscription("sub_1PzAbc")).toBe(false);
    expect(isBilledByStripe("sub_1PzAbc")).toBe(true);
  });

  it("only matches the prefix at the start", () => {
    expect(isBilledByStripe("sub_comp_x")).toBe(true);
  });
});
