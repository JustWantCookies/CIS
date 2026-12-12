import { createClient } from "@supabase/supabase-js";

// Only the publishable (anon) key is ever shipped to the browser. Everything
// it can reach is limited by RLS and explicit grants in the database.
export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
  { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } },
);
