-- Promote an existing account to admin. Run as the postgres role only:
--   local:  supabase db query --workdir infra -f "$PWD/infra/scripts/make-admin.sql"
--   hosted: Supabase dashboard -> SQL editor (never through the public API)
-- Replace the placeholder email first. The role lives in app_metadata, which
-- users cannot change themselves.
--
-- The account must ALREADY have a verified TOTP factor (Account page -> "Set up
-- authenticator app"). Otherwise there is a window in which a stolen password
-- alone would let an attacker enrol their own authenticator and reach aal2 as
-- admin. Once a verified factor exists, Supabase requires aal2 to enrol another
-- one (tested in SEC-34), so the factor cannot be swapped with a password only.
do $$
declare
  v_id uuid;
begin
  select id into v_id from auth.users where email = '<admin-email>';
  if v_id is null then
    raise exception 'No account with this email.';
  end if;
  if not exists (select 1 from auth.mfa_factors
                  where user_id = v_id and factor_type = 'totp' and status = 'verified') then
    raise exception 'Enrol a TOTP authenticator for this account first, then run this again.';
  end if;
  update auth.users
     set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"role": "admin"}'::jsonb
   where id = v_id;
end
$$;
