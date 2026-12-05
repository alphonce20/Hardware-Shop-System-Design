import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY;
const hasCredentials = Boolean(supabaseUrl && supabaseKey);

export const isSupabaseConfigured = hasCredentials;

export let supabase: SupabaseClient<Database> | null = null;

export function initializeSupabase(): SupabaseClient<Database> {
  if (!hasCredentials) throw new Error("Supabase configuration is missing.");
  if (!supabase) {
    supabase = createClient<Database>(supabaseUrl, supabaseKey, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
      },
    });
  }
  return supabase;
}

export function createIsolatedSupabaseClient(): SupabaseClient<Database> {
  if (!hasCredentials) throw new Error("Supabase configuration is missing.");
  return createClient<Database>(supabaseUrl, supabaseKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}
