// Email/phone verification: unique phone without enumeration, code brute-force
// protection, single use, rate limiting. (OWASP A07 Identification and Authentication Failures)
import { test } from "node:test";
import assert from "node:assert/strict";
import { latestCode, newUser, randomPhone, sendCode, sql, verifiedUser } from "./helpers.mjs";

async function status(promise) {
  const { error } = await promise;
  if (!error) return { status: 200 };
  const body = await error.context?.json?.().catch(() => null);
  return { status: error.context?.status, message: body?.error };
}

test("SEC-20 phone numbers are unique, without an oracle: sending answers the same for a taken number", async () => {
  const owner = await verifiedUser("phoneowner");
  const other = await newUser("phonethief");
  // Sending gives no hint: same status and shape as for a free number.
  const r = await status(sendCode(other, { channel: "phone", phone: owner.phone }));
  assert.equal(r.status, 200);
  // Only after proving possession with the code (in production: the SMS goes
  // to the real owner) does the caller learn that the number cannot be used.
  const code = await latestCode(other, "phone");
  const { data } = await other.client.rpc("verify_code", { p_channel: "phone", p_code: code });
  assert.equal(data, "unavailable");
  assert.deepEqual(sql(`select id from public.profiles where phone = '${owner.phone}'`), [{ id: owner.id }]);
});

test("SEC-21 national formats are normalised to E.164 before the uniqueness check", async () => {
  const owner = await verifiedUser("e164");
  const national = "0" + owner.phone.slice(3); // +43664... -> 0664...
  const other = await newUser("e164b");
  const r = await status(sendCode(other, { channel: "phone", phone: national, country: "AT" }));
  assert.equal(r.status, 200);
  const code = await latestCode(other, "phone");
  const { data } = await other.client.rpc("verify_code", { p_channel: "phone", p_code: code });
  assert.equal(data, "unavailable", "same number in national format is still a duplicate");
});

test("SEC-22 code locks after 5 wrong attempts; correct code no longer works", async () => {
  const u = await newUser("brute");
  await sendCode(u, { channel: "email" });
  const code = await latestCode(u, "email");
  const wrong = code === "000000" ? "111111" : "000000";
  const answers = [];
  for (let i = 0; i < 5; i++) answers.push((await u.client.rpc("verify_code", { p_channel: "email", p_code: wrong })).data);
  assert.deepEqual(answers, ["invalid", "invalid", "invalid", "invalid", "locked"]);
  assert.equal((await u.client.rpc("verify_code", { p_channel: "email", p_code: code })).data, "locked");
});

test("SEC-23 codes are single use", async () => {
  const u = await newUser("single");
  await sendCode(u, { channel: "email" });
  const code = await latestCode(u, "email");
  assert.equal((await u.client.rpc("verify_code", { p_channel: "email", p_code: code })).data, "verified");
  assert.equal((await u.client.rpc("verify_code", { p_channel: "email", p_code: code })).data, "expired");
});

test("SEC-24 sending codes is rate limited (5 per hour and channel)", async () => {
  const u = await newUser("ratelimit");
  const statuses = [];
  for (let i = 0; i < 6; i++) statuses.push((await status(sendCode(u, { channel: "phone", phone: randomPhone() }))).status);
  assert.deepEqual(statuses, [200, 200, 200, 200, 200, 429]);
});

test("SEC-25 invalid input to send-code is rejected", async () => {
  const u = await newUser("badinput");
  for (const body of [
    { channel: "sms" },
    { channel: "phone", phone: "12" },
    { channel: "phone", phone: "+43 664 1234567", country: "XX" },
    { channel: "phone", phone: "'; drop table profiles; --" },
    { channel: "email", extra: "field" },
  ]) {
    assert.equal((await status(sendCode(u, body))).status, 400, JSON.stringify(body));
  }
});
