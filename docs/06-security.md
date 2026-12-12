# 6. Security considerations

Security is the main design driver of this PoC. The target is *"would survive a hostile reviewer"*, not *"works"*.
This document covers:

- the threat model (assets, attackers, trust boundaries, STRIDE)
- the mitigations, mapped to the concrete service configuration
- the evidence: automated tests `SEC-xx` in `tests/security/`, plus demo steps
- the findings of our own security review
- the remaining risks

Configuration details are in [doc 05](05-configuration.md), the architecture is in [doc 01](01-architecture.md).

## 6.1 Security principles applied

| Principle | How it shows in the PoC |
|---|---|
| Never trust the client | Every rule (auth, ownership, two-car limit, unique phone, input format, price) is enforced in the database or an Edge Function; the frontend only mirrors it |
| Default deny | RLS on every table; `revoke all` on tables and functions; new tables are not auto-exposed; anon may execute only `search_offers` |
| Least privilege | `anon` can only read active inventory and search; `authenticated` writes one column of its own profile; `service_role` has two `INSERT` grants and one function; admin actions need MFA |
| Defence in depth | Validation in three layers (zod in the browser, zod / checks on the server, constraints in the database); exclusion constraint behind the booking locks |
| Secure by default | Short JWTs, refresh rotation, captcha, strict CSP, no `unsafe-inline`, no unused services (GraphQL dropped, SMS/OAuth off) |
| Secrets out of code | Only public values in the repository and bundle; secrets in gitignored `.env` files or provider secret stores; gitleaks in CI |
| Evidence over claims | Every claim in this document links to a test or a reproducible demo step |

## 6.2 Assets

| Asset | Why it matters | Protection goal |
|---|---|---|
| Personal data: email, phone number | GDPR; enables phishing and SIM-swap attacks | Confidentiality: visible only to the owner, never logged |
| Accounts and sessions (passwords, JWTs, refresh tokens, TOTP secrets) | Account takeover | Confidentiality, integrity |
| Admin role | Control over inventory and prices; sees all bookings | Integrity, strong authentication (MFA) |
| Bookings | Business data; availability for other users | Integrity (no double booking, two-car rule, correct price), availability |
| Inventory and prices | Basis of the comparison | Integrity: admins only |
| Verification codes | Prove ownership of email and phone | Confidentiality, limited guessing |
| Service role key, deploy tokens | Bypass of RLS, full project control | Confidentiality: server side only |
| Availability of the service | Usability; cost (usage-based billing) | Availability, denial-of-wallet protection |

## 6.3 Attackers

| Attacker | Capabilities | Goals |
|---|---|---|
| Anonymous internet user / bot | Calls the public API directly with the public anon key; scripts; many IPs | Read personal data, enumerate accounts or phone numbers, mass sign-ups, scraping, DoS |
| Registered (malicious) user | Valid JWT, crafts own REST/RPC calls, parallel requests | Read or change other users' data (IDOR/BOLA), escalate to admin, bypass the two-car rule or price, hoard inventory |
| Attacker with a stolen password or session | Valid credentials of a victim, possibly an admin | Account takeover, admin actions, delete the victim's account |
| Malicious website (cross-origin) | Victim's browser visits it | CSRF, clickjacking, reading responses cross-origin |
| Script injection (XSS) | Data shown by the frontend | Steal tokens from the browser |
| Supply chain | Compromised npm/Deno package or CI action | Code execution in the build or the browser, secret theft |
| Insider / operator mistake | Dashboard access, wrong configuration | Leaking data via a missing policy, secret committed to the public repo |

## 6.4 Trust boundaries

```mermaid
flowchart LR
  B["Browser<br/>(untrusted: everything sent from here is attacker-controlled)"]
  CF["Cloudflare Pages + Turnstile"]
  GW["Supabase gateway / Auth<br/>(verifies JWT, captcha)"]
  DB["Postgres<br/>(RLS + grants + functions: the real enforcement point)"]
  EF["Edge Functions<br/>(service role, narrow)"]
  B -- "TB1: HTTPS, static files, CSP" --> CF
  B -- "TB2: HTTPS + JWT / anon key" --> GW
  GW -- "TB3: role anon / authenticated" --> DB
  GW -- "TB3: verified JWT" --> EF
  EF -- "TB4: service role (2 inserts, 1 function)" --> DB
```

