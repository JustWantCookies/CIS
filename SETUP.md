# Setup: running the PoC on Supabase and Cloudflare

Step-by-step guide to get **DefinitelyMietwagenAndNotAUebungsproject.com** running on a hosted Supabase project and
Cloudflare Pages. It is the practical version of [doc 02 § 2.3](docs/02-deployment.md#23-chosen-option-managed-services-manual-deployment-from-the-cli);
the reasons behind each setting are in [doc 05](docs/05-configuration.md).

Time needed: about 30–45 minutes. Cost: $0 (both free plans).

Throughout this guide, replace the placeholders:

| Placeholder | Example | Where it comes from |
|---|---|---|
| `<project-ref>` | `abcdefghijklmnopqrst` | Supabase → Project Settings → General → Project ID |
| `<pages-project>` | `mietwagen-poc` | Name you choose for the Cloudflare Pages project |
| `<pages-url>` | `https://mietwagen-poc.pages.dev` | Shown by Cloudflare after the first deploy |

> **Public repository.** Keys, tokens, the project ref and URLs of the real deployment go only into the gitignored
> `.env` / `src/web/.env.production.local` on your machine, never into a commit.

---

## 0. Prerequisites (on your machine)

| Tool | Check | Notes |
|---|---|---|
| Git, Node.js ≥ 20, npm | `node -v` | |
| Supabase CLI | `supabase --version` | macOS: `brew install supabase/tap/supabase` |
| Docker | `docker info` | Only needed for the local stack and tests, not for the hosted deploy |
| Wrangler (Cloudflare CLI) | `npx wrangler@4 --version` | Run through `npx`, no global install needed |

Accounts: a Supabase account and a Cloudflare account (both free). Turn on 2FA on both accounts.

Clone the repo and install the frontend dependencies:

```bash
git clone https://github.com/JustWantCookies/CIS.git
```

```bash
cd CIS && npm --prefix src/web ci
```

Create your local secrets file from the template (it is gitignored):

```bash
cp .env.example .env
```

Optional but recommended: run the stack and security tests locally once first (needs Docker), so you know the code
works before you deploy:

```bash
supabase start --workdir infra && tests/run-local.sh
```

---

## 1. Cloudflare, part 1: Pages project and Turnstile widget

The Pages URL is needed by both Turnstile and Supabase, so create it first.

### 1.1 Pages project

1. Cloudflare dashboard → **Workers & Pages** → **Create** → **Pages** → **Upload assets** (direct upload, *not*
   "Connect to Git": we deploy from the CLI, Cloudflare gets no access to GitHub).
2. Project name: `<pages-project>`. Skip the upload for now (or create it from the CLI:
   `npx wrangler@4 pages project create <pages-project> --production-branch main`).
3. Note the URL `<pages-url>` (`https://<pages-project>.pages.dev`).

### 1.2 API token for Wrangler (least privilege)

1. **My Profile** → **API Tokens** → **Create Token** → **Create Custom Token**.
2. Permissions: **Account → Cloudflare Pages → Edit**. Nothing else.
3. Account resources: only your account. Optional: a TTL (e.g. end of semester) and an IP filter.
4. Put the token into `.env` as `CLOUDFLARE_API_TOKEN`, and your **Account ID** (dashboard sidebar / Workers & Pages
   overview) as `CLOUDFLARE_ACCOUNT_ID`.

### 1.3 Turnstile widget

1. Cloudflare dashboard → **Turnstile** → **Add widget**.
2. Name: anything, e.g. `mietwagen-poc`. **Hostname:** `<pages-project>.pages.dev` (only this one).
3. Widget mode: **Managed**. Pre-clearance: no.
4. Copy the two keys:
   - **Site key** (public, goes into the frontend build) → keep for step 4.
   - **Secret key** (secret, goes to Supabase Auth only) → put into `.env` as `SUPABASE_AUTH_CAPTCHA_SECRET`.

---

## 2. Supabase: project

1. Supabase dashboard → **New project**.
   - Region: **Central EU (Frankfurt)** (GDPR, see doc 03).
   - Database password: generate a strong one and keep it in your password manager (the CLI asks for it once in
     step 3.1).
   - Plan: Free.
2. Wait until the project is ready. Note `<project-ref>`.
3. **Account** (top right) → **Access Tokens** → **Generate new token**. Put it into `.env` as `SUPABASE_ACCESS_TOKEN`.
4. **Project Settings → API Keys**: copy the **publishable key** (`sb_publishable_…`) for step 4.
   Do **not** copy the secret / `service_role` key anywhere: nothing in this project needs it outside Supabase
   (Edge Functions get it automatically on the server).

---

## 3. Supabase: deploy backend from the CLI

Load the secrets into the current shell (they stay out of your shell history and the repo):

```bash
set -a; source .env; set +a
```

### 3.1 Link and push the database

```bash
supabase link --workdir infra --project-ref <project-ref>
```

```bash
supabase db push --workdir infra --include-seed
```

This runs all migrations in `infra/supabase/migrations/` (schema, RLS policies, business rules, verification, grants)
and loads the fictional inventory from `seed.sql`. Use `--include-seed` only on this first push.

### 3.2 Push the Auth / API configuration

`config.jsonc` holds the Auth settings (email/password sign-in, own verification flow instead of Supabase's email
confirmation, TOTP MFA, password rules, rate limits, Turnstile captcha, exposed schemas). Preview, then apply:

```bash
supabase config diff --workdir infra
```

```bash
supabase config push --workdir infra
```

The Turnstile secret is read from `SUPABASE_AUTH_CAPTCHA_SECRET` in your shell. Make sure step 3 loaded the **real**
secret from `.env`: `infra/supabase/.env` holds only Cloudflare's always-pass test secret for local development.

> `config.jsonc` contains the **local** Site URL (`http://127.0.0.1:5173`). Step 3.4 replaces it in the dashboard.
> Every later `config push` resets it, so repeat step 3.4 after each push.

### 3.3 Edge Functions and their secret

```bash
supabase secrets set --workdir infra ALLOWED_ORIGIN=<pages-url>
```

```bash
supabase functions deploy send-code --workdir infra
```

```bash
supabase functions deploy delete-account --workdir infra
```

`ALLOWED_ORIGIN` is the only origin the functions answer CORS requests for. Use the exact URL without a trailing
slash. Preview deployments (`<hash>.<pages-project>.pages.dev`) are therefore not allowed to call the functions, by
design.

### 3.4 Dashboard settings that the CLI does not set

Work through this list in the Supabase dashboard (same list as
[doc 05 § 5.3](docs/05-configuration.md#53-hosted-only-settings-checklist)):

| Where | Set to |
|---|---|
| Authentication → URL Configuration → Site URL | `<pages-url>` |
| Authentication → URL Configuration → Redirect URLs | `<pages-url>` only (remove the `127.0.0.1` / `localhost` entries) |
| Authentication → Attack Protection → Captcha | Enabled, provider **Turnstile**, secret set (check that step 3.2 did this) |
| Authentication → Sign In / Providers → Email | Enabled, **Confirm email: off** (our own verification flow replaces it) |
| Authentication → Multi-Factor → TOTP | Enabled |
| Database → Settings → SSL Configuration | **Enforce SSL on incoming connections: on** |
| Database → Settings → Network Restrictions | Restrict direct Postgres access to your IP (the app itself only uses the HTTPS API) |
| Project Settings → Data API → Exposed schemas | `public` only |
| Pro plan only (optional) | Leaked password protection on; session timebox 24 h / inactivity 2 h; spend cap on |

### 3.5 Security check on the hosted project

```bash
supabase issues --workdir infra --type security
```

Expected: no warnings. Two *info* notes for `private.*` tables (RLS on, no policies) are intended: those tables are
not reachable through the API at all.

---

## 4. Cloudflare, part 2: build and deploy the frontend

Create `src/web/.env.production.local` (gitignored by the `.env.*` rule) with the **public** values:

```bash
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=<publishable key from step 2.4>
VITE_TURNSTILE_SITE_KEY=<turnstile site key from step 1.3>
```

These three values end up in the public JavaScript bundle by design. Never put a secret key here.

Build and deploy:

```bash
npm --prefix src/web run build
```

```bash
npx wrangler@4 pages deploy src/web/dist --project-name <pages-project> --branch main
```

The build type-checks the code and writes `dist/_headers` with the security headers (CSP, HSTS,
`X-Content-Type-Options`, `frame-ancestors`, `Referrer-Policy`, `Permissions-Policy`). The CSP `connect-src` is
built from `VITE_SUPABASE_URL`, so rebuild whenever the Supabase project changes.

Check that the headers are served:

```bash
curl -sI <pages-url> | grep -iE 'content-security|strict-transport|x-content|referrer|frame|permissions'
```

---

## 5. First admin account

The admin role lives in `app_metadata` and can only be set by the database owner, never through the app.

1. Open `<pages-url>`, sign up, and verify email and phone through the in-app mock inbox.
2. On the **Account** page, set up an authenticator app (TOTP) and confirm it with a code.
3. Supabase dashboard → **SQL Editor**: paste `infra/scripts/make-admin.sql`, replace `<admin-email>` with the
   account's email **in the editor only** (do not save it back to the repo), and run it. The script refuses accounts
   without a verified TOTP factor.
4. Sign out and in again (the new role is in the next token), then enter the TOTP code. The admin UI requires `aal2`.

To remove the role: `infra/scripts/remove-admin.sql` the same way.

---

## 6. Smoke test on the hosted site

| # | Do | Expected |
|---|---|---|
| 1 | Open `<pages-url>` | Search page with the fictional providers and cars; Turnstile widget on sign-up / login |
| 2 | Sign up a new user, try to book | Booking is refused until email and phone are verified |
| 3 | Send codes, read them in the mock inbox, verify | Both marked verified; booking works |
| 4 | Book three cars for overlapping dates | The third booking is refused (max. two at the same time) |
| 5 | Sign up a second user with the same phone number | Verification of that phone fails with a neutral message (no enumeration) |
| 6 | Admin: open the admin UI without TOTP | Refused; after TOTP (`aal2`) inventory and all bookings are visible |
| 7 | `curl -sI <pages-url>` | All security headers present (step 4) |

The automated evidence (SEC-01 … SEC-46) runs only against the local stack: `tests/run-local.sh` refuses non-local URLs
on purpose, so it never creates test users or load on the hosted project.

---

## 7. Updating, pausing, removing

| Task | How |
|---|---|
| New migration | Add a file in `infra/supabase/migrations/`, run `tests/run-local.sh` locally, then `supabase db push --workdir infra` |
| Changed function | `supabase functions deploy <name> --workdir infra` |
| Changed `config.jsonc` | `supabase config diff` → `config push` → redo step 3.4 |
| Frontend change | Step 4 (build + `wrangler pages deploy`) |
| Roll back frontend | Cloudflare → Pages project → Deployments → older deployment → **Rollback** |
| Project paused | Free Supabase projects pause after 7 days without traffic: dashboard → **Restore project** before a demo |
| Tear down | Delete the Supabase project, the Pages project and the Turnstile widget; revoke both API tokens; delete `.env` |

---

## 8. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Browser console: CORS error on `functions/v1/send-code` | `ALLOWED_ORIGIN` does not match the page origin exactly (trailing slash, preview URL) | Step 3.3 with the exact `<pages-url>`, redeploy not needed |
| Sign-up fails with "captcha verification process failed" | Turnstile secret missing/wrong in Supabase, or hostname not in the widget | Step 1.3 hostname, step 3.2 with the real secret (check `config diff`) |
| Turnstile widget does not appear | Site key wrong or not built in | Check `src/web/.env.production.local`, rebuild (step 4) |
| Console: CSP blocks the request to `*.supabase.co` | Built with a different `VITE_SUPABASE_URL` | Fix the env file, rebuild and redeploy |
| `wrangler` asks to log in | `.env` not loaded in this shell | `set -a; source .env; set +a` |
| Booking always refused | Email or phone not verified yet | Account page → verify both via the mock inbox |
| Admin UI says MFA required | Session is `aal1` | Sign out, sign in, enter TOTP code |
| `db push` fails on the first migration | Project not empty (e.g. created tables in the dashboard) | Use a fresh project; the migrations own the whole schema |
