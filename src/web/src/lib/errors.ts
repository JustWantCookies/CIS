import { FunctionsHttpError } from "@supabase/supabase-js";

const GENERIC = "Something went wrong. Please try again.";

type PgError = { code?: string; message?: string } | null | undefined;

/**
 * Database functions raise SQLSTATE PTxxx with messages written for users.
 * Anything else gets a generic text, so no internals are shown.
 */
export function dbMessage(error: PgError): string {
  if (error?.code && /^PT\d{3}$/.test(error.code) && error.message) return error.message;
  return GENERIC;
}

/** Edge Functions answer { error: "..." } with a safe message. */
export async function functionMessage(error: unknown): Promise<string> {
  if (error instanceof FunctionsHttpError) {
    try {
      const body = await error.context.json();
      if (typeof body?.error === "string") return body.error;
    } catch {
      /* fall through */
    }
  }
  return GENERIC;
}
