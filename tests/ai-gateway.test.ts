import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { friendlyAiError } from "@/server/ai-gateway";

describe("friendlyAiError", () => {
  beforeAll(() => vi.spyOn(console, "error").mockImplementation(() => {}));
  afterAll(() => vi.restoreAllMocks());

  it("explains AI Gateway's card check instead of a generic 403", () => {
    const detail =
      "403 To use free AI Gateway credit, add a credit card in the Vercel dashboard. (path: /v1/messages, type: customer_verification_required)";
    expect(friendlyAiError("claude", 403, detail)).toMatch(/add a card in Vercel under AI Gateway/);
    expect(friendlyAiError("image", 403, new Error(detail))).toMatch(/add a card/);
  });

  it("maps the other statuses", () => {
    expect(friendlyAiError("claude", 402, "")).toMatch(/Out of AI credits/);
    expect(friendlyAiError("claude", 400, "Insufficient funds")).toMatch(/Out of AI credits/);
    expect(friendlyAiError("claude", 401, "bad token")).toBe("AI isn't switched on for this app yet.");
    expect(friendlyAiError("claude", 429, "")).toMatch(/busy/);
    expect(friendlyAiError("claude", 500, "")).toMatch(/unavailable/);
  });
});
