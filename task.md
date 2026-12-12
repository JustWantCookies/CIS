# Tasks

Use case: **DefinitelyMietwagenAndNotAUebungsproject.com**, a car rental comparison and booking site (mock, fictional
brand). Stack: Supabase (Auth, Postgres/RLS, Edge Functions) + React/Vite on Cloudflare Pages + Cloudflare Turnstile.
Status legend: `[ ]` open, `[~]` in progress, `[x]` done.

## Requirement map: what the professor gets, and where

| Assignment item | Delivered by (PoC) | Documented in |
|---|---|---|
| ≥ 3 cloud services | Supabase Auth, Supabase Postgres (+RLS), Supabase Edge Functions, frontend hosting, bot protection (Turnstile) | `docs/03` |
| Data entry + validation | Sign-up / profile form (email, password, phone → E.164, unique; email + phone verified by mock code), admin car form, search form (location, dates), booking form; validated in the frontend, again in the Edge Function (schema), and finally by DB constraints | `docs/01`, `docs/06` |
| Data transformation | Search → offers from several mock providers per car, total price = days × daily rate + fees, availability check against existing bookings, sorting/filtering; phone normalisation | `docs/01` |
| Result presentation | Comparison result list (cheapest first, filters), booking confirmation, "My bookings" page with cancel, admin overview of all bookings | `docs/01` |
| Software architecture | Diagram: browser → hosting → Supabase (Auth, Edge Function, Postgres/RLS); data model; sequence for booking | `docs/01` |
| Deployment options | What we chose (Supabase Cloud + static hosting) vs. alternatives (self-hosted Supabase in Docker, other hosts, local dev) | `docs/02` |
| Cloud services: description + reason | One section per service: what it is, why chosen, security reasoning, alternatives | `docs/03` |
| Cost structure at usage levels | Per service: PoC (free tier), ~1k users, ~50k users, ~500k users; table with real price figures | `docs/04` |
| Configuration of services | Auth settings, RLS policies, function config, headers, Turnstile, CI; all reproducible from repo | `docs/05` |
| Security considerations | Threat model (STRIDE), mitigations mapped to config, demo/test evidence, residual risks, OWASP Top 10 mapping | `docs/06` |
| Literature & AI prompt index | Sources + every AI prompt that shaped code or docs | `docs/07` |

## Functional rules (all enforced in the database, not only in the UI)
- Booking requires a logged-in user with verified email and verified phone.
- Roles: `user` (default) and `admin`. The role lives in `auth.users.app_metadata` (not editable by the user) and is
  assigned only by SQL/service role. Admin may create/edit/deactivate providers, cars and offers and read all bookings;
  RLS requires `role = admin` **and** `aal2` (MFA) for every admin write. Admins never see password hashes or codes.
- Cancelling: the owner may cancel a booking before its start date; past bookings are immutable.
- Account deletion: a user can delete their account; personal data (email, phone) is removed, bookings are anonymised.
- Phone number: stored normalised as E.164, `UNIQUE`, format `CHECK`; only the owner can read it.
- Email + phone verification (mocked delivery): Edge Function `send-code` + DB function `verify_code` (channel = email
  or phone) create/check a 6-digit code, stores only its hash with 10 min expiry and max 5 attempts, rate-limits requests per
  user; the message lands in a mock inbox only that user can read. Booking requires `email_verified` and
  `phone_verified`, which only the verify function can set (not the user via the REST API).
- Max **2 cars at the same time** per user: at no point in time may more than 2 of the user's non-cancelled bookings
  overlap. Check in `book_car`: among the user's bookings that overlap the new range, reject if any two of them also
  overlap each other inside that range. Runs in one transaction after locking the user's profile row
  (`SELECT … FOR UPDATE`), so parallel requests are serialised and cannot both pass.
- A car cannot be double-booked for overlapping dates (exclusion constraint on the date range).
- Dates: start ≥ today, end > start, max rental length (e.g. 30 days).
- Price is computed on the server, never taken from the client.

## 1. Design
- [x] Use case: car rental comparison (mock), fictional brand
- [x] Platform: Supabase
- [x] Frontend: React/Vite SPA on Cloudflare Pages + Cloudflare Turnstile (Supabase cannot serve HTML pages)
- [x] 2-car rule: max 2 bookings overlapping in time
- [x] Phone verification: one-time code, SMS sending mocked
- [x] Brand name: DefinitelyMietwagenAndNotAUebungsproject.com (name only, no real domain)
- [x] Inventory managed by an admin role with MFA + small admin UI
- [x] Email confirmation mocked like SMS (own code flow, Supabase confirmation off)
- [x] Deployment manual via CLI; CI only runs checks
- [x] Defaults: TypeScript + zod, EU region (Frankfurt), rate limits in DB, cancel before start, account deletion,
      audit log table, no custom domain, minimal functional tests but full security tests
