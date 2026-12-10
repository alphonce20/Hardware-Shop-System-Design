import { afterEach, describe, expect, it, vi } from "vitest";

const { createClient } = vi.hoisted(() => ({
  createClient: vi.fn(() => ({ kind: "supabase" })),
}));

vi.mock("@supabase/supabase-js", () => ({ createClient }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  vi.clearAllMocks();
});

describe("Supabase configuration", () => {
  it("uses the publishable key in preference to a legacy anon key", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "publishable");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "legacy");
    const config = await import("./supabase");
    expect(config.isSupabaseConfigured).toBe(true);
    expect(createClient).not.toHaveBeenCalled();
    config.initializeSupabase();
    expect(createClient).toHaveBeenCalledWith("https://example.supabase.co", "publishable", {
      auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true },
    });
    config.initializeSupabase();
    expect(createClient).toHaveBeenCalledOnce();
  });

  it("supports legacy anon keys", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "legacy");
    const config = await import("./supabase");
    config.initializeSupabase();
    expect(createClient).toHaveBeenCalledWith("https://example.supabase.co", "legacy", expect.any(Object));
  });

  it("creates an isolated sign-up client without replacing or persisting the current session", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "publishable");
    const config = await import("./supabase");
    const current = config.initializeSupabase();
    config.createIsolatedSupabaseClient();
    expect(config.supabase).toBe(current);
    expect(createClient).toHaveBeenLastCalledWith("https://example.supabase.co", "publishable", {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    });
  });

  it("does not use demo data when configuration is missing or demo mode is requested", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
    vi.stubEnv("VITE_DEMO_MODE", "true");
    const config = await import("./supabase");
    expect(config.isSupabaseConfigured).toBe(false);
    expect(config.supabase).toBeNull();
    expect(createClient).not.toHaveBeenCalled();
    expect(() => config.initializeSupabase()).toThrow("Supabase configuration is missing.");
  });
});
