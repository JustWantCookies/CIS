// delete-account: the caller deletes their own account (GDPR Art. 17).
//
// Deleting an auth user needs the Auth admin API, i.e. the service role, which
// must never be in the browser. This function:
//   * requires a valid user JWT; the user id comes only from that JWT
//   * requires an explicit confirmation string in the body
//   * requires a RECENT sign-in (re-authentication): the newest entry in the
//     JWT's amr claim (password or TOTP, with the time it happened) must be at
//     most 10 minutes old. A stolen or left-open session alone cannot delete
//     the account; the user signs in again first.
//   * refuses admin accounts (removed manually, so an admin session cannot
//     be used to wipe the admin role by accident). The role is read fresh
//     from Auth, not from the possibly older JWT copy.
//   * deletes exactly that one user. Cascades remove profile (phone), codes
//     and mock inbox; a DB trigger cancels bookings that have not started;
//     other bookings stay anonymised (user_id set to null).

import "@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "@supabase/server";
import { z } from "zod";
import { cors, fail, json, readJson } from "../_shared/http.ts";

const Body = z.object({ confirm: z.literal("DELETE MY ACCOUNT") }).strict();

const REAUTH_MAX_AGE_S = 10 * 60;

/** Unix time of the most recent authentication step (amr), or 0. */
function lastAuthAt(claims: Record<string, unknown>): number {
  const amr = Array.isArray(claims.amr) ? claims.amr : [];
  return amr.reduce((max: number, e: unknown) => {
    const t = (e as { timestamp?: unknown })?.timestamp;
    return typeof t === "number" && t > max ? t : max;
  }, 0);
}

export default {
  fetch: withSupabase({ auth: "user", cors }, async (req, ctx) => {
    const userId = ctx.jwtClaims?.sub;
    if (!userId) return fail(401, "Please sign in first.");

    const parsed = Body.safeParse(await readJson(req));
    if (!parsed.success) return fail(400, "Please confirm the deletion.");

    const claims = ctx.jwtClaims as Record<string, unknown>;
    if (Date.now() / 1000 - lastAuthAt(claims) > REAUTH_MAX_AGE_S) {
      return fail(401, "For your security, please sign in again and then delete your account within 10 minutes.");
    }

    const { data: fresh, error: userError } = await ctx.supabaseAdmin.auth.admin.getUserById(userId);
    if (userError || !fresh?.user) {
      console.error("load user failed", userError?.status);
      return fail(500, "Could not delete the account. Please try again later.");
    }
    if (fresh.user.app_metadata?.role === "admin") return fail(403, "Admin accounts cannot be deleted here.");

    // Audit first (pseudonymous id only), then delete.
    await ctx.supabaseAdmin
      .from("audit_log")
      .insert({ actor: userId, action: "account_deleted", entity: "user", entity_id: userId });

    const { error } = await ctx.supabaseAdmin.auth.admin.deleteUser(userId);
    if (error) {
      console.error("delete user failed", error.status);
      return fail(500, "Could not delete the account. Please try again later.");
    }
    return json({ deleted: true });
  }),
};
