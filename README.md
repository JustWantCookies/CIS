# CIS — Cloud PoC

Proof of concept for an application using at least three cloud services: **DefinitelyMietwagenAndNotAUebungsproject.com**,
a fictional car rental comparison and booking site on Supabase (Auth, Postgres with RLS, Edge Functions) and
Cloudflare (Pages, Turnstile), with security as the main focus.

## Documentation

1. [Software architecture](docs/01-architecture.md)
2. [Deployment options](docs/02-deployment.md)
3. [Cloud services used](docs/03-cloud-services.md)
4. [Cost structure at different usage levels](docs/04-costs.md)
5. [Configuration of used cloud services](docs/05-configuration.md)
6. [Security considerations](docs/06-security.md)
7. [Literature & AI prompt index](docs/07-literature-and-ai-prompts.md)

**Deploy to Supabase + Cloudflare:** step-by-step guide in [`SETUP.md`](SETUP.md).

Tasks and status: [`task.md`](task.md). Decisions: [`history/decisions.md`](history/decisions.md).

## Run locally

Requires the Supabase CLI and Docker.

```bash
supabase start --workdir infra
npm --prefix src/web run dev
tests/run-local.sh
```