- **TB2/TB3** is the critical boundary. The public anon key is *meant* to be public, so the database must be safe
  even if an attacker calls every endpoint directly. That is why authorization lives in RLS and in the database
  functions.
- **TB4:** Edge Functions run as the service role, which bypasses RLS. Its grants are therefore minimal, and the
  functions take the user id only from the verified JWT, never from the request body.

## 6.5 Threats and mitigations (STRIDE)

Evidence: `SEC-xx` = automated test in `tests/security/` (run with `tests/run-local.sh` and in CI);
`Demo` = manual step in § 6.8.

### Spoofing

| # | Threat | Mitigation (configuration) | Evidence |
|---|---|---|---|
| S1 | Forged or tampered JWT (e.g. `sub` changed, `role: admin` added) | Tokens are signed by Supabase Auth (ES256) and checked by the gateway, PostgREST and Edge Functions (`verify_jwt`) | SEC-06 |
| S2 | Credential stuffing and password guessing | Password ≥ 12 chars with mixed case and a digit; Turnstile on sign-in; Auth rate limit 30 / 5 min / IP; leaked-password check (Pro, hosted checklist) | SEC-46, config |
| S3 | Session theft and long-lived sessions | 15-min access tokens, refresh-token rotation with reuse detection, session timebox 24 h / inactivity 2 h (Pro) | config (doc 05 § 5.1) |
| S4 | Admin account taken over with a password only | Admin actions need `aal2` (TOTP); `make-admin.sql` promotes only accounts that already have a verified factor; with a factor present, enrolling another needs `aal2` | SEC-32, SEC-34 |
| S5 | Fake ownership of a phone number or email | One-time code: CSPRNG, only the SHA-256 hash stored, 10-min expiry, 5 attempts, single use, rate limits. **Delivery is mocked** (residual risk R2) | SEC-22, SEC-23, SEC-24 |
| S6 | Bots mass-creating accounts | Turnstile on sign-up, checked by Supabase Auth; Auth IP rate limits | SEC-46 |

### Tampering

