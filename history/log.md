# Work log

Dated entries, newest first: what was done, by whom, open points.

## 2026-12-12
- `SETUP.md` added: step-by-step hosted setup (Cloudflare Pages + Turnstile, Supabase project, CLI deploy,
  dashboard-only settings, first admin, smoke test, troubleshooting); root `.env.example` with placeholders.
- Docs 01–07 written from code, tests and decisions: architecture (Mermaid diagrams), deployment options + CLI
  procedure, services with security reasoning, costs at 4 usage levels (prices read 2026-12-12), configuration incl.
  hosted checklist, security (STRIDE, OWASP mapping, SEC test table, review findings, residual risks), literature +
  AI prompt index. Open: hosted deployment, then fill in demo URL check and header scan (doc 06 § 6.8).
- Use case set: car rental comparison (mock, fictional brand); platform Supabase.
- CLAUDE.md: security bar raised ("very secure"), use case and rules added.
- task.md: requirement-to-deliverable map, functional rules, task plan.
- Decided: Cloudflare Pages + Turnstile (Supabase cannot host HTML), 2-car rule = overlapping in time, phone
  verification with mocked SMS, brand name DefinitelyMietwagenAndNotAUebungsproject.com.
- Decided: admin role + MFA, email confirmation mocked like SMS, manual CLI deploy, minimal functional tests but
  full security tests. Planning complete; next: scaffold.
- Implementation (local): Supabase config hardened, 3 migrations (schema/RLS, business rules, verification), seed,
  Edge Functions send-code + delete-account, React frontend (search, booking, account, mock inbox, MFA, admin),
  security test suite 29/29 passing, CI workflow. Next: hosted Supabase + Cloudflare setup, deploy, docs 01–07.
- Security review + fixes: rate limits now count failed calls (rollback bug), phone-taken oracle removed,
  PUBLIC EXECUTE on public functions removed (default-privileges no-op), deletion cancels future bookings,
  admin role read from DB + TOTP required before promotion, delete-account needs recent sign-in, pg_graphql
  dropped. New tests SEC-08/26/33/34/46, SEC-20/21/45 changed: 34/34 passing. Residual risks recorded in
  decisions.md. Open (low): HMAC code hash, cleanup jobs, pinning actions by SHA, deno.lock, prod-URL build guard.
