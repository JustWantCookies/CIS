// API hardening: input validation, injection, XSS-safe storage, CORS, error
// hygiene, account deletion. (OWASP A03 Injection, A05 Misconfiguration)
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { admin, anon, API_URL, ANON_KEY, day, freeCars, newUser, rest, sql, verifiedUser } from "./helpers.mjs";

test("SEC-40 search validates input; injection strings are rejected, not executed", async () => {
  const c = anon();
  for (const loc of ["Wien' OR '1'='1", "Wien; drop table cars;--", "<script>alert(1)</script>", null]) {
    const { error } = await c.rpc("search_offers", { p_location: loc, p_start: day(5), p_end: day(7) });
    assert.equal(error?.code, "PT400", String(loc));
  }
  assert.ok(sql("select count(*)::int as n from public.cars")[0].n > 100, "cars table intact");
});

test("SEC-41 HTML/script in display names is rejected by the database", async () => {
  const u = await newUser("xss");
  const { error } = await u.client.from("profiles").update({ display_name: "<img src=x onerror=alert(1)>" }).eq("id", u.id);
  assert.equal(error?.code, "23514"); // check_violation
});

test("SEC-42 errors do not leak SQL details", async () => {
  const u = await verifiedUser("errors");
  const { error } = await u.client.rpc("book_car", { p_car_id: "00000000-0000-0000-0000-000000000000", p_start: day(9), p_end: day(10) });
  assert.equal(error.code, "PT404");
  assert.doesNotMatch(error.message, /select|relation|constraint|public\./i);
});

test("SEC-43 CORS never allows credentialed cross-origin requests", async () => {
  // Auth uses bearer tokens (no cookies), so a foreign origin cannot ride a
  // user's session. The function must never reflect an arbitrary origin
  // together with Allow-Credentials. (Gateway-level '*' is a documented residual.)
  const res = await fetch(`${API_URL}/functions/v1/send-code`, {
    method: "OPTIONS",
    headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "POST", apikey: ANON_KEY },
  });
  assert.notEqual(res.headers.get("access-control-allow-origin"), "https://evil.example");
  assert.notEqual(res.headers.get("access-control-allow-credentials"), "true");
});

test("SEC-44 GraphQL endpoint is not exposed", async () => {
  const r = await rest("/graphql/v1", { method: "POST", body: { query: "{ __schema { types { name } } }" } });
  assert.ok(r.status >= 400 || !r.body.includes("profiles"), `graphql -> ${r.status}`);
});

test("SEC-45 account deletion removes personal data, cancels future bookings, anonymises the rest", async () => {
  const u = await verifiedUser("delete");
  const [car] = await freeCars(day(150), day(151));
  const { data: future } = await u.client.rpc("book_car", { p_car_id: car, p_start: day(150), p_end: day(151) });
  const [car2] = await freeCars(day(0), day(1));
  const { data: today } = await u.client.rpc("book_car", { p_car_id: car2, p_start: day(0), p_end: day(1) });

  const wrong = await u.client.functions.invoke("delete-account", { body: { confirm: "yes" } });
  assert.ok(wrong.error, "needs the exact confirmation");

  // newUser() signed in moments ago, so the re-authentication window is met.
  const { error } = await u.client.functions.invoke("delete-account", { body: { confirm: "DELETE MY ACCOUNT" } });
  assert.equal(error, null);
  assert.equal(sql(`select count(*)::int as n from public.profiles where id = '${u.id}'`)[0].n, 0);
  assert.equal(sql(`select count(*)::int as n from public.mock_inbox where user_id = '${u.id}'`)[0].n, 0);
  assert.deepEqual(sql(`select user_id, status from public.bookings where id = '${future.id}'`),
    [{ user_id: null, status: "cancelled" }], "not-yet-started booking cancelled");
  assert.deepEqual(sql(`select user_id, status from public.bookings where id = '${today.id}'`),
    [{ user_id: null, status: "confirmed" }], "booking starting today stays (same cut-off as cancel)");
  assert.ok((await freeCars(day(150), day(151))).includes(car), "car can be booked again");
  const { data: gone } = await admin.auth.admin.getUserById(u.id);
  assert.equal(gone.user, null);
});

test("SEC-46 sign-up and sign-in require a bot-protection (Turnstile) token", async () => {
  // Mitigation for the residual sign-up enumeration risk (doc 06): every probe
  // costs a solved challenge, plus Supabase's per-IP auth rate limits.
  const email = `nocaptcha-${Date.now()}@example.test`;
  const password = `T3st-${randomBytes(9).toString("base64url")}aA1`; // throwaway, generated per run
  const up = await anon().auth.signUp({ email, password });
  assert.ok(up.error, "sign-up without captcha rejected");
  const inn = await anon().auth.signInWithPassword({ email, password });
  assert.match(inn.error?.message ?? "", /captcha/i);
});
