# 5. Configuration of the cloud services

Everything that can be configuration as code is in the repository:

| What | File |
|---|---|
| Supabase config | `infra/supabase/config.jsonc` |
| Schema, RLS, grants | `infra/supabase/migrations/*.sql` |
| Edge Functions | `infra/supabase/functions/` |
| Security headers | `src/web/vite.config.ts` → `dist/_headers` |
| CI | `.github/workflows/ci.yml` |

The few settings that only exist in the provider dashboards are listed as a checklist in § 5.3. Each setting below
comes with the reason it is set that way.

## 5.1 Supabase Auth (`config.jsonc` → `auth`)

| Setting | Value | Reason |
|---|---|---|
| `enable_signup` | `true` | Public sign-up (protected by captcha) |
| `enable_anonymous_sign_ins` | `false` | No anonymous accounts that could be abused to hold bookings |
| `enable_manual_linking` | `false` | No identity linking (smaller attack surface) |
| `minimum_password_length` | `12` | NIST SP 800-63B recommends length over complexity; 12 as a pragmatic minimum |
| `password_requirements` | `lower_upper_letters_digits` | Raises the cost of brute force; mirrored in the UI |
| `jwt_expiry` | `900` (15 min) | Short-lived access tokens limit the value of a stolen token |
| `enable_refresh_token_rotation` | `true` | A reused refresh token revokes the session family (theft detection) |
| `refresh_token_reuse_interval` | `10` s | Tolerates parallel refreshes from several tabs |
| `sessions.timebox` / `inactivity_timeout` | `24h` / `2h` | Sessions end even if a token leaked. **Hosted: Pro plan feature** |
| `captcha` | `turnstile`, secret from `env(SUPABASE_AUTH_CAPTCHA_SECRET)` | Every sign-up and sign-in needs a valid Turnstile token (SEC-46); the secret never enters the repository |
| `email.enable_confirmations` | `false` | The app's own verification flow replaces it (mocked delivery, see doc 06 residual risks) |
| `email.double_confirm_changes` | `true` | An email change must be confirmed on the old and the new address |
| `email.secure_password_change` | `true` | Changing the password needs a recent re-authentication |
| `rate_limit.sign_in_sign_ups` | `30` per 5 min and IP | Slows credential stuffing and enumeration |
| `rate_limit.token_verifications` | `30` per 5 min and IP | Slows OTP and MFA guessing |
| `mfa.totp` | enroll + verify enabled | TOTP for admins (`aal2` enforced in the database) and optional for users |
| `mfa.phone` | disabled | No SMS MFA (SIM swap risk; no SMS provider) |
| `sms.enabled`, all external OAuth providers, web3, third-party auth, OAuth server | disabled | Nothing enabled that is not used |
| `site_url`, `additional_redirect_urls` | local URLs; hosted: the Pages URL only | Prevents open redirects in Auth links |

Admin role: `app_metadata.role = 'admin'`, set only by `infra/scripts/make-admin.sql` as the `postgres` role. The
script refuses accounts without a verified TOTP factor. `infra/scripts/remove-admin.sql` removes the role. The
database reads the role from `auth.users`, so removal takes effect immediately (SEC-33).

## 5.2 Supabase Database and Data API

### API (`config.jsonc` → `api`)

| Setting | Value | Reason |
|---|---|---|
| `schemas` | `["public"]` | Only `public` is reachable over HTTP; `private` (codes, rate limits, helper functions) is not exposed |
| `max_rows` | `200` | Caps response size (data exfiltration, egress cost) |
| `auto_expose_new_tables` | `false` | New tables are not reachable until explicitly granted |
| `extra_search_path` | `public, extensions` | Extensions live in their own schema, not in `public` |
| GraphQL | `pg_graphql` dropped by migration | Unused endpoint removed (it would otherwise expose schema introspection) |
| Realtime, Storage | disabled locally; unused on hosted | No publications or buckets exist |

### Privileges (default deny)

- `alter default privileges for role postgres revoke execute on functions from public` removes Postgres' built-in
  "everyone may execute new functions" default. A per-schema revoke would silently do nothing.
- `revoke all` on all tables and sequences from `anon`, `authenticated` and `service_role`. After that, grants are
  given back one by one:

| Table | `anon` | `authenticated` | `service_role` |
|---|---|---|---|
| `profiles` | – | `SELECT`; `UPDATE (display_name)` only | – |
| `providers` | `SELECT` | `SELECT`; `INSERT`/`UPDATE` of listed columns (RLS: admins only) | – |
| `cars` | `SELECT` | `SELECT`; `INSERT`/`UPDATE` of listed columns (RLS: admins only) | – |
| `bookings` | – | `SELECT` (writes only through functions) | – |
| `mock_inbox` | – | `SELECT` | `INSERT` |
| `audit_log` | – | `SELECT` (RLS: admins only) | `INSERT` |
| `private.*` | – | – | – |

### Row Level Security

RLS is enabled on every table. These are all the policies; anything not listed is denied.

| Table | Policy | Operation | Roles | Rule |
|---|---|---|---|---|
| `profiles` | `profiles_select_own` / `profiles_update_own` | SELECT / UPDATE | authenticated | `id = auth.uid()` |
| `providers`, `cars` | `*_select_active` | SELECT | anon, authenticated | `active` |
| `providers`, `cars` | `*_select_admin`, `*_insert_admin`, `*_update_admin` | SELECT / INSERT / UPDATE | authenticated | `private.is_admin_mfa()` = role admin **and** JWT `aal = 'aal2'` |
| `bookings` | `bookings_select_own` | SELECT | authenticated | `user_id = auth.uid()` |
| `mock_inbox` | `mock_inbox_select_own` | SELECT | authenticated | `user_id = auth.uid()` |
| `audit_log` | `audit_log_select_admin` | SELECT | authenticated | `private.is_admin_mfa()` |
| `private.verification_codes`, `private.rate_limits` | none | – | – | no access for API roles |

No table has a `DELETE` policy. Admins deactivate inventory instead of deleting it, and bookings are only cancelled.

### Functions

Every `SECURITY DEFINER` function sets `search_path = ''`, uses fully qualified names, does its own authorization
check and has `EXECUTE` granted explicitly.

| Function | Callable by | Security | Notes |
|---|---|---|---|
| `search_offers(location, start, end, category)` | anon, authenticated | definer | Needs other users' bookings for availability; returns only yes/no availability |
| `book_car(car, start, end)` | authenticated | definer | Rate limit 20/h; verified email + phone; locks profile → car; two-car rule; server-side price |
| `cancel_booking(id)` | authenticated | definer | Rate limit 30/h; own and not yet started only; same error for "not yours" and "not found" |
| `my_bookings()` | authenticated | definer | Rows of `auth.uid()` only |
| `admin_list_bookings()` | authenticated | definer | `is_admin_mfa()` required; shows display names, never email or phone |
| `verify_code(channel, code)` | authenticated | definer | Rate limit 30/h; max 5 attempts per code; single use |
| `issue_verification_code(user, channel, phone)` | service_role only | definer | Rate limit 5/h per user and channel; CSPRNG code; stores SHA-256 hash; expiry 10 min |
| `private.*` helpers and trigger functions | nobody directly | definer/invoker | `EXECUTE` revoked from all API roles |

Errors are raised as SQLSTATE `PTxxx`, which PostgREST maps to HTTP status `xxx`, with a message written for users.
Failures that happen after a rate-limit check go through `private.fail()` instead. It sets `response.status` and
returns the same `{code, message}` body, so the transaction commits and the attempt stays counted (SEC-26).

### Triggers

| Trigger | Purpose |
|---|---|
| `on_auth_user_created` | Creates the profile. The display name is taken from user input, cleaned and shortened |
| `on_auth_user_email_changed` | A changed email address must be verified again |
| `profiles_cancel_bookings_on_delete` | Account deletion cancels bookings that have not started (any deletion path) |
| `providers_audit`, `cars_audit`, `bookings_audit` | Append to `audit_log` (actor id, change; no personal data for bookings) |

### Seed

`infra/supabase/seed.sql` contains 5 fictional providers and 142 cars in Wien, Graz, Linz, Salzburg and Innsbruck.
It contains no users and no real companies.

## 5.3 Hosted-only settings checklist

`supabase config push` applies `config.jsonc` to the hosted project. Check these in the dashboard after deploying:

| Setting | Target value | Reason |
|---|---|---|
| Region | Central EU (Frankfurt) | GDPR, data stays in the EU |
| Auth → URL configuration | Site URL and redirect URLs = the Pages URL only | No open redirect |
| Auth → Captcha | Turnstile, secret set | SEC-46 behaviour in production |
| Auth → Leaked password protection | on (Pro plan) | Rejects passwords known from breaches (Have I Been Pwned) |
| Auth → Sessions (timebox, inactivity) | 24 h / 2 h (Pro plan) | As in `config.jsonc`; not enforced on the free plan |
| Database → Network restrictions | only the developer's IP (or none) for direct Postgres connections | The Data API does not need direct DB access |
| Database → SSL enforcement | on | No plaintext database connections |
| API → Exposed schemas | `public` only | As in `config.jsonc` |
| Edge Functions → Secrets | `ALLOWED_ORIGIN = https://<project>.pages.dev` | CORS allows only the real frontend origin |
| Security Advisor | no warnings (two expected *info* notes for `private.*` tables without policies) | Same check as in CI |
| Billing | spend cap on (Pro) | Limits denial-of-wallet |