| # | Threat | Mitigation | Evidence |
|---|---|---|---|
| T1 | User sets `email_verified`, `phone_verified` or `phone` directly via REST | Column grant: `authenticated` may update only `display_name`; flags are set only inside `verify_code()` | SEC-03 |
| T2 | Writing or changing bookings directly (price, status, someone else's booking) | No `INSERT`/`UPDATE`/`DELETE` grant on `bookings`; writes only through `book_car` / `cancel_booking`, which take the user from `auth.uid()` | SEC-04, SEC-05 |
| T3 | Price manipulation | `book_car` has no price parameter; the price is computed from database values | SEC-14 |
| T4 | Bypassing the two-car rule with parallel requests (race / TOCTOU) | Profile row lock (`FOR UPDATE`) serialises a user's bookings; the check runs inside the same transaction | SEC-11, SEC-12 |
| T5 | Double booking of a car by two users at once | Car row lock + exclusion constraint `no_double_booking` (`gist`, `&&` on `daterange`) | SEC-13 |
| T6 | SQL injection | No dynamic SQL; PostgREST passes parameters; functions use typed parameters and allow-lists | SEC-40 |
| T7 | Stored XSS through names or models | `CHECK` rejects `<`, `>` and control characters; React escapes all output; no `dangerouslySetInnerHTML`; strict CSP | SEC-41, headers |
| T8 | Privilege escalation via `user_metadata.role = admin` | Roles only from `app_metadata` (server-writable), read from `auth.users` | SEC-31, SEC-33 |
| T9 | Invalid dates (past, reversed, too long) | `assert_rental_dates()` + range `CHECK`s | SEC-15 |
| T10 | Tampering with inventory by normal users | RLS insert/update policies require `is_admin_mfa()` | SEC-30, SEC-32 |
| T11 | Supply chain: malicious dependency or secret in repo | Pinned versions + lock files, `npm ci --ignore-scripts`, `npm audit` in CI, gitleaks over the full history, fixed versions in Deno import maps | CI jobs |

### Repudiation

| # | Threat | Mitigation | Evidence |
|---|---|---|---|
| R-1 | An admin denies changing prices or inventory | Audit trigger on `providers`, `cars`, `bookings`: actor id, action, row data (no personal data for bookings) | SEC-32 (checks the audit row) |
| R-2 | Disputes about verification or account deletion | `audit_log` entries for `code_issued`, `code_failed`, `code_verified`, `account_deleted`; sign-ins in Supabase's own Auth audit log | code review, demo |

### Information disclosure

| # | Threat | Mitigation | Evidence |
|---|---|---|---|
| I1 | User A reads user B's profile, phone, bookings or inbox (IDOR / BOLA) | RLS `… = auth.uid()` on `profiles`, `bookings`, `mock_inbox` | SEC-01 |
| I2 | Anonymous reads of personal data | No grants for `anon` on personal tables | SEC-02 |
| I3 | Internal tables reachable (codes, rate limits) | `private` schema is not exposed; no grants | SEC-07 |
| I4 | Calling internal or privileged functions | `EXECUTE` only by explicit grant; anon may run only `search_offers`; `issue_verification_code` is service role only | SEC-07, SEC-08 |
| I5 | Phone-number enumeration ("this number is taken") | `send-code` answers the same for free and taken numbers; `unavailable` only after the correct code | SEC-20, SEC-21 |
| I6 | Booking oracle ("does booking X exist / belong to someone?") | One answer for "not yours", "does not exist" and "too late" | SEC-05 |
| I7 | Error messages leaking SQL or internals | Functions raise `PTxxx` with user texts; everything else becomes a generic message (frontend and Edge Functions) | SEC-42 |
| I8 | Admin sees customers' contact data | `admin_list_bookings` returns display names only; admins cannot read other profiles | SEC-32 |
| I9 | GraphQL schema introspection | `pg_graphql` dropped | SEC-44 |
| I10 | Secrets in the public repository or the JS bundle | Only public values in the bundle (URL, publishable key, Turnstile site key); gitleaks; `.env*` gitignored | CI `secrets-scan` |
| I11 | Personal data in logs | Edge Functions log only error codes; audit log stores ids, never email or phone | code review |
| I12 | Cross-origin reads, clickjacking, referrer leaks | Bearer tokens (no cookies) so no CSRF; CORS limited to one origin without credentials; `frame-ancestors 'none'`; `Referrer-Policy` | SEC-43, headers demo |

### Denial of service (and denial of wallet)

| # | Threat | Mitigation | Evidence |
|---|---|---|---|
| D1 | Flooding expensive actions | Database rate limits (fixed window, per user): booking 20/h, cancel 30/h, code sending 5/h per channel, code checking 30/h. **Failed calls count too** (`private.fail()` commits the counter) | SEC-24, SEC-26 |
| D2 | Brute-forcing verification codes | 5 attempts per code, 5 new codes per hour, 30 checks per hour; at most ≈ 25 guesses/hour against 10⁶ codes | SEC-22 |
| D3 | Mass sign-ups (also driving per-MAU cost) | Turnstile, Auth IP rate limits; Pro spend cap | SEC-46, doc 04 |
| D4 | Blocking cars forever via deleted accounts | Account deletion cancels bookings that have not started (trigger) | SEC-45 |
| D5 | Large responses / scraping | `max_rows = 200`, search limited to 100 rows; static site on Cloudflare's CDN | config |

### Elevation of privilege

| # | Threat | Mitigation | Evidence |
|---|---|---|---|
| E1 | Normal user performs admin actions | RLS + `admin_list_bookings` check `is_admin_mfa()` | SEC-30 |
| E2 | Admin without MFA | `aal2` required in RLS; UI forces step-up | SEC-32 |
| E3 | Removed admin keeps rights until the JWT expires | Role read from `auth.users` on every request | SEC-33 |
| E4 | `SECURITY DEFINER` function hijacked via `search_path` | All definer functions use `set search_path = ''` and fully qualified names | migrations, Security Advisor in CI |
| E5 | Service role misuse | Service role used only in two Edge Functions; user id from the verified JWT; two `INSERT` grants and one function | SEC-07, code review |
| E6 | Account deletion with a stolen session | Requires a sign-in within the last 10 minutes (`amr` timestamp); refuses admin accounts (role read fresh) | SEC-45 (positive), Demo 3 (negative) |

## 6.6 OWASP mapping

### OWASP Top 10 (2021)

| Category | Where addressed |
|---|---|
| A01 Broken Access Control | RLS on every table, column grants, function grants, `auth.uid()` checks, admin + MFA (I1–I4, T1–T2, E1–E3) |
| A02 Cryptographic Failures | TLS everywhere (HSTS), passwords hashed by Supabase Auth, codes stored as SHA-256, no secrets in the client |
| A03 Injection | Parameterised access through PostgREST, no dynamic SQL, allow-lists, CSP + React escaping against XSS (T6, T7) |
| A04 Insecure Design | Rules in the database instead of the UI, race-safe booking, no oracles, threat model in this document (T3–T5, I5) |
| A05 Security Misconfiguration | Default deny, unused features off, security headers, Security Advisor in CI, hosted checklist (doc 05 § 5.3) |
| A06 Vulnerable and Outdated Components | Pinned versions, lock files, `npm audit`, gitleaks (T11) |
| A07 Identification and Authentication Failures | Password policy, captcha, rate limits, short JWTs, refresh rotation, TOTP for admins, re-auth for deletion (S2–S4, E6) |
| A08 Software and Data Integrity Failures | Migrations as code reviewed in PRs, CI without secrets or deploy rights, `--ignore-scripts` |
| A09 Security Logging and Monitoring Failures | `audit_log` (admin changes, bookings, verification events, deletions), Supabase Auth and API logs; limited retention on free plan (R6) |
| A10 Server-Side Request Forgery | No user-controlled outgoing requests anywhere |

### OWASP API Security Top 10 (2023)

| Category | Where addressed |
|---|---|
| API1 Broken Object Level Authorization | RLS `user_id = auth.uid()`, `cancel_booking` owner check (SEC-01, SEC-05) |
| API2 Broken Authentication | Supabase Auth + JWT verification, captcha, MFA (SEC-06, SEC-32) |
| API3 Broken Object Property Level Authorization | Column grants on `profiles`, no price parameter (SEC-03, SEC-14) |
| API4 Unrestricted Resource Consumption | Rate limits counting failures, `max_rows`, body size limit (SEC-24, SEC-26) |
| API5 Broken Function Level Authorization | `EXECUTE` grants, admin functions check MFA (SEC-07, SEC-08, SEC-30) |
| API6 Unrestricted Access to Sensitive Business Flows | Two-car rule, verification before booking, captcha on sign-up (SEC-10–SEC-12, SEC-46); residual: hoarding (R3) |
| API7 Server Side Request Forgery | Not applicable (no outgoing requests from user input) |
| API8 Security Misconfiguration | Default deny, CORS one origin, headers, GraphQL dropped (SEC-43, SEC-44) |
| API9 Improper Inventory Management | Every endpoint listed in doc 01 § 1.5; unused APIs disabled |
| API10 Unsafe Consumption of APIs | Only Turnstile siteverify (done by Supabase Auth) |

## 6.7 Security evidence: automated tests

The tests run against the local Supabase stack: `tests/run-local.sh`, which refuses non-local targets. CI runs them
on every push. Status: **34 / 34 passing** (2026-12-12).

| ID | Test | Threats |
|---|---|---|
| SEC-01 | User A cannot read user B's profile, bookings or inbox | I1 |
| SEC-02 | Anonymous callers see no personal data | I2 |
| SEC-03 | Users cannot set phone or verification flags themselves | T1 |
| SEC-04 | Bookings cannot be written directly (only via functions) | T2 |
| SEC-05 | User cannot cancel someone else's booking (same answer as not found) | T2, I6 |
| SEC-06 | Tampered or missing JWT is rejected (REST and Edge Function) | S1 |
| SEC-07 | Internal tables and service-role functions are not reachable | I3, I4, E5 |
| SEC-08 | Anonymous callers can execute no database function except the public search | I4 |
| SEC-10 | Unverified users cannot book | API6 |
| SEC-11 | At most two cars at the same time; non-overlapping bookings are fine | T4 |
| SEC-12 | Race: 6 parallel booking requests → exactly 2 succeed | T4 |
| SEC-13 | Race: two users, same car, same dates → one booking | T5 |
| SEC-14 | Price is computed by the server; a price parameter is rejected | T3 |
| SEC-15 | Past, reversed and too-long periods are rejected | T9 |
| SEC-16 | Cancelled bookings free the slot | T4 |
| SEC-20 | Unique phone numbers without an oracle at send time | I5 |
| SEC-21 | National formats are normalised to E.164 before the uniqueness check | I5 |
| SEC-22 | Code locks after 5 wrong attempts | D2 |
| SEC-23 | Codes are single use | S5 |
| SEC-24 | Code sending is rate limited (5 per hour and channel) | D1 |
| SEC-25 | Invalid input to `send-code` is rejected | T6 |
| SEC-26 | Failed booking attempts count toward the rate limit | D1 |
| SEC-30 | Normal users cannot change inventory or list all bookings | E1, T10 |
| SEC-31 | `role=admin` in `user_metadata` grants nothing | T8 |
| SEC-32 | Admin without MFA is denied, with TOTP allowed; change is audited | S4, E2, R-1, I8 |
| SEC-33 | Removing the admin role takes effect at once | E3 |
| SEC-34 | With a password only, no extra authenticator can be enrolled | S4 |
| SEC-40 | Search validates input; injection strings rejected | T6 |
| SEC-41 | HTML/script in display names is rejected by the database | T7 |
| SEC-42 | Errors do not leak SQL details | I7 |
| SEC-43 | CORS never allows credentialed cross-origin requests | I12 |
| SEC-44 | GraphQL endpoint is not exposed | I9 |
| SEC-45 | Account deletion removes personal data, cancels future bookings, anonymises the rest | D4, E6 |
| SEC-46 | Sign-up and sign-in require a Turnstile token | S2, S6 |

**Additional automated checks in CI:**

- Supabase Security Advisor (`supabase issues --type security --fail-on warning`). Only two expected *info* notes
  remain: the `private` tables have RLS on and deliberately no policies.
- `npm audit` (high severity and above)
- gitleaks over the full git history

## 6.8 Demo steps (manual, reproducible)

1. **Security headers (after deployment):**
   `curl -sI https://<project>.pages.dev` shows `Content-Security-Policy` (without `unsafe-inline`),
   `Strict-Transport-Security`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` and
   `Cross-Origin-Opener-Policy`. An external scan, e.g. securityheaders.com, can confirm it.
2. **RLS from the attacker's view:** sign in as user A, copy the access token from the browser's storage, then run
   `curl "<api>/rest/v1/bookings?select=*" -H "apikey: <publishable key>" -H "Authorization: Bearer <token>"`.
   Only A's bookings come back. The same request for `profiles` returns one row.
3. **Re-authentication for account deletion:** sign in, wait more than 10 minutes, then try to delete the account.
   The server answers 401 *"please sign in again"*. Sign in again and the deletion works. A test cannot mint a token
   with an old sign-in time, so this negative case is a demo step.
4. **Admin MFA step-up:** promote an account with `make-admin.sql`; the script refuses if no TOTP factor exists.
   Sign in with the password only: the admin page asks for the authenticator code, and admin requests fail until
   then.
5. **Mock inbox:** request a phone code. The code appears only in that user's mock inbox; the database stores only
   its hash (`private.verification_codes`).

## 6.9 Findings of our own security review (fixed)

A critical review of the finished PoC (2026-12-12) probed the running stack and found these issues. All of them are
fixed and covered by tests now.

| Finding | Impact | Fix | Test |
|---|---|---|---|
| Rate-limit counters were rolled back when a function raised an error | Failed calls were never limited; the "phone number taken" answer could be requested without limit | Failures after the rate-limit check return through `private.fail()` (`response.status`, transaction commits) | SEC-26 |
| `send-code` answered 409 for numbers owned by someone else | Phone-number enumeration | Same answer for every number; `unavailable` only after the code | SEC-20, SEC-21 |
| Per-schema `alter default privileges … revoke … from public` is a no-op in Postgres | Anon could execute every function in `public` (inner checks still blocked misuse) | Global default-privileges revoke + explicit revokes | SEC-08 |
| Account deletion left future bookings confirmed | Cars blocked with no owner who could cancel | `before delete` trigger cancels bookings that have not started | SEC-45 |
| Admin bootstrap: TOTP enrolled after promotion | A stolen password in that window could enrol the attacker's authenticator | `make-admin.sql` requires a verified factor first | SEC-34 |
| Admin role read from the JWT | A removed admin kept rights for up to 15 min | Role read from `auth.users` | SEC-33 |
| Account deletion with any valid session | Stolen session could delete the account | Sign-in within 10 minutes required | SEC-45, Demo 3 |
| `pg_graphql` enabled by default on hosted projects | Unused endpoint, schema introspection | Extension dropped by migration | SEC-44 |

## 6.10 Residual risks

| # | Risk | Why accepted (PoC) | Production counter-measure |
|---|---|---|---|
| R1 | **Account enumeration at sign-up:** with Supabase's email confirmation off, `signUp` for an existing email answers `422 user_already_exists`. The UI hides it, the API does not | No mailer in the PoC; cannot be hidden without an out-of-band channel. Each probe costs a solved Turnstile challenge and is IP-rate-limited | Enable email confirmation with a real mailer (Supabase then returns an obfuscated response) |
| R2 | **Mock verification proves no ownership:** codes land in the caller's own mock inbox, so anyone can "verify" any email address or number, and can find out whether a number is taken (5 sends per hour per account) | Intentional mock: the mechanism (hashing, expiry, attempts, rate limits) is real, only delivery is simulated | Real SMS and email providers; codes reach the real owner |
| R3 | **Inventory hoarding:** many free accounts can each hold two cars at a time, up to a year ahead | Cost of accounts is a solved captcha + mock verification | Payment or deposit at booking, shorter booking horizon, per-IP and per-provider limits |
| R4 | **No password reset or email change in production** without a mailer | PoC scope | SMTP provider |
| R5 | **Tokens in `localStorage`** (supabase-js default): an XSS could read them | Strict CSP, no inline scripts, React escaping, no HTML from user input | Server-side session cookies (`HttpOnly`) via a backend-for-frontend |
| R6 | **Free-plan limits:** no backups, 1-day logs, no leaked-password check, no session timeouts on hosted Free | Mock data only | Pro plan (doc 04) |
| R7 | **Public search not rate limited per caller** (scraping, egress cost) | Cheap query, capped rows | CDN cache or edge rate limiting |
| R8 | **Supabase gateway answers CORS with `*`** for REST/Auth | Bearer tokens, no cookies, so no CSRF; Edge Functions restrict to one origin | – (by design of the platform) |
| R9 | **Code hash is plain SHA-256** of a 6-digit code: if the table leaked, codes could be brute-forced offline in seconds | Table not reachable through the API; codes expire after 10 min | HMAC with a server-side secret |
| R10 | **No cleanup jobs** for expired codes, rate-limit rows and the mock inbox (stores plain codes) | Small data volumes | Scheduled cleanup (`pg_cron`), retention policy |
| R11 | **Supply chain details:** GitHub Actions pinned by tag not commit SHA; no `deno.lock`; `jsr:@supabase/functions-js@^2` is a version range (types only) | Low risk for a PoC | Pin actions by SHA, commit a lock file, Dependabot |
| R12 | **Provider dependence:** security of Auth, gateway and hosting is the providers' responsibility (doc 03 § 3.7) | Mature, widely used providers; EU region | Contracts / DPA, monitoring, exit plan (self-hosting is possible, doc 02) |

## 6.11 Privacy (GDPR)

| Requirement | How it's handled |
|---|---|
| Data minimisation | Only email, phone and a display name are stored. Admins see display names only |
| Purpose and visibility | Phone and email are readable only by their owner (RLS) |
| Logging | No personal data in logs; the audit log uses pseudonymous ids |
| Right to erasure | Self-service deletion: Auth account, profile, codes and inbox are removed. Bookings stay anonymised for accounting; future bookings are cancelled (SEC-45) |
| Data location | Supabase project in Frankfurt (EU). Cloudflare serves only static files and Turnstile challenges |

## 6.12 References

The literature list is in [doc 07](07-literature-and-ai-prompts.md). The main references are OWASP Top 10 (2021),
OWASP API Security Top 10 (2023), OWASP ASVS, NIST SP 800-63B, STRIDE (Shostack), and the Supabase documentation on
RLS, Auth, MFA and captcha.
