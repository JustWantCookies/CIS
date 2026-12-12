# Decisions

One entry per decision: date, decision, alternatives, reason.

## 2026-12-12 — Use case: car rental comparison (mock)
- **Decision:** A car rental comparison + booking site modelled on the idea of comparison portals (assignment
  example), with a fictional brand and mock inventory. Users/auth, unique phone number per user, max 2 cars at a time.
- **Alternatives:** photo sharing with EXIF stripping, anonymous feedback platform, geo-coordinate API.
- **Reason:** Covers entry/validation (sign-up, phone, search, booking), transformation (offer comparison, price
  calculation, availability) and presentation (result list, bookings) naturally. Security-rich: personal data
  (phone), authorization between users (IDOR), business-rule abuse (booking limit, race conditions, price tampering),
  bots. Own brand instead of copying the real site: avoids impersonation and trademark issues.

## 2026-12-12 — Platform: Supabase
- **Decision:** Supabase for Auth, Postgres (Row Level Security) and Edge Functions.
- **Alternatives:** AWS (Cognito, Lambda, DynamoDB), Azure, Firebase.
- **Reason:** Authorization lives in the database (RLS), so a rule holds no matter which API path a client uses;
  constraints and transactions make the unique-phone and 2-car rules race-safe. Auth with JWT, email confirmation and
  MFA built in. Schema and policies are versioned as SQL migrations (reviewable, reproducible). Free tier fits the
  PoC. Risk noted: the public anon key + auto-generated REST API mean any missing RLS policy is directly exploitable;
  mitigated by default-deny RLS, tests per table and the Supabase Security Advisor.

## 2026-12-12 — Frontend hosting + bot protection
- **Decision:** Static React/Vite SPA on Cloudflare Pages, Cloudflare Turnstile on sign-up and sign-in (booking:
  see "Booking as DB function" below).
- **Alternatives:** Vercel, Netlify, GitHub Pages (no custom headers → no CSP header), Supabase-only. Supabase was
  checked and ruled out: Storage and Edge Functions deliberately return HTML as `text/plain` (anti-phishing on the
  shared domain), custom headers are not configurable, and Supabase states it is not a website host.
- **Reason:** Static site = small attack surface (no server to patch); custom security headers (CSP, HSTS) via
  config; Turnstile is free and privacy-friendly; adds a second provider so the "≥ 3 services" requirement holds even
  if Supabase is counted as one platform.

## 2026-12-12 — Booking limit: max 2 cars overlapping in time
- **Decision:** A user may have at most 2 non-cancelled bookings overlapping at any moment; non-overlapping bookings
  are unlimited.
- **Alternatives:** max 2 active + upcoming bookings regardless of dates.
- **Reason:** Matches "two cars at a time" literally. Security: harder to enforce than a simple count, so it is done
  in a DB function under a row lock (prevents TOCTOU race conditions, OWASP API6 business-flow abuse).

## 2026-12-12 — Phone verification with mocked SMS
- **Decision:** One-time code flow implemented for real (hashed code, expiry, attempt limit, rate limit), only the
  SMS delivery is mocked by an in-app inbox visible to the owner.
