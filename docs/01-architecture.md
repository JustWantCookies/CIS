# 1. Software architecture

**DefinitelyMietwagenAndNotAUebungsproject.com** is a proof of concept for a car rental comparison and booking site.
The brand, the providers and the inventory are fictional. Users compare offers from several mock rental providers,
book a car and manage their bookings. An admin maintains the inventory.

The PoC uses five cloud services from two providers:

- **Supabase:** Auth, Postgres with Row Level Security, Edge Functions.
- **Cloudflare:** Pages, Turnstile.

Supabase runs in the EU (Frankfurt). Security is the main design driver (see [doc 06](06-security.md)). The guiding
rule is *never trust the client*: every rule is enforced in the database or on the server. The frontend only mirrors
the rules so users get fast feedback.

## 1.1 Component overview

```mermaid
flowchart LR
  subgraph Client["Browser (untrusted)"]
    SPA["React/Vite SPA<br/>zod validation (usability only)"]
  end

  subgraph CF["Cloudflare"]
    Pages["Pages<br/>static files + security headers (_headers)"]
    TS["Turnstile<br/>bot protection"]
  end

  subgraph SB["Supabase (EU, Frankfurt)"]
    GW["API gateway (HTTPS)"]
    Auth["Auth<br/>password, TOTP MFA, JWT"]
    REST["Data API (PostgREST)<br/>runs as the caller's role"]
    EF["Edge Functions (Deno)<br/>send-code, delete-account"]
    DB[("Postgres<br/>RLS, constraints,<br/>business-rule functions")]
  end

  SPA -- "load app" --> Pages
  SPA -- "challenge" --> TS
  SPA -- "sign-up / sign-in + Turnstile token" --> GW
  SPA -- "table reads / RPC with user JWT" --> GW
  SPA -- "Edge Function calls with user JWT" --> GW
  GW --> Auth
  GW --> REST
  GW --> EF
  Auth -- "siteverify" --> TS
  Auth --> DB
  REST -- "role anon / authenticated" --> DB
  EF -- "service role, narrow grants" --> DB
  EF -- "Auth admin API (delete user)" --> Auth
```

| Component | Runs where | Responsibility |
|---|---|---|
| SPA (`src/web/`) | Browser, served by Cloudflare Pages | UI, client-side validation with zod (usability only), holds the user's session |
| Cloudflare Pages | Cloudflare edge network | Serves the static build over HTTPS, adds the security headers from `dist/_headers` |
| Cloudflare Turnstile | Cloudflare | Bot challenge. Supabase Auth checks the token server-side (captcha config) |
| Supabase Auth | Supabase | Accounts, passwords, TOTP MFA, short-lived JWTs (15 min), rotating refresh tokens |
| Data API (PostgREST) | Supabase | Turns HTTP calls into SQL that runs as `anon` or `authenticated`, so RLS and grants always apply |
| Postgres (`infra/supabase/migrations/`) | Supabase | Data, constraints, RLS policies and business rules as functions (`book_car` etc.) |
| Edge Functions (`infra/supabase/functions/`) | Supabase (Deno) | The two tasks that need server secrets: issuing verification codes (`send-code`) and deleting an Auth account (`delete-account`) |

### Why the business logic sits in the database

Bookings, verification and inventory rules are Postgres functions behind Row Level Security. They are not code in an
application server. The reason is security: a rule enforced in the database holds no matter which path a request
takes (frontend, direct REST call, RPC, an Edge Function). A booking Edge Function was considered and dropped,
because a direct RPC call would have bypassed it (see `history/decisions.md`).

Edge Functions are used only where a secret is needed:

- **Service role:** only `send-code` and `delete-account` use it, and it has almost no table privileges.
- **SMS/email provider keys:** in production, `send-code` would hold these.

## 1.2 Data model

