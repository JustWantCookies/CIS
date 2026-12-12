-- =============================================================================
-- Business rules as database functions (called through PostgREST RPC with the
-- user's own JWT, no service role involved).
--
-- Errors use SQLSTATE 'PTxxx': PostgREST turns them into HTTP status xxx, so
-- the client gets 400/401/403/404/409/429 with a safe, generic message.
--
-- Rate limits and rollbacks: a raised error rolls back the whole request,
-- including the rate-limit counter it just incremented. So every failure that
-- happens AFTER a rate-limit check goes through private.fail() instead: it sets
-- the HTTP status via PostgREST's response.status and returns the error body,
-- the transaction commits and the attempt stays counted (SEC-26). The client
-- sees the same { code: 'PTxxx', message } as with a raised error.
--
-- All SECURITY DEFINER functions: fixed empty search_path, fully qualified
-- names, own authorization checks, EXECUTE granted explicitly.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Rate limiting (fixed window). Raises HTTP 429 once p_max hits in p_window.
-- The rejected call rolls back its own increment, so the counter stays at the
-- limit until the window ends.
-- -----------------------------------------------------------------------------
create function private.check_rate_limit(p_key text, p_max integer, p_window interval)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hits integer;
begin
  insert into private.rate_limits as r (key, window_start, hits)
  values (p_key, now(), 1)
  on conflict (key) do update
    set hits         = case when r.window_start < now() - p_window then 1 else r.hits + 1 end,
        window_start = case when r.window_start < now() - p_window then now() else r.window_start end
  returning hits into v_hits;

  if v_hits > p_max then
    raise exception 'Too many requests, please try again later.' using errcode = 'PT429';
  end if;
end;
$$;
revoke all on function private.check_rate_limit(text, integer, interval) from public, anon, authenticated, service_role;

-- Error response that still commits (see header). p_status must be 4xx.
create function private.fail(p_status integer, p_message text)
returns jsonb
language plpgsql
volatile
set search_path = ''
as $$
begin
  perform set_config('response.status', p_status::text, true);
  return jsonb_build_object('code', 'PT' || p_status, 'message', p_message);
end;
$$;
revoke all on function private.fail(integer, text) from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Shared date validation for search and booking.
-- -----------------------------------------------------------------------------
create function private.assert_rental_dates(p_start date, p_end date)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_start is null or p_end is null then
    raise exception 'Pick-up and return date are required.' using errcode = 'PT400';
  end if;
  if p_end <= p_start then
    raise exception 'Return date must be after the pick-up date.' using errcode = 'PT400';
  end if;
  if p_end - p_start > 30 then
    raise exception 'A rental can last at most 30 days.' using errcode = 'PT400';
  end if;
end;
$$;
revoke all on function private.assert_rental_dates(date, date) from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- search_offers: the data transformation step of the comparison site.
-- Input: location, dates, optional category. Output: every available car from
-- every active provider with the computed total price, cheapest first.
-- SECURITY DEFINER because availability depends on other users' bookings,
-- which RLS hides; only a yes/no availability leaves the function.
-- -----------------------------------------------------------------------------
create function public.search_offers(
  p_location text,
  p_start    date,
  p_end      date,
  p_category text default null
)
returns table (
  car_id            uuid,
  provider_name     text,
  provider_rating   numeric,
  model             text,
  category          text,
  location          text,
  seats             smallint,
  transmission      text,
  fuel              text,
  days              integer,
  daily_price_cents integer,
  service_fee_cents integer,
  total_price_cents integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.assert_rental_dates(p_start, p_end);
  if p_start < current_date or p_start > current_date + 365 then
    raise exception 'Pick-up date must be between today and one year ahead.' using errcode = 'PT400';
  end if;
  if p_location is null or p_location not in ('Wien', 'Graz', 'Linz', 'Salzburg', 'Innsbruck') then
    raise exception 'Unknown location.' using errcode = 'PT400';
  end if;
  if p_category is not null and p_category not in ('mini', 'compact', 'suv', 'van', 'premium') then
    raise exception 'Unknown category.' using errcode = 'PT400';
  end if;

  return query
    select c.id,
           p.name,
           p.rating,
           c.model,
           c.category,
           c.location,
           c.seats,
           c.transmission,
           c.fuel,
           (p_end - p_start)::integer,
           c.daily_price_cents,
           p.service_fee_cents,
           ((p_end - p_start) * c.daily_price_cents + p.service_fee_cents)::integer
      from public.cars c
      join public.providers p on p.id = c.provider_id
     where c.active
       and p.active
       and c.location = p_location
       and (p_category is null or c.category = p_category)
       and not exists (
             select 1
               from public.bookings b
              where b.car_id = c.id
                and b.status = 'confirmed'
                and b.period && daterange(p_start, p_end, '[)'))
     order by 13, p.rating desc, c.model
     limit 100;
end;
$$;
grant execute on function public.search_offers(text, date, date, text) to anon, authenticated;

-- -----------------------------------------------------------------------------
-- book_car: the only way to create a booking.
--   * caller must be signed in with verified email and phone
--   * price is computed here, never taken from the client
--   * at most two of the caller's bookings may overlap at any moment
--   * race-safe: the caller's profile row is locked, so parallel requests of
--     the same user run one after another; the car row is locked, so parallel
--     requests for one car queue; the exclusion constraint on bookings is the
--     final guarantee against double bookings
-- -----------------------------------------------------------------------------
create function public.book_car(p_car_id uuid, p_start date, p_end date)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := auth.uid();
  v_profile  public.profiles;
  v_daily    integer;
  v_fee      integer;
  v_period   daterange;
  v_booking  public.bookings;
begin
  if v_uid is null then
    raise exception 'Please sign in first.' using errcode = 'PT401';
  end if;

  perform private.check_rate_limit('book:' || v_uid::text, 20, interval '1 hour');

  -- Serialise all booking attempts of this user (TOCTOU / race protection).
  select * into v_profile from public.profiles where id = v_uid for update;
  if not found then
    return private.fail(403, 'Profile missing.');
  end if;
  if not (v_profile.email_verified and v_profile.phone_verified) then
    return private.fail(403, 'Please verify your email address and phone number before booking.');
  end if;

  begin
    perform private.assert_rental_dates(p_start, p_end);
  exception when sqlstate 'PT400' then
    return private.fail(400, sqlerrm);
  end;
  if p_start < current_date or p_start > current_date + 365 then
    return private.fail(400, 'Pick-up date must be between today and one year ahead.');
  end if;
  v_period := daterange(p_start, p_end, '[)');

  -- Lock the car row too: concurrent bookings of the same car by different
  -- users queue here instead of deadlocking inside the exclusion constraint.
  -- Lock order is always profile -> car, so no lock cycles.
  select c.daily_price_cents, p.service_fee_cents
    into v_daily, v_fee
    from public.cars c
    join public.providers p on p.id = c.provider_id
   where c.id = p_car_id and c.active and p.active
     for update of c;
  if not found then
    return private.fail(404, 'This car is not available.');
  end if;

  -- Two-car rule: reject if some day of the new period is already covered by
  -- two of the user's confirmed bookings (b1 ∩ b2 ∩ new is not empty).
  if exists (
       select 1
         from public.bookings b1
         join public.bookings b2 on b1.id < b2.id
        where b1.user_id = v_uid and b2.user_id = v_uid
          and b1.status = 'confirmed' and b2.status = 'confirmed'
          and b1.period && v_period and b2.period && v_period
          and not isempty(b1.period * b2.period * v_period)) then
    return private.fail(409, 'You can rent at most two cars at the same time.');
  end if;

  begin
    insert into public.bookings (user_id, car_id, period, total_price_cents)
    values (v_uid, p_car_id, v_period, (p_end - p_start) * v_daily + v_fee)
    returning * into v_booking;
  exception when exclusion_violation then
    return private.fail(409, 'This car is already booked for these dates.');
  end;

  return to_jsonb(v_booking);
end;
$$;
grant execute on function public.book_car(uuid, date, date) to authenticated;

-- -----------------------------------------------------------------------------
-- cancel_booking: owners cancel their own bookings before pick-up.
-- -----------------------------------------------------------------------------
create function public.cancel_booking(p_booking_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := auth.uid();
  v_booking public.bookings;
begin
  if v_uid is null then
    raise exception 'Please sign in first.' using errcode = 'PT401';
  end if;
  perform private.check_rate_limit('cancel:' || v_uid::text, 30, interval '1 hour');

  update public.bookings
     set status = 'cancelled', cancelled_at = now()
   where id = p_booking_id
     and user_id = v_uid
     and status = 'confirmed'
     and lower(period) > current_date
  returning * into v_booking;

  -- Same answer for "not yours", "does not exist" and "too late": no oracle.
  if not found then
    return private.fail(404, 'Booking not found or can no longer be cancelled.');
  end if;
  return to_jsonb(v_booking);
end;
$$;
grant execute on function public.cancel_booking(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- my_bookings: the caller's bookings joined with car/provider for display.
-- SECURITY DEFINER so bookings of since-deactivated cars still show; the
-- auth.uid() filter restricts rows to the caller.
-- -----------------------------------------------------------------------------
create function public.my_bookings()
returns table (
  id                uuid,
  model             text,
  provider_name     text,
  location          text,
  pickup            date,
  return_date       date,
  total_price_cents integer,
  status            text,
  created_at        timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select b.id, c.model, p.name, c.location, lower(b.period), upper(b.period),
         b.total_price_cents, b.status, b.created_at
    from public.bookings b
    join public.cars c on c.id = b.car_id
    join public.providers p on p.id = c.provider_id
   where b.user_id = (select auth.uid())
   order by lower(b.period) desc
$$;
grant execute on function public.my_bookings() to authenticated;

-- -----------------------------------------------------------------------------
-- admin_list_bookings: all bookings for admins with MFA. Shows display name,
-- never email or phone (data minimisation).
-- -----------------------------------------------------------------------------
create function public.admin_list_bookings()
returns table (
  id                uuid,
  customer          text,
  model             text,
  provider_name     text,
  location          text,
  pickup            date,
  return_date       date,
  total_price_cents integer,
  status            text,
  created_at        timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_admin_mfa() then
    raise exception 'Admin with MFA required.' using errcode = 'PT403';
  end if;
  return query
    select b.id, coalesce(pr.display_name, '(deleted user)'), c.model, p.name, c.location,
           lower(b.period), upper(b.period), b.total_price_cents, b.status, b.created_at
      from public.bookings b
      join public.cars c on c.id = b.car_id
      join public.providers p on p.id = c.provider_id
      left join public.profiles pr on pr.id = b.user_id
     order by b.created_at desc
     limit 500;
end;
$$;
grant execute on function public.admin_list_bookings() to authenticated;

-- Functions above call these private helpers as their owner, so API roles
-- need no rights on them.

-- Belt and braces: nothing in public is executable through PUBLIC (which
-- includes anon); only the explicit grants above remain.
revoke execute on all functions in schema public from public;
