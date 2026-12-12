# 4. Cost structure at different usage levels

Prices are list prices in USD, taken from the providers' pricing pages on **2026-12-12** (sources at the end). They
exclude VAT and can change, so check the live pages before relying on them.

## 4.1 Price model per service

### Supabase (billed per organisation; compute per project)

| Item | Free | Pro ($25 / month base) |
|---|---|---|
| Monthly active users (Auth) | 50,000 | 100,000 included, then $0.00325 per MAU |
| Database size / disk | 500 MB per project | 8 GB included, then $0.125 per GB |
| Egress | 5 GB | 250 GB included, then $0.09 per GB |
| Edge Function invocations | 500,000 | 2 million included, then $2 per million |
| Compute | Shared, free | $10 / month credit = one *Micro* instance included |
| Backups / PITR | none | daily backups (7 days); point-in-time recovery add-on $100 / month per 7 days retention |
| Log retention | 1 day | 7 days |
| Security features | – | leaked-password protection, session timeouts, single session per user |
| Projects / pausing | max. 2 active projects; paused after 1 week of inactivity | not paused |
| Spend cap | – | on by default (blocks overage charges instead of billing them) |

Compute add-ons per project and month: Micro $10, Small $15, Medium $60, Large $110 (2 dedicated vCPUs), XL $210
(4 dedicated vCPUs). The Team plan costs $599 / month and has the same usage allowances as Pro. It adds longer log
retention (28 days), 14 days of backups and compliance features.

### Cloudflare

| Item | Price |
|---|---|
| Pages (Free) | $0: unlimited static requests and bandwidth, 500 builds / month, 1 concurrent build, 100 custom domains per project |
| Turnstile (Free) | $0: unlimited challenges, up to 20 widgets, 10 hostnames per widget |

### GitHub

Public repository and standard GitHub-hosted Actions runners: $0.

## 4.2 Assumptions for the usage levels

The site is a comparison portal: mostly reads (search), a few writes (bookings), and one-off verification at sign-up.
Per monthly active user (MAU), we assume:

- About 30 API requests (searches, bookings page, account) and about 5 MB of **Supabase** egress (JSON responses,
  Auth). Search results are capped at 100 rows, admin lists at 500 and generic queries at 200 (`max_rows`).
- The static frontend (≈ 200 KB of JS and CSS) is served by **Cloudflare**, so it does not count as Supabase egress.
- About 3 Edge Function invocations (sending verification codes, rare account deletion).
- Data is tiny: a booking row is under 1 KB, so even 1 million bookings stay well under 1 GB.

## 4.3 Monthly cost per level

| | **PoC / demo** | **Small** | **Medium** | **Large** |
|---|---|---|---|---|
| Monthly active users | < 50 | 1,000 | 50,000 | 500,000 |
| Supabase plan | Free | Pro | Pro | Pro |
| Plan base | $0 | $25 | $25 | $25 |
| Compute (minus $10 credit) | shared, $0 | Micro, $0 | Medium $60 − $10 = **$50** | Large $110 − $10 = **$100** |
| MAU overage | – | – | – (≤ 100,000) | 400,000 × $0.00325 = **$1,300** |
| Egress | ≈ 0.1 GB | ≈ 5 GB (incl.) | ≈ 250 GB (incl.) | ≈ 2,500 GB → 2,250 GB × $0.09 = **$202.50** |
| Edge Function invocations | ≈ 100 | ≈ 3,000 (incl.) | ≈ 150,000 (incl.) | ≈ 1.5 million (incl.) |
| Disk | < 50 MB | < 1 GB (incl.) | < 8 GB (incl.) | < 8 GB (incl.) |
| Point-in-time recovery (recommended for real bookings) | – | optional | $100 | $100 |
| Cloudflare Pages + Turnstile | $0 | $0 | $0 | $0 |
| GitHub (public repo, CI) | $0 | $0 | $0 | $0 |
| **Total per month** | **$0** | **$25** | **$75** (+ $100 with PITR) | **$1,727.50** (incl. PITR) |

### Reading the table

- **PoC:** completely free. The trade-offs are acceptable for a demo but not for real users: the project pauses
  after a week of inactivity, there are no backups, logs are kept for 1 day, and there is no leaked-password check
  and no session timeout.
- **Small:** the free plan could carry 1,000 users technically. Pro is still the first paid step as soon as real
  users are involved, because it adds backups, no pausing, leaked-password protection and session timeouts. Several
  hardening measures in doc 06 depend on it.
- **Medium:** compute becomes the main cost. Average load is low (≈ 1.5 million requests per month ≈ 0.6 requests
  per second), but a Medium instance leaves headroom for peaks such as holiday seasons.
- **Large:** the per-MAU Auth price dominates at about 75 % of the bill. Egress is the second driver. At this level,
  three options are worth comparing:
  - the Team plan ($599 base instead of $25) for compliance, 28-day logs and 14-day backups
  - read caching of the public search results at the CDN
  - an Enterprise agreement

## 4.4 Costs not in the PoC (production)

| Item | Why it appears in production | Cost driver |
|---|---|---|
| SMS delivery for phone verification | The mock inbox is replaced by a real SMS provider | Per message and country; about 1–2 messages per sign-up. At the Large level this is likely the largest variable cost. Get provider quotes |
| Email delivery (SMTP provider) | Real email verification, password reset, email change | Per email; usually a free tier, then a small per-email price |
| Custom domain | Production brand instead of `*.pages.dev` | Domain registration per year |
| Payment / deposit at booking | Counter-measure against inventory hoarding (doc 06) | Transaction fees of the payment provider |
| Optional Cloudflare WAF / rate limiting rules on a custom domain | Extra edge protection | Cloudflare paid plan |

## 4.5 Cost-related security notes

- **Denial of wallet:** usage-based billing turns abuse into cost. Several measures help:
  - Pro's spend cap (on by default) blocks overage charges.
  - Turnstile and Auth rate limits stop mass sign-ups, which would otherwise drive the MAU charge.
  - Database rate limits on code sending, verification and booking limit expensive calls per user.
- The public search (`search_offers`) is not rate limited per caller. It is cheap (indexed, at most 100 rows), but
  heavy scraping would add egress. This is a residual risk in doc 06. A CDN cache or edge rate limit would be the
  fix at scale.

## Sources

- Supabase pricing: <https://supabase.com/pricing>
- Supabase compute and disk: <https://supabase.com/docs/guides/platform/compute-and-disk>
- Supabase Edge Functions pricing: <https://supabase.com/docs/guides/functions/pricing>
- Supabase egress: <https://supabase.com/docs/guides/platform/manage-your-usage/egress>
- Cloudflare Pages limits: <https://developers.cloudflare.com/pages/platform/limits/>
- Cloudflare Turnstile plans: <https://developers.cloudflare.com/turnstile/plans/>
