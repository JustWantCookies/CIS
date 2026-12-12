// Access control: RLS isolation between users, column-level protection,
// no direct writes to protected tables. (OWASP A01 Broken Access Control, API1 BOLA)
import { test } from "node:test";
import assert from "node:assert/strict";
import { anon, day, freeCars, newUser, rest, sql, token, verifiedUser } from "./helpers.mjs";

test("SEC-01 user A cannot read user B's profile, bookings or inbox", async () => {
  const a = await newUser("a");
  const b = await verifiedUser("b");
  const [car] = await freeCars(day(40), day(42));
  const { error } = await b.client.rpc("book_car", { p_car_id: car, p_start: day(40), p_end: day(42) });
  assert.equal(error, null);

  const profiles = await a.client.from("profiles").select("*");
  assert.deepEqual(profiles.data.map((p) => p.id), [a.id], "only own profile visible");
  assert.equal((await a.client.from("profiles").select("*").eq("id", b.id)).data.length, 0);
  assert.equal((await a.client.from("bookings").select("*")).data.length, 0);
  assert.equal((await a.client.from("mock_inbox").select("*")).data.length, 0);
  // b sees own data
  assert.equal((await b.client.from("bookings").select("*")).data.length, 1);
});

test("SEC-02 anonymous callers see no personal data", async () => {
  const c = anon();
  for (const table of ["profiles", "bookings", "mock_inbox", "audit_log"]) {
    const { data, error } = await c.from(table).select("*");
    assert.ok(error || data.length === 0, `${table} must not be readable anonymously`);
  }
});

test("SEC-03 users cannot set phone or verification flags themselves", async () => {
  const u = await newUser("flags");
  for (const patch of [{ phone_verified: true }, { email_verified: true }, { phone: "+436641234567" }]) {
    const { error } = await u.client.from("profiles").update(patch).eq("id", u.id);
    assert.ok(error, `update ${Object.keys(patch)[0]} must be rejected`);
    assert.match(error.code, /42501/); // insufficient_privilege (column grant)
  }
  const { data } = await u.client.from("profiles").select("phone_verified, email_verified, phone").single();
  assert.deepEqual(data, { phone_verified: false, email_verified: false, phone: null });
  // display_name is allowed
  const ok = await u.client.from("profiles").update({ display_name: "New Name" }).eq("id", u.id);
  assert.equal(ok.error, null);
});

test("SEC-04 bookings cannot be written directly (only via book_car/cancel_booking)", async () => {
  const u = await verifiedUser("direct");
  const [car] = await freeCars(day(50), day(52));
  const ins = await u.client.from("bookings").insert({
    user_id: u.id, car_id: car, period: `[${day(50)},${day(52)})`, total_price_cents: 1,
  });
  assert.ok(ins.error, "direct insert rejected");

  const { data: booking } = await u.client.rpc("book_car", { p_car_id: car, p_start: day(50), p_end: day(52) });
  const upd = await u.client.from("bookings").update({ total_price_cents: 1 }).eq("id", booking.id);
  assert.ok(upd.error, "direct update rejected");
  const del = await u.client.from("bookings").delete().eq("id", booking.id);
  assert.ok(del.error, "direct delete rejected");
});

test("SEC-05 user cannot cancel someone else's booking (same answer as not found)", async () => {
  const owner = await verifiedUser("owner");
  const attacker = await newUser("attacker");
  const [car] = await freeCars(day(60), day(61));
  const { data: booking } = await owner.client.rpc("book_car", { p_car_id: car, p_start: day(60), p_end: day(61) });
  const { error } = await attacker.client.rpc("cancel_booking", { p_booking_id: booking.id });
  assert.equal(error.code, "PT404");
  const { data: still } = await owner.client.from("bookings").select("status").eq("id", booking.id).single();
  assert.equal(still.status, "confirmed");
});

test("SEC-06 tampered or missing JWT is rejected", async () => {
  const u = await newUser("jwt");
  const t = await token(u);
  const [h, p, s] = t.split(".");
  const claims = JSON.parse(Buffer.from(p, "base64url").toString());
  claims.sub = "00000000-0000-0000-0000-000000000000";
  claims.app_metadata = { role: "admin" };
  const forged = [h, Buffer.from(JSON.stringify(claims)).toString("base64url"), s].join(".");
  const r = await rest("/rest/v1/profiles?select=*", { token: forged });
  assert.equal(r.status, 401);

  const fn = await rest("/functions/v1/send-code", { method: "POST", body: { channel: "email" } });
  assert.equal(fn.status, 401, "Edge Function requires a user JWT");
});

test("SEC-07 internal tables and service-role functions are not reachable", async () => {
  const u = await newUser("internal");
  const t = await token(u);
  for (const path of ["/rest/v1/verification_codes", "/rest/v1/rate_limits"]) {
    const r = await rest(path, { token: t });
    assert.ok([404, 401, 403].includes(r.status), `${path} -> ${r.status}`);
  }
  const { error } = await u.client.rpc("issue_verification_code", { p_user: u.id, p_channel: "email" });
  assert.ok(error, "issue_verification_code is service-role only");
});

test("SEC-08 anonymous callers can execute no database function except the public search", async () => {
  // Postgres grants EXECUTE to PUBLIC by default; the migrations remove that.
  const rows = sql(`select p.proname from pg_proc p
                     where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
                       and has_function_privilege('anon', p.oid, 'execute') order by 1`);
  assert.deepEqual(rows.map((r) => r.proname), ["search_offers"]);
  const viaPublic = sql(`select p.proname from pg_proc p
                          where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
                            and exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                                         where a.grantee = 0 and a.privilege_type = 'EXECUTE')`);
  assert.deepEqual(viaPublic, [], "no function is executable through PUBLIC");
  for (const fn of ["book_car", "cancel_booking", "my_bookings", "verify_code", "admin_list_bookings"]) {
    const { error } = await anon().rpc(fn, {});
    assert.ok(error, `anon must not call ${fn}`);
  }
});