- [x] Data model: `profiles`, `providers`, `cars` (price per car, so no separate offers table), `bookings`,
      `mock_inbox`, `audit_log`; internal `private.verification_codes`, `private.rate_limits`
- [x] Architecture diagram + booking sequence → `docs/01`

## 2. PoC
- [x] Repo scaffold: `src/web/` (frontend), `infra/supabase/` (config, migrations, seed, functions), `.env.example`
- [x] Supabase CLI + local stack running
- [ ] Create hosted Supabase project (free tier, EU) and Cloudflare Pages project (needs your accounts)
- [x] Migrations: tables, constraints, RLS (default deny), grants, `book_car` / `cancel_booking` DB functions
- [x] Seed: 5 fictional providers, 142 cars in 5 cities
- [x] Auth: email + password (min 12, mixed case + digit), Supabase email confirmation off (own flow), TOTP MFA
      (optional for users, required for admin), 15 min JWT, refresh token rotation, 24 h session timebox
- [x] Profile with phone (validation, E.164 via libphonenumber, unique, generic error message)
- [x] Edge Function `send-code` + DB function `verify_code` (email + phone) + mock inbox page
- [x] Search + comparison page (transformation)
- [x] Booking via DB function `book_car` with the user's JWT (no service role); Turnstile on sign-up/sign-in via
      Supabase Auth captcha (a booking Edge Function was dropped: callers could bypass it with a direct RPC call)
- [x] "My bookings" page with cancel
- [x] Admin UI: add/deactivate cars, all bookings; MFA enrolment + step-up (provider editing: DB allows, no UI yet)
- [x] Account deletion (Edge Function `delete-account`); audit log (bookings, admin changes, code events; logins are
      in Supabase's own auth audit log)
- [x] Security headers / CSP (`vite.config.ts` → `dist/_headers`); verify on Cloudflare after deploy
- [x] CI (GitHub Actions, checks only, no secrets): typecheck/build, audit, gitleaks, security tests on local stack
      (not run on GitHub yet)
- [ ] Deploy script / steps (manual CLI); working demo URL (kept out of the repo if it reveals the project ID)
- [ ] Hosted settings checklist (dashboard, not covered by `config.jsonc` alone; record in doc 05): captcha secret,
      JWT expiry 900 s, email confirmation off, `auto_expose_new_tables` off, network restrictions on the DB, SSL
      enforcement, Realtime/Storage unused, `pg_graphql` dropped (migration), `ALLOWED_ORIGIN` secret on Edge
      Functions; session timebox/inactivity and leaked-password protection need a paid plan (note as residual)

## 3. Security evidence (tests/demo, referenced from `docs/06`)
Automated in `tests/security/` (SEC-01 … SEC-46, 34 tests, all passing locally on 2026-12-12 after the review fixes).
- [x] User A cannot read/modify user B's profile or bookings via the REST API (RLS test)
- [x] 3rd booking overlapping two others rejected, also with parallel requests and direct API calls; a 3rd
      booking that does not overlap is accepted
- [x] Codes: wrong / expired / > 5 attempts rejected; user cannot set `email_verified`/`phone_verified` via REST API
- [x] Normal user cannot reach admin data/actions (also not by editing `user_metadata`); admin without MFA cannot write
- [x] Duplicate phone rejected; sending answers the same for a taken number, `unavailable` only after the code (SEC-20)
- [x] Invalid input (bad dates, oversized strings, script tags) rejected or safely encoded
- [x] Anonymous requests cannot book; tampered/expired JWT rejected
- [x] Price manipulation from the client has no effect
- [x] Rate limit / bot protection triggers, failed attempts included (SEC-24, SEC-26, SEC-46)
- [x] Anon can execute no DB function except `search_offers` (SEC-08)
- [x] Admin demotion immediate; no authenticator swap with a password only (SEC-33, SEC-34)
- [x] Account deletion cancels future bookings (SEC-45); re-auth window for deletion as demo step
- [ ] Security headers verified (e.g. securityheaders.com / curl)
- [x] Supabase Security Advisor: only the intended info finding (private tables have RLS on and no policies)

## 4. Documentation (`docs/`)
- [x] 01 Software architecture
- [x] 02 Deployment options (hosted deployment itself still open, see section 2)
- [x] 03 Cloud services used: description + reason for selection
- [x] 04 Cost structure at different usage levels (prices as of 2026-12-12)
- [x] 05 Configuration of used cloud services
- [x] 06 Security considerations (core document)
- [x] 07 Literature & AI prompt index (add prompts of later sessions)

## 5. Wrap-up
- [ ] Check every requirement in `assignment/requirements.md` against the map above
- [ ] Note that Supabase free projects pause after inactivity: wake the project before the demo
- [ ] Tear down or cap cloud resources after grading
