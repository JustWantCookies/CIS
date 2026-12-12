// Helpers for the security test suite. Local stack only (see run-local.sh).
import { createClient } from "@supabase/supabase-js";
import { createHmac, randomBytes, randomInt } from "node:crypto";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

export const API_URL = process.env.API_URL;
export const ANON_KEY = process.env.ANON_KEY;
const SERVICE_ROLE_KEY = process.env.SERVICE_ROLE_KEY;
if (!API_URL || !ANON_KEY || !SERVICE_ROLE_KEY) throw new Error("Run via tests/run-local.sh");

// Cloudflare's documented dummy token; accepted by the always-pass TEST secret.
const CAPTCHA = "XXXX.DUMMY.TOKEN.XXXX";
const opts = { auth: { persistSession: false, autoRefreshToken: false } };

// Admin client: used ONLY for test setup (create users, set app_metadata).
// Note: the service role has no table privileges in this project (least
// privilege), so results are inspected with sql() below instead.
export const admin = createClient(API_URL, SERVICE_ROLE_KEY, opts);

const INFRA = resolve(import.meta.dirname, "../../infra");

/** Read-only inspection of the LOCAL database as the postgres superuser. */
export function sql(query) {
  const out = execFileSync(
    "supabase",
    ["db", "query", "--workdir", INFRA, "--read-only", "--agent", "yes", "--output-format", "json", query],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  );
  return JSON.parse(out).rows;
}
export const anon = () => createClient(API_URL, ANON_KEY, opts);

export const day = (offset) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

/** Creates a user and returns a client signed in as that user. */
export async function newUser(label = "user") {
  const email = `${label}-${randomBytes(4).toString("hex")}@example.test`;
  const password = `T3st-${randomBytes(9).toString("base64url")}aA1`;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const client = anon();
  const { error: e2 } = await client.auth.signInWithPassword({ email, password, options: { captchaToken: CAPTCHA } });
  if (e2) throw e2;
  return { client, id: data.user.id, email, password };
}

export async function signInAgain(u) {
  const client = anon();
  const { error } = await client.auth.signInWithPassword({
    email: u.email, password: u.password, options: { captchaToken: CAPTCHA },
  });
  if (error) throw error;
  u.client = client;
  return u;
}

export const randomPhone = () => `+43664${randomInt(1000000, 9999999)}`;

/** Latest code the mock delivery wrote for this user (read via the user's own RLS view). */
export async function latestCode(u, channel) {
  const { data } = await u.client.from("mock_inbox").select("body").eq("channel", channel)
    .order("created_at", { ascending: false }).limit(1);
  return data?.[0]?.body.match(/\b(\d{6})\b/)?.[1];
}

export async function sendCode(u, body) {
  return u.client.functions.invoke("send-code", { body });
}

/** Runs the real email + phone verification flow. */
export async function verifyUser(u, phone = randomPhone()) {
  for (const [channel, body] of [["email", { channel: "email" }], ["phone", { channel: "phone", phone }]]) {
    const { error } = await sendCode(u, body);
    if (error) throw new Error(`send-code ${channel} failed`);
    const code = await latestCode(u, channel);
    const { data, error: e2 } = await u.client.rpc("verify_code", { p_channel: channel, p_code: code });
    if (e2 || data !== "verified") throw new Error(`verify ${channel} failed: ${data ?? e2?.message}`);
  }
  u.phone = phone;
  return u;
}

export async function verifiedUser(label) {
  return verifyUser(await newUser(label));
}

/** Available car ids for a location/period (public search). */
export async function freeCars(start, end, location = "Graz") {
  const { data, error } = await anon().rpc("search_offers", { p_location: location, p_start: start, p_end: end });
  if (error) throw error;
  return data.map((o) => o.car_id);
}

/** RFC 6238 TOTP (SHA-1, 30 s, 6 digits) to complete MFA in tests. */
export function totp(base32Secret, time = Date.now()) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of base32Secret.replace(/=+$/, "").toUpperCase()) bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(time / 1000 / 30)));
  const h = createHmac("sha1", key).update(counter).digest();
  const o = h[h.length - 1] & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** Raw REST call with a given bearer token (to test tampered tokens etc.). */
export async function rest(path, { token = ANON_KEY, method = "GET", body } = {}) {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.text(), headers: res.headers };
}

export async function token(u) {
  return (await u.client.auth.getSession()).data.session.access_token;
}
