# 2. Deployment options

## 2.1 Overview

| Part | Deployed to | How |
|---|---|---|
| Database schema, RLS, business rules, seed | Supabase Cloud project, region EU (Frankfurt) | `supabase db push` (SQL migrations from `infra/supabase/migrations/`) |
| Auth / API settings | Same project | `supabase config push` from `infra/supabase/config.jsonc` + a short dashboard checklist (§ 2.3) |
| Edge Functions | Same project | `supabase functions deploy` |
| Frontend (static SPA + headers) | Cloudflare Pages | `npm run build` → `wrangler pages deploy` |
| Bot protection | Cloudflare Turnstile widget | Created once in the Cloudflare dashboard; secret stored in Supabase Auth |

Everything that defines behaviour is code in the repository: schema, policies, functions, configuration and headers.
A new environment can therefore be rebuilt from the repository and reviewed in a pull request.

**Status (2026-12-12):** the full stack runs locally and in CI (Supabase CLI + Docker). The hosted Supabase and
Cloudflare projects still have to be created with the course accounts (`task.md`, section 2). The steps below are the
procedure for that; the click-by-click version with placeholders, dashboard settings, smoke test and
troubleshooting is [`SETUP.md`](../SETUP.md).

## 2.2 Environments

| Environment | Purpose | Backend | Frontend | Secrets |
|---|---|---|---|---|
| **Local** | Development, security tests | `supabase start --workdir infra` (Docker containers on `127.0.0.1`) | `npm --prefix src/web run dev` (Vite, `127.0.0.1:5173`) | Local dummy keys from `supabase status`; Turnstile public test keys |
| **CI** (GitHub Actions) | Checks on every push / pull request | Throwaway local stack on the runner | `npm run build` | None. Only Cloudflare's documented always-pass Turnstile test secret |
| **Hosted PoC** | Demo for the course | Supabase Cloud, free plan, EU (Frankfurt) | Cloudflare Pages (`*.pages.dev`) | Scoped tokens in the developer's local, gitignored `.env` |

## 2.3 Chosen option: managed services, manual deployment from the CLI

### Prerequisites (once)

1. **Supabase:** create a project in region *Central EU (Frankfurt)* with a strong database password (kept in a
   password manager). Create a personal access token for the CLI.
2. **Cloudflare:**
   - Create a Pages project and an API token scoped to *Cloudflare Pages: Edit* only.
   - Create a Turnstile widget (mode *Managed*), limited to the Pages hostname.
3. **Local `.env`:** put the values into the gitignored `.env` (never into the repository):
   `SUPABASE_ACCESS_TOKEN`, `SUPABASE_AUTH_CAPTCHA_SECRET`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`.

### Backend

```bash
supabase link --workdir infra --project-ref <project-ref>
supabase db push --workdir infra --include-seed          # migrations + fictional inventory
supabase config push --workdir infra                     # Auth/API settings from config.jsonc
supabase secrets set --workdir infra ALLOWED_ORIGIN=https://<project>.pages.dev
supabase functions deploy send-code --workdir infra
supabase functions deploy delete-account --workdir infra
supabase issues --workdir infra --type security           # Security Advisor on the hosted project
```

In the Supabase dashboard, check the settings that `config.jsonc` does not cover. The checklist is in
[doc 05](05-configuration.md#53-hosted-only-settings-checklist):

- Site URL and redirect URLs set to the Pages domain
- Network restrictions and SSL enforcement for direct database connections
- Data API exposes only `public`

### Frontend

```bash
cd src/web
VITE_SUPABASE_URL=https://<project-ref>.supabase.co \
VITE_SUPABASE_PUBLISHABLE_KEY=<publishable key> \
VITE_TURNSTILE_SITE_KEY=<site key> npm run build      # also writes dist/_headers with the CSP
npx wrangler pages deploy dist --project-name <project>
curl -sI https://<project>.pages.dev | grep -iE 'content-security|strict-transport|x-content|referrer|frame'
```

The build bakes the Supabase project URL into the CSP (`connect-src`). Only public values end up in the bundle:

- the project URL
- the publishable key
- the Turnstile site key

### First admin

1. Sign up in the app.
2. Enrol an authenticator app on the Account page.
3. In the dashboard SQL editor, run `infra/scripts/make-admin.sql` with the account's email address. The script
   refuses accounts without a verified TOTP factor.

### Rollback

- **Frontend:** Cloudflare Pages keeps every deployment and can roll back with one click.
- **Database:** for schema problems, add a new forward migration. Do not edit deployed migrations.
- **Backups:** the free plan has no backups, which is acceptable for a mock; see doc 04 for the paid backup and PITR
  options.

### Why manual CLI deployment

| | Manual CLI (chosen) | Continuous deployment from GitHub Actions |
|---|---|---|
| Cloud secrets in GitHub | None: the public repo and CI hold no tokens | Deploy tokens stored as GitHub secrets |
| Attack surface | Developer laptop (scoped tokens in a gitignored `.env`) | CI supply chain: a compromised action or workflow could deploy or read secrets |
| Reproducibility | Documented commands (above) | Fully automatic |
| Effort for a PoC | Low | Medium: needs environments, approvals, OIDC or secrets |

For a PoC with a public repository, keeping every cloud credential out of GitHub was the stronger security argument.
CI still runs every check (doc 05, § 5.6).

**Production option:** GitHub Actions with a protected `production` environment (required reviewers, deployment
only from `main`), short-lived tokens, and a separate Supabase project for staging.

### Operational notes

- Free Supabase projects pause after one week without activity. Wake the project before a demo.
- Free projects have no backups and a 500 MB database. Both are enough for mock data.

## 2.4 Alternatives considered

| Option | Description | Security pros | Security cons | Verdict |
|---|---|---|---|---|
| **Supabase Cloud + Cloudflare Pages** (chosen) | Managed backend + static hosting at the edge | Provider patches OS, Postgres and gateway; TLS everywhere; RLS-centred model; no server of our own | Shared responsibility: we depend on the provider's controls; some hardening needs a paid plan (doc 04) | Best fit for a small, secure PoC |
| **Self-hosted Supabase** (Docker Compose on a VM) | The same open-source stack (Postgres, PostgREST, GoTrue, Kong, edge runtime) on our own VM | Full control of network, logs and data location | We must patch, harden, back up and monitor everything: OS, Docker, TLS, firewall, secrets rotation. More attack surface and more room for mistakes | Valid for data-sovereignty needs, too much operational risk for a PoC |
| **Local only** (`supabase start`) | Docker stack on a laptop | Nothing exposed to the internet | Not a cloud deployment; no real TLS or headers | Used for development and CI only |
| **Other frontend hosts** (Vercel, Netlify) | Static hosting with custom headers | Similar header and TLS support | No functional gain; Turnstile and Pages from one provider keep the setup small | Equivalent alternative |
| **GitHub Pages** | Static hosting from the repo | Simple | No custom response headers, so no CSP or HSTS headers (only `<meta>` CSP without `frame-ancestors`) | Rejected |
| **Supabase only** (serve the SPA from Storage or Edge Functions) | Single provider | Fewer providers | Supabase deliberately serves HTML as `text/plain` and does not allow custom headers; it is not a website host | Not possible |
| **Hyperscaler** (AWS: Cognito, API Gateway, Lambda, RDS/DynamoDB, CloudFront, WAF) | Many single services | Fine-grained IAM, WAF, enterprise features | Many more components to configure securely (IAM policies, VPC, KMS); authorization in application code instead of RLS | Too large for the PoC scope; discussed in doc 03 |