- **Alternatives:** real SMS via Twilio/Vonage (costs, needs real numbers), format + uniqueness only (no proof of
  ownership, lets users block other people's numbers).
- **Reason:** Shows the security mechanism without cost or real personal data. Residual risk documented in doc 06:
  the mock inbox would be replaced by a real SMS provider in production.

## 2026-12-12 — Brand name
- **Decision:** DefinitelyMietwagenAndNotAUebungsproject.com, used as a display name only.
- **Reason:** Clearly fictional, cannot be mistaken for the real comparison site (no impersonation). We do not own
  the domain, so it is never used as a link or host.

## 2026-12-12 — Admin role with MFA for the inventory
- **Decision:** `admin` role in `app_metadata`, small admin UI for providers/cars/offers and all bookings; every admin
  write needs MFA (`aal2`), checked in RLS.
- **Alternatives:** seed data only (no admin).
- **Reason:** Shows role-based access control, vertical privilege escalation defence (OWASP A01) and step-up MFA.
  `app_metadata` because `user_metadata` is writable by the user and would allow self-promotion to admin.

## 2026-12-12 — Email confirmation mocked like SMS
- **Decision:** Supabase email confirmation off; own code flow (same as phone) with a mock inbox.
- **Alternatives:** Supabase built-in mailer (few mails/hour), custom SMTP (extra service + secret).
- **Reason:** No mail provider or secret needed, one verification mechanism to secure and test. Residual risk
  (doc 06): Supabase Auth itself treats the account as confirmed, so the app's `email_verified` flag gates every
  sensitive action; password reset mails would still need a real mailer in production.

## 2026-12-12 — Manual deployment via CLI
- **Decision:** Deploy with `supabase` and `wrangler` CLI from a developer machine; GitHub Actions runs checks only.
- **Alternatives:** GitHub Actions continuous deployment.
- **Reason:** Simpler for the PoC and keeps all cloud tokens out of GitHub (public repo). Risk: tokens on a laptop
  and less reproducible deploys; mitigated by scoped, short-lived tokens in a gitignored `.env` and a documented
  deploy script. CD with environment protection is described in doc 02 as the production option.

## 2026-12-12 — Testing policy
- **Decision:** Minimal functional tests (vibe-coded), but every security claim gets an automated test or a
  reproducible demo step.
- **Reason:** Security is what is graded; evidence beats claims.

## 2026-12-12 — Implementation decisions (security-relevant)
- **No `offers` table:** each car belongs to one provider and carries its own daily price; the comparison is across
  providers. Fewer tables, fewer policies.
- **Booking as DB function, not Edge Function:** `book_car` runs with the user's own JWT. A booking Edge Function
  with Turnstile was dropped because a direct RPC call would bypass it; bot protection sits on sign-up/sign-in
  (Supabase Auth captcha with Turnstile) plus a DB rate limit on bookings.
- **Race safety:** `book_car` locks the user's profile row, then the car row (fixed order, no lock cycles). The
  exclusion constraint on `bookings` is the final guarantee. Found by test SEC-13: without the car lock, two users
  booking the same car at once caused a deadlock error (safe, but an ugly 500).
- **Service role scope:** only in Edge Functions `send-code` (issue code, write mock inbox) and `delete-account`
  (Auth admin API). It has no other table privileges at all (`revoke all` + two inserts).
- **`auto_expose_new_tables = false` + explicit revokes:** nothing is reachable via the Data API without a grant,
  locally and on hosted projects. GraphQL is removed by migration (`drop extension pg_graphql`); Realtime and
  Storage are off in the local config and must be checked on the hosted project (unused; no publications/buckets).
- **Errors:** SQL functions raise `PTxxx` (PostgREST maps to HTTP xxx) with user-safe text; anything else becomes a
  generic message.
- **CORS:** the Supabase gateway answers with `Access-Control-Allow-Origin: *`; accepted because auth is a bearer token,
  not a cookie (no CSRF). Recorded as residual risk.
- **Dev-only CSP relaxation:** the Vite dev server needs inline scripts/styles; production (`dist/_headers`) has a
  strict CSP without `unsafe-inline`.

## 2026-12-12 — Fixes from the security review
- **Rate limits count failed calls too.** A raised SQL error rolls back the whole request, including the
  rate-limit counter. Failures after a rate-limit check now return through `private.fail()` (sets PostgREST's
  `response.status`, transaction commits, client still gets `{code: 'PTxxx', message}`). `book_car` /
  `cancel_booking` return `jsonb`. Alternatives: rate limit in an Edge Function (bypassable by direct RPC),
  autonomous transactions (`dblink`, extra extension and connection). Evidence: SEC-26.
- **No phone-number oracle.** `send-code` answers the same for a taken number; only `verify_code` says
  `unavailable`, after the code was proved (in production the SMS goes to the real owner). Evidence: SEC-20/21.
- **EXECUTE privileges.** `alter default privileges in schema public revoke … from public` is a no-op in Postgres;
  replaced by the global `alter default privileges for role postgres revoke execute on functions from public` plus
  `revoke execute on all functions in schema public from public`. Anon can only run `search_offers`. Evidence: SEC-08.
- **Account deletion cancels not-yet-started bookings** (DB trigger, any deletion path), otherwise cars stay
  blocked with no owner who could cancel. Evidence: SEC-45.
- **Admin role read from `auth.users`, not the JWT:** demotion is immediate (SEC-33). `make-admin.sql` refuses
  accounts without a verified TOTP factor: otherwise a stolen password could enrol the attacker's authenticator
  first. With a factor in place, Supabase needs aal2 to enrol another (SEC-34).
- **Delete-account needs a recent sign-in** (newest `amr` timestamp ≤ 10 min) and reads the role fresh from Auth.
  Negative case is a demo step (a test cannot mint an old ES256 token): sign in, wait 10 min, delete → 401.
- **Accepted residual risks (for doc 06):**
  - *Sign-up enumeration:* with Supabase email confirmation off, `signUp` for an existing email answers
    `422 user_already_exists`; the UI hides it, the API does not. Every probe needs a solved Turnstile challenge
    (SEC-46) and is limited per IP by Supabase Auth. Not fixable without a real out-of-band channel; production
    fix: enable email confirmation with a real mailer (then Supabase returns an obfuscated user).
  - *Mock verification proves no ownership:* codes land in the caller's own mock inbox, so anyone can "verify"
    someone else's email or phone (and learn whether a number is taken, at 5 sends/hour/account). It demonstrates
    the mechanism (hashing, expiry, attempts, rate limits), it is not a control. No mailer also means no password
    reset and no email change in production.
  - *Inventory hoarding:* free, mock-verified accounts can each hold two cars at a time up to a year ahead
    (20 booking attempts/hour each). Production: payment/deposit at booking, per-IP and per-provider limits.
