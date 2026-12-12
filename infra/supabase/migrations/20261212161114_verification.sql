-- =============================================================================
-- Email + phone verification with one-time codes (delivery is mocked).
--
--   issue_verification_code  service role only. Called by the send-code Edge
--                            Function after it authenticated the user and
--                            normalised the phone number. Returns the plain
--                            code to the function, which "delivers" it.
--   verify_code              signed-in user. Checks the code against the hash.
--
-- Only a SHA-256 hash of the code is stored. Codes expire after 10 minutes and
-- lock after 5 wrong attempts; sending and checking are rate limited.
-- =============================================================================

create function private.code_hash(p_code text, p_user uuid, p_channel text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(extensions.digest(p_code || ':' || p_user::text || ':' || p_channel, 'sha256'), 'hex')
$$;
revoke all on function private.code_hash(text, uuid, text) from public, anon, authenticated, service_role;

create function public.issue_verification_code(p_user uuid, p_channel text, p_phone text default null)
returns table (code text, recipient text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_target text;
  v_code   text;
begin
  -- Input checks first: they reveal nothing, and the rate-limit increment
  -- below must not be followed by a raised error (it would be rolled back).
  if p_user is null or p_channel is null or p_channel not in ('email', 'phone') then
    raise exception 'Invalid request.' using errcode = 'PT400';
  end if;
  if p_channel = 'email' then
    -- Always the account's current email, never a value from the request.
    select u.email into v_target from auth.users u where u.id = p_user;
    if v_target is null then
      raise exception 'Invalid request.' using errcode = 'PT400';
    end if;
  else
    if p_phone is null or p_phone !~ '^\+[1-9][0-9]{6,14}$' then
      raise exception 'Please enter a valid phone number.' using errcode = 'PT400';
    end if;
    -- No "number already taken" answer here: that would tell anyone whether a
    -- number is registered. The code goes to the number like any other; only
    -- after proving possession with the code does verify_code say
    -- 'unavailable' (SEC-20). Uniqueness itself is the UNIQUE constraint.
    v_target := p_phone;
  end if;

  perform private.check_rate_limit('send:' || p_user::text || ':' || p_channel, 5, interval '1 hour');

  -- 6 random digits from a CSPRNG (modulo bias of 2^32 mod 10^6 is negligible).
  v_code := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint % 1000000))::text, 6, '0');

  insert into private.verification_codes (user_id, channel, target, code_hash, expires_at, attempts)
  values (p_user, p_channel, v_target, private.code_hash(v_code, p_user, p_channel), now() + interval '10 minutes', 0)
  on conflict (user_id, channel) do update
    set target = excluded.target, code_hash = excluded.code_hash,
        expires_at = excluded.expires_at, attempts = 0, created_at = now();

  insert into public.audit_log (actor, action, entity, details)
  values (p_user, 'code_issued', 'verification', jsonb_build_object('channel', p_channel));

  return query select v_code, v_target;
end;
$$;
revoke all on function public.issue_verification_code(uuid, text, text) from public, anon, authenticated;
grant execute on function public.issue_verification_code(uuid, text, text) to service_role;

-- Returns one of: verified | invalid | expired | locked | unavailable.
-- Wrong attempts are counted and committed (no exception), so they stick.
-- After the rate-limit check this function never raises, it returns a status,
-- so wrong attempts and the counter are committed.
create function public.verify_code(p_channel text, p_code text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row private.verification_codes;
begin
  if v_uid is null then
    raise exception 'Please sign in first.' using errcode = 'PT401';
  end if;
  if p_channel is null or p_channel not in ('email', 'phone') then
    raise exception 'Invalid request.' using errcode = 'PT400';
  end if;

  perform private.check_rate_limit('verify:' || v_uid::text, 30, interval '1 hour');

  select * into v_row
    from private.verification_codes
   where user_id = v_uid and channel = p_channel
   for update;

  if not found or v_row.expires_at < now() then
    return 'expired';
  end if;
  if v_row.attempts >= 5 then
    return 'locked';
  end if;

  if p_code is null or p_code !~ '^[0-9]{6}$'
     or private.code_hash(p_code, v_uid, p_channel) <> v_row.code_hash then
    update private.verification_codes set attempts = attempts + 1
     where user_id = v_uid and channel = p_channel;
    insert into public.audit_log (actor, action, entity, details)
    values (v_uid, 'code_failed', 'verification', jsonb_build_object('channel', p_channel));
    return case when v_row.attempts + 1 >= 5 then 'locked' else 'invalid' end;
  end if;

  -- Correct code: single use.
  delete from private.verification_codes where user_id = v_uid and channel = p_channel;

  if p_channel = 'email' then
    -- The address must still be the one the code was sent to.
    if v_row.target is distinct from (select email from auth.users where id = v_uid) then
      return 'expired';
    end if;
    update public.profiles set email_verified = true where id = v_uid;
  else
    begin
      update public.profiles set phone = v_row.target, phone_verified = true where id = v_uid;
    exception when unique_violation then
      return 'unavailable';
    end;
  end if;

  insert into public.audit_log (actor, action, entity, details)
  values (v_uid, 'code_verified', 'verification', jsonb_build_object('channel', p_channel));
  return 'verified';
end;
$$;
grant execute on function public.verify_code(text, text) to authenticated;

-- No function in public is executable through PUBLIC (see core schema).
revoke execute on all functions in schema public from public;
