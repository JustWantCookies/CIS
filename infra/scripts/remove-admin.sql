-- Remove the admin role. Run as the postgres role only (see make-admin.sql).
-- Takes effect on the next request: private.is_admin() reads auth.users, not
-- the JWT copy of app_metadata (SEC-33).
update auth.users
   set raw_app_meta_data = raw_app_meta_data - 'role'
 where email = '<admin-email>';