```mermaid
erDiagram
  AUTH_USERS ||--|| PROFILES : "1:1 (trigger)"
  AUTH_USERS ||--o{ MOCK_INBOX : receives
  AUTH_USERS ||--o{ VERIFICATION_CODES : "private"
  PROFILES |o--o{ BOOKINGS : "user_id (set null on delete)"
  PROVIDERS ||--o{ CARS : owns
  CARS ||--o{ BOOKINGS : "booked in"

  PROFILES {
    uuid id PK
    text display_name "1-60 chars, no < > or control chars"
    text phone "E.164, UNIQUE, set only after verification"
    bool phone_verified
    bool email_verified
  }
  PROVIDERS {
    uuid id PK
    text name UK
    numeric rating "1-5"
    int service_fee_cents "0-10000"
    bool active
  }
  CARS {
    uuid id PK
    uuid provider_id FK
    text model
    text category "allow-list"
    text location "allow-list (5 cities)"
    int daily_price_cents "1000-100000"
    bool active
  }
  BOOKINGS {
    uuid id PK
    uuid user_id FK
    uuid car_id FK
    daterange period "half-open [pickup, return)"
    int total_price_cents "computed by server"
    text status "confirmed | cancelled"
  }
  MOCK_INBOX {
    bigint id PK
    uuid user_id FK
    text channel "email | phone"
    text body
  }
  VERIFICATION_CODES {
    uuid user_id PK
    text channel PK
    text code_hash "SHA-256, never the code"
    timestamptz expires_at "10 min"
    int attempts "max 5"
  }
```

Two internal tables live in the schema `private`, which the Data API does not expose:

- `private.verification_codes`
- `private.rate_limits`

`public.audit_log` records admin changes, booking state changes and verification events. It stores pseudonymous user
ids only, no email addresses or phone numbers.

Constraints that carry business rules:

| Rule | Database mechanism |
|---|---|
| A car is never double-booked | Exclusion constraint `no_double_booking`: `exclude using gist (car_id with =, period with &&) where status = 'confirmed'` |
| Phone numbers are unique | `UNIQUE (phone)` + E.164 format `CHECK`; numbers are normalised before the check |
| Valid dates and prices | `CHECK` on period (finite, not empty), prices and seats; `assert_rental_dates()` (end after start, at most 30 days) |
| Only allowed values | `CHECK ... in (...)` allow-lists for category, location, transmission, fuel, status |
| No HTML in free text | `CHECK (... !~ '[[:cntrl:]<>]')` on names and models |

## 1.3 How the minimal requirements are met

### Data entry with validation

Every input is validated three times:

1. **In the browser** with zod schemas (`src/web/src/lib/validation.ts`), for usability.
2. **On the server:** zod schemas in the Edge Functions, and parameter checks in the database functions.
3. **By the database** itself: constraints, allow-lists, `CHECK`s and column grants.

| Entry | Where | Validation |
|---|---|---|
| Sign-up / sign-in | Login page → Supabase Auth | Email format; password ≥ 12 chars with upper/lower case and a digit (Auth config); Turnstile token |
| Phone number | Account page → `send-code` | Country allow-list, parsed and normalised to E.164 with libphonenumber, unique |
| Verification code | Account page → `verify_code()` | 6 digits, hash comparison, expiry, max. 5 attempts, rate limit |
| Search | Search page → `search_offers()` | Location/category allow-list, dates (from today, up to one year ahead, ≤ 30 days) |
| Booking | Search page → `book_car()` | Signed in, email + phone verified, dates, car active, two-car rule, no double booking |
| New car (admin) | Admin page → `cars` table | Admin role + MFA (RLS), column grants, `CHECK` constraints |

### Data transformation

- **Offer comparison:** `search_offers()` joins cars with their providers. It filters out cars that already have an
  overlapping confirmed booking (a range-overlap check on `daterange`). For each car it computes
  `total = days × daily price + provider service fee`. Results are sorted cheapest first, then by provider rating.
- **Phone normalisation:** a national number such as `0664 …` with country `AT` becomes `+43664…` (E.164) before
  the uniqueness check.
- **Booking:** the server computes the price again from current data. A price sent by the client is never used,
  and there is not even a parameter for it.
- **Two-car rule:** for a new booking, the rule checks whether any day of the new period is already covered by two
  of the user's confirmed bookings: `b1 ∩ b2 ∩ new ≠ ∅`.

### Result presentation

- Comparison table with the cheapest offer highlighted.
- Booking confirmation.
- "My bookings" with a cancel button.
- Account page with verification status and the mock inbox.
- Admin overview of all bookings, with display names only and no contact data, and the inventory.

## 1.4 Key flows

### Booking (race-safe)

