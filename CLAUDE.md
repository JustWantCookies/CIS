# CIS — cloud PoC (course project)

Proof of concept for an application built on **at least 3 cloud services** (single or multi-cloud), plus its
documentation. The full assignment text is in `assignment/requirements.md` (gitignored: it stays local, never commit
or quote it in the public repo). Plan and requirement map: `task.md`.

## Use case: car rental comparison (mock)
**DefinitelyMietwagenAndNotAUebungsproject.com** (brand name only: we do not own or use that domain): a car rental
comparison and booking site, modelled on the idea of comparison sites such as billiger-mietwagen.de
(an example the assignment names). It uses **our own fictional name and design**: never use their name, logo, texts,
images or layout as our branding, and never present the site as theirs.
- Users sign up and log in (auth required for booking).
- Every user enters a **phone number**; phone numbers are **unique** (normalised to E.164 before the check).
- **Email and phone are both verified by a one-time code** before booking. Sending is **mocked** (no SMS provider,
  no mail provider): the code appears in an in-app "mock inbox" visible to that user only. Code hashing, expiry,
  attempt limits and rate limits are implemented for real. Supabase's own email confirmation is off; our flow replaces it.
- A small **mock inventory**: a few fictional rental providers, cars and daily prices (seed data, no real companies).
  An **admin** role (set only in `app_metadata`, never `user_metadata`) manages the inventory through a small admin UI
  and sees all bookings. Admin actions require MFA (TOTP, `aal2`), checked in RLS.
- A user may hold **at most two cars at the same time**: at no moment may more than two of the user's non-cancelled
  bookings overlap. Bookings that do not overlap in time do not count against each other. This rule is enforced
  **in the database**, race-safe, not only in the UI or an API function.

## Stack
- **Supabase**: Auth, Postgres with Row Level Security, Edge Functions (and Storage for car images if needed).
- Static React/Vite frontend on **Cloudflare Pages** with **Cloudflare Turnstile** bot protection (Supabase does not
  serve HTML pages, see `history/decisions.md`).
- TypeScript everywhere; zod validates input in the frontend (usability) and in the Edge Functions; the database
  re-checks everything with constraints and function checks.
- Database schema, RLS policies, seed data and Edge Functions live as code (migrations) in the repo:
  `src/web/` (frontend), `infra/supabase/` (Supabase CLI workdir: config, migrations, seed, functions).
- Supabase project region: EU (Frankfurt). Local dev with Supabase CLI + Docker.
- **Deployment is manual via CLI** (`supabase` and `wrangler`) from a developer machine, using scoped tokens kept in
  the local, gitignored `.env`. GitHub Actions runs checks only (lint, typecheck, dependency audit, secret scan),
  never deploys and holds no cloud secrets.

## Testing policy
Vibe-coded, so functional tests stay minimal. **Security tests are not optional**: every item in `task.md`
section 3 ("Security evidence") gets an automated test (pgTAP for RLS/DB rules, a script for API/race tests) or a
written, reproducible demo step, because that is the graded evidence.

## Focus: security — this has to be a VERY secure project
The project is graded in a **security lecture**, so security is the main focus, not a side section. The bar is
"would survive a hostile reviewer", not "works". Treat it as a design driver everywhere:
- **Never trust the client.** Every rule (auth, ownership, 2-car limit, unique phone, input format, price) is
  enforced on the server and in the database; the frontend only mirrors it for usability.
- **RLS on every table, default deny.** No table is reachable through the public API without an explicit, minimal
  policy. The `service_role` key never leaves the server side and is never used where the user's own JWT will do.
- **Least privilege** for every role, key, function and CI token; `SECURITY DEFINER` functions only with a fixed
  `search_path` and their own checks.
- Validate and normalise all input server-side (schema validation, length limits, allow-lists); encode all output.
- Abuse protection: rate limits and bot protection on sign-up, login and booking; no user enumeration through error
  messages (e.g. on duplicate phone numbers).
- Security headers (CSP, HSTS, X-Content-Type-Options, frame-ancestors, Referrer-Policy) on the frontend.
- Supply chain: pinned dependencies, dependency audit and secret scanning in CI.
- Personal data (email, phone) is minimised, visible only to its owner, and never logged.
- Every security claim in the docs gets a reproducible test or demo step (e.g. "user A cannot read user B's bookings").
- Every architecture and service decision states its security reasoning (in `history/decisions.md` and docs 01/03).
- Secure by default: least-privilege access/IAM, secrets out of code, TLS everywhere, input validation server-side,
  authentication and authorization, rate limiting, logging/monitoring.
- `docs/06-security.md` is the core document: threat model (assets, attackers, threats, e.g. STRIDE), mitigations
  per threat mapped to the concrete service configuration, residual risks, and references (e.g. OWASP Top 10).
- Show security measures working in the PoC, not only on paper.

## Minimal functional requirements
- Data entry with validation
- Data transformation
- Result presentation
- Use case/functionality completely free to choose (e.g. rental-comparison clone, office-space rental, simple SaaS,
  online courses, AI, chat room, feedback platform, map routing, auto resource deployment, geo-coordinate API,
  todo app, photo gallery)

## Layout

| path | what |
|---|---|
| `src/web/` | React/Vite frontend (Cloudflare Pages); security headers generated in `vite.config.ts` |
| `infra/supabase/` | Supabase CLI workdir: `config.jsonc`, `migrations/` (schema, RLS, business rules), `seed.sql`, `functions/` |
| `infra/scripts/` | operator SQL (e.g. promote an admin), run only as postgres |
| `tests/security/` | automated security tests (`tests/run-local.sh`, local stack only), IDs `SEC-xx` referenced by doc 06 |
| `.github/workflows/` | CI: build, audit, secret scan, security tests on a throwaway local stack; no cloud secrets |
| `docs/` | the graded documentation, one file per required section (01–07) |
| `history/log.md` | dated work log, newest first |
| `history/decisions.md` | decisions with alternatives and reason (feeds docs 01–03) |
| `task.md` | task list and status |
| `assignment/` | course assignment text, local only |

## Documentation sections (`docs/`)
1. Software architecture
2. Deployment options
3. Cloud services used: description, reason for selection
4. Cost structure at different usage levels (per service)
5. Configuration of used cloud services
6. Security considerations
7. Literature & AI prompt index: log every AI prompt that shaped code or docs here

## Rules
- **This repo is PUBLIC** (github.com/JustWantCookies/CIS). Nothing that is in any way critical goes into it: no
  secrets, keys, tokens, passwords, `.env`, tfstate, account/subscription/project IDs, internal URLs or endpoints,
  personal data (names, emails, addresses), real user data, or the course assignment text. Use `.env.example` /
  `*.tfvars.example` with placeholders. When in doubt, leave it out and ask.
- Keep the PoC small and free-tier where possible; note the real cost figures in `docs/04-costs.md`.
- Record decisions in `history/decisions.md` when made, and a line in `history/log.md` per work session.
- Local dev: `supabase start --workdir infra`, `npm --prefix src/web run dev`, tests `tests/run-local.sh`. Local env files
  (`infra/supabase/.env`, `src/web/.env.local`) are gitignored and hold only local/test values.
- Run `tests/run-local.sh` and `supabase issues --workdir infra --type security` after every schema or function change.
