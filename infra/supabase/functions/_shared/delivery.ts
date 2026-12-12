// MOCK delivery of verification codes.
//
// In production this module would call an SMS provider (e.g. Twilio) and an
// email provider with API keys from Edge Function secrets. That is why sending
// lives in an Edge Function at all: provider secrets never reach the browser
// or the database. For the PoC the "message" is written to public.mock_inbox,
// which only the recipient account can read (RLS).

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

export type Channel = "email" | "phone";

export async function deliverCode(
  admin: SupabaseClient,
  userId: string,
  channel: Channel,
  recipient: string,
  code: string,
): Promise<boolean> {
  const body = `DefinitelyMietwagenAndNotAUebungsproject.com: your ${
    channel === "phone" ? "phone" : "email"
  } verification code is ${code}. It is valid for 10 minutes. Never share it.`;

  const { error } = await admin
    .from("mock_inbox")
    .insert({ user_id: userId, channel, recipient, body });
  if (error) {
    console.error("mock delivery failed", error.code);
    return false;
  }
  return true;
}

/** "+43664…1234" / "a…@example.org": enough to recognise, not enough to leak. */
export function mask(channel: Channel, value: string): string {
  if (channel === "phone") return value.slice(0, 4) + "…" + value.slice(-3);
  const [local, domain] = value.split("@");
  return (local?.[0] ?? "") + "…@" + (domain ?? "");
}