```mermaid
sequenceDiagram
  actor U as User (browser)
  participant API as Supabase Data API
  participant F as book_car() in Postgres
  participant T as Tables (profiles, cars, bookings)

  U->>API: POST /rest/v1/rpc/book_car {car_id, start, end} + JWT
  API->>F: call as role "authenticated" (auth.uid() from JWT)
  F->>F: signed in? else 401
  F->>T: rate limit counter (20 / hour, failures count too)
  F->>T: SELECT profile FOR UPDATE (serialises all bookings of this user)
  F->>F: email and phone verified? dates valid?
  F->>T: SELECT car + provider FOR UPDATE (active?)
  F->>T: two-car check on the user's confirmed bookings
  F->>T: INSERT booking with server-side price
  Note over T: exclusion constraint = last line of defence<br/>against double booking
  F-->>API: booking (jsonb) or {code: PTxxx, message}
  API-->>U: 200 / 4xx with a safe message
```

Parallel requests by the same user wait for the profile row lock. Parallel requests for the same car wait for the
car row lock. Locks are always taken in the order profile → car, so there are no lock cycles. Tests SEC-12 and
SEC-13 fire parallel requests and check that exactly the allowed number succeed.

### Email and phone verification (mocked delivery)

```mermaid
sequenceDiagram
  actor U as User
  participant EF as Edge Function send-code
  participant DB as Postgres
  U->>EF: {channel: "phone", phone: "0664 …", country: "AT"} + JWT
  EF->>EF: verify JWT, zod, libphonenumber → +43664…
  EF->>DB: issue_verification_code(user from JWT, …) as service role
  DB->>DB: rate limit (5/h/channel), random 6-digit code,<br/>store SHA-256 hash, expiry 10 min
  DB-->>EF: plain code (only here)
  EF->>DB: INSERT mock_inbox (stands in for SMS/email provider)
  EF-->>U: {sent: true, recipient: "+436…567"} (masked)
  U->>DB: rpc verify_code(channel, code) + JWT
  DB-->>U: verified | invalid | expired | locked | unavailable
```

The response is the same whether or not the number already belongs to someone else. Only after a correct code does
`verify_code` answer `unavailable`. In production the SMS would go to the real owner, so this cannot be used to find
out which numbers are registered.

## 1.5 API surface

Every request goes through the Supabase gateway over HTTPS. The browser holds only the public *publishable (anon)*
key and, after sign-in, the user's JWT.

| Endpoint | Who can call it | Enforced by |
|---|---|---|
| `GET /rest/v1/providers`, `/cars` | anyone | RLS: only `active` rows; admins with MFA see all |
| `POST /rest/v1/cars`, `/providers`, `PATCH` | admin with MFA (`aal2`) | RLS policies + column grants |
| `GET /rest/v1/profiles`, `/bookings`, `/mock_inbox` | signed-in user | RLS: own rows only |
| `PATCH /rest/v1/profiles` | signed-in user | Column grant: `display_name` only |
| `GET /rest/v1/audit_log` | admin with MFA | RLS |
| `rpc/search_offers` | anyone | Parameter allow-lists, date checks |
| `rpc/book_car`, `rpc/cancel_booking`, `rpc/my_bookings`, `rpc/verify_code` | signed-in user | `auth.uid()` inside the function; anon has no `EXECUTE` |
| `rpc/admin_list_bookings` | admin with MFA | `private.is_admin_mfa()` inside the function |
| `rpc/issue_verification_code` | service role only | `EXECUTE` granted to `service_role` only |
| `functions/v1/send-code`, `/delete-account` | signed-in user | Platform JWT check + check in the function |
| `/auth/v1/*` | anyone | Supabase Auth: Turnstile, rate limits, password policy |

## 1.6 Code layout

| Path | Content |
|---|---|
| `src/web/` | React 19 + Vite SPA: `pages/` (Search, Login, Account, Bookings, Admin), `lib/` (Supabase client, zod schemas, error mapping), `vite.config.ts` (security headers) |
| `infra/supabase/config.jsonc` | Supabase configuration (Auth, API, functions) as code |
| `infra/supabase/migrations/` | `…_core_schema.sql` (tables, RLS, grants, triggers), `…_business_rules.sql` (search, booking, rate limits), `…_verification.sql` (codes) |
| `infra/supabase/seed.sql` | 5 fictional providers and 142 cars in 5 Austrian cities |
| `infra/supabase/functions/` | Edge Functions `send-code`, `delete-account`, shared helpers |
| `infra/scripts/` | Operator SQL: `make-admin.sql`, `remove-admin.sql` |
| `tests/security/` | Automated security tests SEC-01 … SEC-46 |
| `.github/workflows/ci.yml` | CI: build, dependency audit, secret scan, security tests |
