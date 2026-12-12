-- =============================================================================
-- Core schema: tables, constraints, Row Level Security, grants, triggers.
--
-- Security model (see docs/06-security.md):
--   * Default deny: every table has RLS enabled, and anon/authenticated get no
--     table privileges unless granted explicitly below (also on hosted projects,
--     where new tables may be auto-exposed).
--   * Internal tables live in the `private` schema, which the Data API does not
--     expose and API roles cannot use.
--   * Users never write security-relevant columns (phone, *_verified, prices,
--     booking status) directly; that only happens in SECURITY DEFINER functions
--     with their own checks (business_rules / verification migrations).
-- =============================================================================

create extension if not exists btree_gist with schema extensions;
create extension if not exists pgcrypto with schema extensions;

-- Postgres grants EXECUTE on new functions to PUBLIC by default (and anon is a
-- member of PUBLIC). That built-in default can only be removed with the GLOBAL
-- form below: a per-schema "in schema public revoke ... from public" is
-- silently a no-op. Each function is granted explicitly instead. SEC-08 checks it.
alter default privileges for role postgres revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon, authenticated, service_role;

-- GraphQL is unused. Hosted projects enable pg_graphql by default; dropping the
-- extension is Supabase's documented way to switch the /graphql/v1 endpoint off.
drop extension if exists pg_graphql;

create schema if not exists private;
revoke all on schema private from public;
alter default privileges in schema private revoke execute on functions from public;
alter default privileges in schema private revoke all on tables from public;

-- -----------------------------------------------------------------------------
-- Tables
-- -----------------------------------------------------------------------------

-- One profile per auth user, created by trigger. Personal data: phone.
create table public.profiles (
  id             uuid primary key references auth.users (id) on delete cascade,
  display_name   text not null default 'Driver'
                 check (char_length(display_name) between 1 and 60
                        and display_name !~ '[[:cntrl:]<>]'),
  -- E.164 only (normalised by the send-code Edge Function); unique across users.
  phone          text unique check (phone ~ '^\+[1-9][0-9]{6,14}$'),
  phone_verified boolean not null default false,
  email_verified boolean not null default false,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint phone_verified_needs_phone check (not phone_verified or phone is not null)
);

-- Fictional rental companies (mock inventory).
create table public.providers (
  id                uuid primary key default gen_random_uuid(),
  name              text not null unique
                    check (char_length(name) between 2 and 60 and name !~ '[[:cntrl:]<>]'),
  rating            numeric(2, 1) not null default 4.0 check (rating between 1 and 5),
  service_fee_cents integer not null default 0 check (service_fee_cents between 0 and 10000),
  active            boolean not null default true,
  created_at        timestamptz not null default now()
);

-- Cars, each owned by one provider. Allow-lists instead of free text where possible.
create table public.cars (
  id                uuid primary key default gen_random_uuid(),
  provider_id       uuid not null references public.providers (id) on delete restrict,
  model             text not null
                    check (char_length(model) between 2 and 80 and model !~ '[[:cntrl:]<>]'),
  category          text not null check (category in ('mini', 'compact', 'suv', 'van', 'premium')),
  location          text not null check (location in ('Wien', 'Graz', 'Linz', 'Salzburg', 'Innsbruck')),
  seats             smallint not null check (seats between 2 and 9),
  transmission      text not null check (transmission in ('manual', 'automatic')),
  fuel              text not null check (fuel in ('petrol', 'diesel', 'hybrid', 'electric')),
  daily_price_cents integer not null check (daily_price_cents between 1000 and 100000),
  active            boolean not null default true,
  created_at        timestamptz not null default now()
);
create index cars_search_idx on public.cars (location, category) where active;
create index cars_provider_idx on public.cars (provider_id);

-- Bookings. period is a half-open date range [pickup, return).
create table public.bookings (
  id                uuid primary key default gen_random_uuid(),
  -- set null on account deletion: the booking stays for accounting, anonymised.
  user_id           uuid references public.profiles (id) on delete set null,
  car_id            uuid not null references public.cars (id) on delete restrict,
  period            daterange not null
                    check (not isempty(period) and not lower_inf(period) and not upper_inf(period)),
  total_price_cents integer not null check (total_price_cents > 0),
  status            text not null default 'confirmed' check (status in ('confirmed', 'cancelled')),
  created_at        timestamptz not null default now(),
  cancelled_at      timestamptz,
  -- A car can never be booked twice for overlapping dates, whatever path writes.
  constraint no_double_booking
    exclude using gist (car_id with =, period with &&) where (status = 'confirmed')
);
create index bookings_user_period_idx on public.bookings using gist (user_id, period)
  where status = 'confirmed';