## 5.4 Supabase Edge Functions (`config.jsonc` → `functions`)

| Setting | Value | Reason |
|---|---|---|
| `verify_jwt` | `true` for `send-code` and `delete-account` | The platform rejects calls without a valid user JWT before our code runs (SEC-06) |
| CORS | `Access-Control-Allow-Origin` = `ALLOWED_ORIGIN` (one origin), no `Allow-Credentials` | Only the frontend may call from a browser (SEC-43) |
| Request body | POST only, max. 2 KB, strict zod schemas (unknown fields rejected) | Input validation, no oversized payloads (SEC-25) |
| Responses | `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, generic error texts | No caching of personal data, no internal details |
| Logging | error codes only, never email, phone or codes | Personal data minimisation |
| Dependencies | `deno.json` import maps with fixed versions (`@supabase/server@1.10.0`, `zod@4.1.13`, `libphonenumber-js@1.12.43`) | Supply chain: no floating versions for application libraries |
| Secrets | `SUPABASE_SERVICE_ROLE_KEY` (platform-provided), `ALLOWED_ORIGIN` | Never in the repository or the browser |

## 5.5 Cloudflare Pages and Turnstile

**Build:** `npm run build` in `src/web` runs `tsc --noEmit && vite build` with source maps off. The build reads three
public values from the environment:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`
- `VITE_TURNSTILE_SITE_KEY`

**Response headers** (`dist/_headers`, generated by `vite.config.ts`, applied to every path):

| Header | Value | Protects against |
|---|---|---|
| `Content-Security-Policy` | `default-src 'self'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; connect-src 'self' <supabase-origin>; img-src 'self' data:; style-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests` | XSS (no inline or foreign scripts), data exfiltration to foreign hosts, clickjacking, base-tag injection |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` | TLS downgrade, cookie and token theft over HTTP |
| `X-Content-Type-Options` | `nosniff` | MIME sniffing |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | Leaking URLs to other sites |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=()` | Abuse of browser features |
| `Cross-Origin-Opener-Policy` | `same-origin` | Cross-window attacks (tabnabbing, XS-leaks) |

The dev server uses the same policy, plus `'unsafe-inline'` and the hot-reload websocket, which Vite needs during
development only. Production has no `unsafe-inline`.

**Turnstile widget:**

- Mode *Managed*.
- Hostnames: the Pages domain only.
- The site key is public (in the bundle). The secret key exists only in the Supabase Auth captcha setting.
- Locally and in CI, Cloudflare's documented test keys are used (always pass).

## 5.6 GitHub Actions CI (`.github/workflows/ci.yml`)

| Job | Steps | Security purpose |
|---|---|---|
| `web` | `npm ci --ignore-scripts`, `npm audit --omit=dev --audit-level=high`, `npm run build` (typecheck) | Known-vulnerable runtime dependencies fail the build; no install scripts executed |
| `secrets-scan` | gitleaks (fixed version) over the full git history; reviewed false positives in `.gitleaksignore` | No secret ever lands in the public repository |
| `security-tests` | `supabase start` (CLI 3.6.0), `supabase issues --type security --fail-on warning`, `tests/run-local.sh` | Security Advisor and all SEC tests on a throwaway local stack |

- Workflow permissions are `contents: read`, and checkout uses `persist-credentials: false`.
- The workflow has no cloud secrets and no deploy step.
- `run-local.sh` refuses to run against anything other than `127.0.0.1` or `localhost`.

## 5.7 Local configuration

| File | Content | In git? |
|---|---|---|
| `src/web/.env.example` | Placeholders + public Turnstile test key | yes |
| `src/web/.env.local` | Local API URL and local publishable key | no (gitignored) |
| `infra/supabase/.env` | Local/test secrets (e.g. Turnstile test secret) | no (gitignored) |
| `.env` (repo root, created for the hosted deployment) | Deploy tokens (Supabase access token, Cloudflare API token), captcha secret | no (gitignored) |
