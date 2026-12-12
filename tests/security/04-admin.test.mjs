// Admin role: role only from app_metadata, MFA (aal2) required for admin
// actions, no privilege escalation via user_metadata. (OWASP A01, API5 BFLA)
import { test } from "node:test";
import assert from "node:assert/strict";
import { admin, newUser, signInAgain, sql, totp } from "./helpers.mjs";

const newCar = (providerId) => ({
  provider_id: providerId, model: "Test Car", category: "compact", location: "Wien",
  seats: 5, transmission: "manual", fuel: "petrol", daily_price_cents: 4500,
});

async function providerId() {
  return sql("select id from public.providers order by name limit 1")[0].id;
}

test("SEC-30 normal users cannot change inventory or list all bookings", async () => {
  const u = await newUser("normal");
  const pid = await providerId();
  assert.ok((await u.client.from("cars").insert(newCar(pid))).error);
  const before = sql("select sum(daily_price_cents)::bigint as s from public.cars")[0].s;
  const upd = await u.client.from("cars").update({ daily_price_cents: 1000 }).neq("id", "00000000-0000-0000-0000-000000000000").select();
  assert.equal(upd.data?.length ?? 0, 0, "no rows updated");
  assert.equal(sql("select sum(daily_price_cents)::bigint as s from public.cars")[0].s, before);
  assert.equal((await u.client.rpc("admin_list_bookings")).error?.code, "PT403");
});

test("SEC-31 setting role=admin in user_metadata grants nothing", async () => {
  const u = await newUser("escalate");
  await u.client.auth.updateUser({ data: { role: "admin" } });
  await signInAgain(u);
  assert.equal((await u.client.rpc("admin_list_bookings")).error?.code, "PT403");
  assert.ok((await u.client.from("cars").insert(newCar(await providerId()))).error);
});

test("SEC-32 admin without MFA (aal1) is denied; with TOTP (aal2) allowed", async () => {
  const u = await newUser("admin");
  await admin.auth.admin.updateUserById(u.id, { app_metadata: { role: "admin" } });
  await signInAgain(u);

  // aal1: denied
  assert.equal((await u.client.rpc("admin_list_bookings")).error?.code, "PT403");
  assert.ok((await u.client.from("cars").insert(newCar(await providerId()))).error);

  // enroll TOTP and step up to aal2
  const { data: factor, error } = await u.client.auth.mfa.enroll({ factorType: "totp", friendlyName: "test" });
  assert.equal(error, null);
  const v = await u.client.auth.mfa.challengeAndVerify({ factorId: factor.id, code: totp(factor.totp.secret) });
  assert.equal(v.error, null);
  const { data: aal } = await u.client.auth.mfa.getAuthenticatorAssuranceLevel();
  assert.equal(aal.currentLevel, "aal2");

  assert.equal((await u.client.rpc("admin_list_bookings")).error, null);
  const ins = await u.client.from("cars").insert(newCar(await providerId())).select("id").single();
  assert.equal(ins.error, null);

  // every admin change is audited with the actor id
  const audit = sql(`select actor, action, entity from public.audit_log where entity_id = '${ins.data.id}'`);
  assert.deepEqual(audit, [{ actor: u.id, action: "insert", entity: "cars" }]);

  // admin still cannot see phone numbers of customers
  assert.equal((await u.client.from("profiles").select("phone")).data.length, 1, "only own profile");
});

async function mfaAdmin(label) {
  const u = await newUser(label);
  await admin.auth.admin.updateUserById(u.id, { app_metadata: { role: "admin" } });
  await signInAgain(u);
  const { data: factor } = await u.client.auth.mfa.enroll({ factorType: "totp", friendlyName: "test" });
  await u.client.auth.mfa.challengeAndVerify({ factorId: factor.id, code: totp(factor.totp.secret) });
  return u;
}

test("SEC-33 removing the admin role takes effect at once, even with a still-valid admin JWT", async () => {
  const u = await mfaAdmin("demoted");
  assert.equal((await u.client.rpc("admin_list_bookings")).error, null);
  await admin.auth.admin.updateUserById(u.id, { app_metadata: { role: null } });
  // same session and token as before (its JWT still says role=admin)
  assert.equal((await u.client.rpc("admin_list_bookings")).error?.code, "PT403");
  assert.ok((await u.client.from("cars").insert(newCar(await providerId()))).error);
});

test("SEC-34 with a password only (aal1), no extra authenticator can be enrolled", async () => {
  const u = await mfaAdmin("factorswap");
  await signInAgain(u); // fresh password-only session = what a password thief gets
  const { data: aal } = await u.client.auth.mfa.getAuthenticatorAssuranceLevel();
  assert.equal(aal.currentLevel, "aal1");
  const { error } = await u.client.auth.mfa.enroll({ factorType: "totp", friendlyName: "attacker" });
  assert.equal(error?.code, "insufficient_aal");
  assert.equal((await u.client.rpc("admin_list_bookings")).error?.code, "PT403");
});
