import { afterEach, describe, expect, it, vi } from "vitest";
import { appUrl } from "@/lib/app-url";

describe("appUrl", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("prefers APP_URL and trims trailing slashes", () => {
    vi.stubEnv("APP_URL", "https://wardrobe.example.com/");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "the-hanger.vercel.app");
    expect(appUrl()).toBe("https://wardrobe.example.com");
  });

  it("falls back to the Vercel production domain", () => {
    vi.stubEnv("APP_URL", "");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "the-hanger.vercel.app");
    expect(appUrl()).toBe("https://the-hanger.vercel.app");
  });

  it("defaults to localhost in development", () => {
    vi.stubEnv("APP_URL", "");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "");
    expect(appUrl()).toBe("http://localhost:3000");
  });
});
