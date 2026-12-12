// Business rules enforced server-side: verification required, two-car limit
// (including race conditions), no double booking, server-side pricing.
// (OWASP API6 Unrestricted Access to Sensitive Business Flows, A04 Insecure Design)
import { test } from "node:test";
import assert from "node:assert/strict";
import { anon, day, sql, freeCars, newUser, verifiedUser } from "./helpers.mjs";

const book = (u, car, s, e) => u.client.rpc("book_car", { p_car_id: car, p_start: day(s), p_end: day(e) });

test("SEC-10 unverified users cannot book", async () => {
  const u = await newUser("unverified");
  const [car] = await freeCars(day(70), day(71));
  const { error } = await book(u, car, 70, 71);
  assert.equal(error.code, "PT403");
});

test("SEC-11 at most two cars at the same time; non-overlapping bookings are fine", async () => {
  const u = await verifiedUser("limit");
  const cars = await freeCars(day(80), day(90));
  assert.equal((await book(u, cars[0], 80, 85)).error, null); // [80,85)
  assert.equal((await book(u, cars[1], 82, 87)).error, null); // [82,87) overlaps the first
  const third = await book(u, cars[2], 83, 84);               // inside both
  assert.equal(third.error?.code, "PT409", "third overlapping car rejected");
  const edge = await book(u, cars[2], 84, 86);                // days 84,85 still covered twice (82-87 & 80-85 on day 84)
  assert.equal(edge.error?.code, "PT409");
  assert.equal((await book(u, cars[2], 87, 89)).error, null, "after both end: allowed");
  assert.equal((await book(u, cars[3], 85, 87)).error, null, "day 85-86 only overlaps one booking: allowed");
});

test("SEC-12 race: 6 parallel booking requests -> exactly 2 succeed", async () => {
  const u = await verifiedUser("race");
  const cars = (await freeCars(day(100), day(103))).slice(0, 6);
  const results = await Promise.all(cars.map((c) => book(u, c, 100, 103)));
  const ok = results.filter((r) => !r.error).length;
  assert.equal(ok, 2, `expected exactly 2 successful bookings, got ${ok}`);
  const [{ n }] = sql(`select count(*)::int as n from public.bookings where user_id = '${u.id}' and status = 'confirmed'`);
  assert.equal(n, 2);
});

test("SEC-13 race: two users, same car, same dates -> one booking", async () => {
  const [a, b] = await Promise.all([verifiedUser("ra"), verifiedUser("rb")]);
  const [car] = await freeCars(day(110), day(112));
  const results = await Promise.all([book(a, car, 110, 112), book(b, car, 110, 112)]);
  assert.equal(results.filter((r) => !r.error).length, 1);
  assert.equal(results.find((r) => r.error)?.error.code, "PT409");
});

test("SEC-14 price is computed by the server; client cannot pass a price", async () => {
  const u = await verifiedUser("price");
  const { data: offers } = await anon().rpc("search_offers", { p_location: "Linz", p_start: day(120), p_end: day(123) });
  const offer = offers[0];
  const tampered = await u.client.rpc("book_car", {
    p_car_id: offer.car_id, p_start: day(120), p_end: day(123), p_total_price_cents: 1,
  });
  assert.ok(tampered.error, "unknown parameter -> no matching function");
  const { data } = await u.client.rpc("book_car", { p_car_id: offer.car_id, p_start: day(120), p_end: day(123) });
  assert.equal(data.total_price_cents, offer.days * offer.daily_price_cents + offer.service_fee_cents);
});

test("SEC-15 date validation: past, reversed and too long periods rejected", async () => {
  const u = await verifiedUser("dates");
  const [car] = await freeCars(day(130), day(131));
  for (const [s, e] of [[-2, 1], [131, 130], [130, 130], [130, 170], [400, 402]]) {
    const { error } = await book(u, car, s, e);
    assert.equal(error?.code, "PT400", `period ${s}..${e}`);
  }
});

test("SEC-16 cancelled bookings free the slot; past/started bookings cannot be cancelled", async () => {
  const u = await verifiedUser("cancel");
  const cars = await freeCars(day(140), day(142));
  const { data: b1 } = await book(u, cars[0], 140, 142);
  await book(u, cars[1], 140, 142);
  assert.equal((await book(u, cars[2], 140, 142)).error?.code, "PT409");
  assert.equal((await u.client.rpc("cancel_booking", { p_booking_id: b1.id })).error, null);
  assert.equal((await book(u, cars[2], 140, 142)).error, null, "slot free after cancel");
});

test("SEC-26 failed booking attempts count toward the rate limit (20 per hour)", async () => {
  // A raised SQL error would roll back the counter too; book_car therefore
  // returns failures with a committed transaction (private.fail).
  const u = await newUser("ratebook");
  const [car] = await freeCars(day(160), day(161));
  const codes = [];
  for (let i = 0; i < 21; i++) codes.push((await book(u, car, 160, 161)).error?.code);
  assert.deepEqual(codes.slice(0, 20), Array(20).fill("PT403"), "unverified: rejected, but counted");
  assert.equal(codes[20], "PT429");
  assert.deepEqual(sql(`select hits from private.rate_limits where key = 'book:${u.id}'`), [{ hits: 20 }]);
});
