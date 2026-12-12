#!/usr/bin/env bash
# Runs the security test suite against the LOCAL Supabase stack only.
# Keys are read from `supabase status` at runtime and never written to disk.
set -euo pipefail
cd "$(dirname "$0")"
eval "$(supabase status --workdir ../infra -o env 2>/dev/null | grep -E '^(API_URL|ANON_KEY|SERVICE_ROLE_KEY)=')"
case "$API_URL" in
  http://127.0.0.1:*|http://localhost:*) ;;
  *) echo "Refusing to run: API_URL is not a local stack." >&2; exit 1 ;;
esac
export API_URL ANON_KEY SERVICE_ROLE_KEY
exec node --test --test-concurrency=1 "security/*.test.mjs"
