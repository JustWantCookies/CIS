// Shared HTTP helpers for all Edge Functions.
// Security: strict CORS (one allowed origin), small request bodies, generic
// error messages to the client, details only in the server log (no personal data).

const ALLOWED_ORIGIN = Deno.env.get("ALLOWED_ORIGIN") ?? "http://127.0.0.1:5173";

export const cors = {
  headers: {
    "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "600",
    "Vary": "Origin",
  },
};

const SECURITY_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: SECURITY_HEADERS });
}

export function fail(status: number, message: string): Response {
  return json({ error: message }, status);
}

const MAX_BODY_BYTES = 2048;

/** Reads a small JSON body. Returns null if the method, size or JSON is wrong. */
export async function readJson(req: Request): Promise<unknown | null> {
  if (req.method !== "POST") return null;
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return null;
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

type DbError = { code?: string; message?: string } | null;

/**
 * Maps a database error to a response. Our SQL functions raise SQLSTATE
 * 'PTxxx' with a safe message meant for users; everything else becomes a
 * generic 500 so internals never leak.
 */
export function dbError(error: DbError): Response {
  const code = error?.code ?? "";
  if (/^PT[1-5][0-9]{2}$/.test(code)) {
    return fail(Number(code.slice(2)), error?.message ?? "Request failed.");
  }
  console.error("db error", code);
  return fail(500, "Something went wrong. Please try again later.");
}
