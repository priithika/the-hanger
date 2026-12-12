import { describe, expect, it } from "vitest";
import { isSameOriginRequest } from "@/lib/same-origin";

const req = (h: Record<string, string>) => isSameOriginRequest(new Headers(h));

describe("isSameOriginRequest", () => {
  it("trusts the browser's Sec-Fetch-Site when sent", () => {
    expect(req({ "sec-fetch-site": "same-origin" })).toBe(true);
    expect(req({ "sec-fetch-site": "cross-site", origin: "https://app.test", host: "app.test" })).toBe(false);
    expect(req({ "sec-fetch-site": "same-site", origin: "https://other.app.test", host: "app.test" })).toBe(false);
    expect(req({ "sec-fetch-site": "none" })).toBe(false);
  });

  it("falls back to Origin against Host for older browsers", () => {
    expect(req({ origin: "https://app.test", host: "app.test" })).toBe(true);
    expect(req({ origin: "https://evil.test", host: "app.test" })).toBe(false);
    expect(req({ host: "app.test" })).toBe(false);
    expect(req({ origin: "null", host: "app.test" })).toBe(false);
  });

  it("accepts either Host or X-Forwarded-Host behind a proxy", () => {
    // Vercel: the alias in one header, the deployment URL in the other.
    expect(req({ origin: "https://the-hanger.test", host: "dpl-123.test", "x-forwarded-host": "the-hanger.test" })).toBe(true);
    expect(req({ origin: "https://the-hanger.test", host: "the-hanger.test", "x-forwarded-host": "dpl-123.test" })).toBe(true);
    expect(req({ origin: "https://the-hanger.test", host: "x.test", "x-forwarded-host": "the-hanger.test, proxy.test" })).toBe(true);
    expect(req({ origin: "https://evil.test", host: "dpl-123.test", "x-forwarded-host": "the-hanger.test" })).toBe(false);
  });

  it("compares ports and ignores case", () => {
    expect(req({ origin: "http://localhost:3000", host: "localhost:3000" })).toBe(true);
    expect(req({ origin: "http://localhost:3001", host: "localhost:3000" })).toBe(false);
    expect(req({ origin: "https://The-Hanger.test", host: "the-hanger.TEST" })).toBe(true);
  });
});