create index bookings_car_idx on public.bookings (car_id);

-- Mock delivery channel for verification codes (stands in for SMS/email providers).
create table public.mock_inbox (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  channel    text not null check (channel in ('email', 'phone')),
  recipient  text not null,
  body       text not null,
  created_at timestamptz not null default now()
);
create index mock_inbox_user_idx on public.mock_inbox (user_id, created_at desc);

-- Append-only audit trail. No personal data in details; actor is a pseudonymous id.
create table public.audit_log (
  id        bigint generated always as identity primary key,
  at        timestamptz not null default now(),
  actor     uuid,
  action    text not null,
  entity    text,
  entity_id text,
  details   jsonb not null default '{}'::jsonb
);
create index audit_log_at_idx on public.audit_log (at desc);

-- Verification codes: only a hash is stored. Not reachable through the API.
create table private.verification_codes (
  user_id    uuid not null references auth.users (id) on delete cascade,
  channel    text not null check (channel in ('email', 'phone')),
  target     text not null,
  code_hash  text not null,
  expires_at timestamptz not null,
  attempts   smallint not null default 0,
  created_at timestamptz not null default now(),
  primary key (user_id, channel)
);

-- Fixed-window rate limiting counters. Not reachable through the API.
create table private.rate_limits (
  key          text primary key,
  window_start timestamptz not null,
  hits         integer not null
);

-- -----------------------------------------------------------------------------
-- Row Level Security: enabled everywhere, policies grant the minimum.
-- -----------------------------------------------------------------------------
alter table public.profiles   enable row level security;
alter table public.providers  enable row level security;
alter table public.cars       enable row level security;
alter table public.bookings   enable row level security;
alter table public.mock_inbox enable row level security;
alter table public.audit_log  enable row level security;
alter table private.verification_codes enable row level security;
alter table private.rate_limits        enable row level security;

-- Role helpers. The role comes from app_metadata, which only the server
-- (service role / SQL) can write. user_metadata is user-editable and is never
-- used for authorization. It is read from auth.users, not from the JWT copy:
-- a removed admin loses access at once instead of when the token expires.
create function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from auth.users u
     where u.id = auth.uid() and u.raw_app_meta_data ->> 'role' = 'admin')
$$;

-- Admin AND the current session passed MFA (TOTP) => Authenticator Assurance Level 2.
create function private.is_admin_mfa()
returns boolean
language sql
stable
set search_path = ''
as $$
  select private.is_admin() and coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
$$;

grant usage on schema private to authenticated;
revoke all on function private.is_admin() from public, anon;
revoke all on function private.is_admin_mfa() from public, anon;
grant execute on function private.is_admin() to authenticated;
grant execute on function private.is_admin_mfa() to authenticated;

-- profiles: own row only. Only display_name is user-writable (column grant).
create policy profiles_select_own on public.profiles
  for select to authenticated using (id = (select auth.uid()));
create policy profiles_update_own on public.profiles
  for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- providers / cars: everyone reads active inventory; admins (with MFA) read all and write.
create policy providers_select_active on public.providers
  for select to anon, authenticated using (active);
create policy providers_select_admin on public.providers
  for select to authenticated using ((select private.is_admin_mfa()));
create policy providers_insert_admin on public.providers
  for insert to authenticated with check ((select private.is_admin_mfa()));
create policy providers_update_admin on public.providers
  for update to authenticated
  using ((select private.is_admin_mfa())) with check ((select private.is_admin_mfa()));

create policy cars_select_active on public.cars
  for select to anon, authenticated using (active);
create policy cars_select_admin on public.cars
  for select to authenticated using ((select private.is_admin_mfa()));
create policy cars_insert_admin on public.cars
  for insert to authenticated with check ((select private.is_admin_mfa()));
create policy cars_update_admin on public.cars
  for update to authenticated
  using ((select private.is_admin_mfa())) with check ((select private.is_admin_mfa()));

-- bookings: owners read their own. Writes only via book_car / cancel_booking.
create policy bookings_select_own on public.bookings
  for select to authenticated using (user_id = (select auth.uid()));

