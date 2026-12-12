// send-code: issues a one-time verification code for the caller's email or
// phone number and "delivers" it through the mock inbox.
//
// Why an Edge Function (and not a plain RPC): the plain code must never reach
// the caller directly, or verification would prove nothing. Only this server
// side code sees it, and in production it would call an SMS/email provider
// with secrets the browser must not have.
//
// Security:
//   * auth "user": a valid user JWT is required (platform verify_jwt as well)
//   * the user id comes from the verified JWT, never from the request body
//   * input validated with zod; phone normalised to E.164 with libphonenumber
//   * the service role is used only to call issue_verification_code (granted
//     to service_role only) and to insert into mock_inbox
//   * rate limit, uniqueness and hashing are enforced in the database

import "@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "@supabase/server";
import { z } from "zod";
import { parsePhoneNumberFromString } from "libphonenumber-js";
import { cors, dbError, fail, json, readJson } from "../_shared/http.ts";
import { deliverCode, mask } from "../_shared/delivery.ts";

const Body = z.discriminatedUnion("channel", [
  z.object({ channel: z.literal("email") }).strict(),
  z.object({
    channel: z.literal("phone"),
    phone: z.string().trim().min(4).max(32),
    // Default region for numbers typed without +country prefix.
    country: z.enum(["AT", "DE", "CH", "IT", "HU", "CZ", "SK", "SI"]).default("AT"),
  }).strict(),
]);

export default {
  fetch: withSupabase({ auth: "user", cors }, async (req, ctx) => {
    const userId = ctx.jwtClaims?.sub;
    if (!userId) return fail(401, "Please sign in first.");

    const parsed = Body.safeParse(await readJson(req));
    if (!parsed.success) return fail(400, "Invalid request.");
    const input = parsed.data;

    let phone: string | null = null;
    if (input.channel === "phone") {
      const number = parsePhoneNumberFromString(input.phone, input.country);
      if (!number || !number.isValid()) return fail(400, "Please enter a valid phone number.");
      phone = number.format("E.164");
    }

    const { data, error } = await ctx.supabaseAdmin
      .rpc("issue_verification_code", { p_user: userId, p_channel: input.channel, p_phone: phone })
      .single<{ code: string; recipient: string }>();
    if (error || !data) return dbError(error);

    const delivered = await deliverCode(ctx.supabaseAdmin, userId, input.channel, data.recipient, data.code);
    if (!delivered) return fail(500, "Could not send the code. Please try again later.");

    return json({ sent: true, channel: input.channel, recipient: mask(input.channel, data.recipient) });
  }),
};