-- mock_inbox: owners read their own messages.
create policy mock_inbox_select_own on public.mock_inbox
  for select to authenticated using (user_id = (select auth.uid()));

-- audit_log: admins with MFA read; nobody writes through the API.
create policy audit_log_select_admin on public.audit_log
  for select to authenticated using ((select private.is_admin_mfa()));

-- private.* tables: no policies => no access for API roles (and no grants anyway).

-- -----------------------------------------------------------------------------
-- Grants: start from nothing, then grant exactly what the policies need.
-- -----------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated, service_role;
revoke all on all sequences in schema public from anon, authenticated, service_role;
revoke all on all tables in schema private from anon, authenticated, service_role;

grant select on public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;

grant select on public.providers to anon, authenticated;
grant insert (name, rating, service_fee_cents, active) on public.providers to authenticated;
grant update (name, rating, service_fee_cents, active) on public.providers to authenticated;

grant select on public.cars to anon, authenticated;
grant insert (provider_id, model, category, location, seats, transmission, fuel, daily_price_cents, active)
  on public.cars to authenticated;
grant update (model, category, location, seats, transmission, fuel, daily_price_cents, active)
  on public.cars to authenticated;

grant select on public.bookings to authenticated;
grant select on public.mock_inbox to authenticated;
grant select on public.audit_log to authenticated;

-- The service role is used only by the send-code Edge Function (mock delivery)
-- and delete-account. It gets exactly the table rights those need.
grant insert on public.mock_inbox to service_role;
grant insert on public.audit_log to service_role;

-- -----------------------------------------------------------------------------
-- Triggers
-- -----------------------------------------------------------------------------

-- Create a profile for each new auth user. user_metadata is untrusted input:
-- display_name is cleaned and clamped, everything else is ignored.
create function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := left(regexp_replace(coalesce(new.raw_user_meta_data ->> 'display_name', ''),
                                     '[[:cntrl:]<>]', '', 'g'), 60);
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(nullif(btrim(v_name), ''), 'Driver'));
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- A changed email address must be verified again.
create function private.handle_user_email_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email is distinct from old.email then
    update public.profiles set email_verified = false where id = new.id;
  end if;
  return new;
end;
$$;

create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row execute function private.handle_user_email_change();

create function private.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Account deletion (any path: delete-account function, dashboard, SQL) cancels
-- the user's bookings that have not started yet, with the same cut-off as
-- cancel_booking. Otherwise the cars would stay blocked with no owner left who
-- could cancel. Started and past bookings stay (anonymised) for accounting.
create function private.cancel_bookings_of_deleted_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.bookings
     set status = 'cancelled', cancelled_at = now()
   where user_id = old.id
     and status = 'confirmed'
     and lower(period) > current_date;
  return old;
end;
$$;

create trigger profiles_cancel_bookings_on_delete
  before delete on public.profiles
  for each row execute function private.cancel_bookings_of_deleted_user();

create trigger profiles_touch_updated_at
  before update on public.profiles
  for each row execute function private.touch_updated_at();

-- Audit inventory changes (who changed what) and booking state changes.
create function private.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_details jsonb;
begin
  if tg_table_name = 'bookings' then
    -- bookings: ids and status only, no personal data
    v_details := jsonb_build_object('car_id', new.car_id, 'status', new.status,
                                    'period', new.period::text, 'total_price_cents', new.total_price_cents);
  else
    v_details := to_jsonb(new);
  end if;
  insert into public.audit_log (actor, action, entity, entity_id, details)
  values (auth.uid(), lower(tg_op), tg_table_name, new.id::text, v_details);
  return new;
end;
$$;

create trigger providers_audit after insert or update on public.providers
  for each row execute function private.audit_row_change();
create trigger cars_audit after insert or update on public.cars
  for each row execute function private.audit_row_change();
create trigger bookings_audit after insert or update of status on public.bookings
  for each row execute function private.audit_row_change();

-- Trigger functions are never callable directly.
revoke all on function private.handle_new_user() from public, anon, authenticated, service_role;
revoke all on function private.handle_user_email_change() from public, anon, authenticated, service_role;
revoke all on function private.touch_updated_at() from public, anon, authenticated, service_role;
revoke all on function private.cancel_bookings_of_deleted_user() from public, anon, authenticated, service_role;
revoke all on function private.audit_row_change() from public, anon, authenticated, service_role;
