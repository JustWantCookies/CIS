# CIS — cloud PoC (course project)

Proof of concept for an application built on **at least 3 cloud services** (single or multi-cloud), plus its
documentation. Topic not chosen yet: see `task.md`. The full assignment text is in `assignment/requirements.md`
(gitignored: it stays local, never commit or quote it in the public repo).

## Focus: security
The project is graded in a **security lecture**, so security is the main focus, not a side section. Treat it as a
design driver everywhere:
- Every architecture and service decision states its security reasoning (in `history/decisions.md` and docs 01/03).
- Secure by default: least-privilege access/IAM, secrets out of code, TLS everywhere, input validation server-side,
  authentication and authorization, rate limiting, logging/monitoring.
- `docs/06-security.md` is the core document: threat model (assets, attackers, threats, e.g. STRIDE), mitigations
  per threat mapped to the concrete service configuration, residual risks, and references (e.g. OWASP Top 10).
- Show security measures working in the PoC, not only on paper.

## Minimal functional requirements
- Data entry with validation
- Data transformation
- Result presentation
- Use case/functionality completely free to choose (e.g. rental-comparison clone, office-space rental, simple SaaS,
  online courses, AI, chat room, feedback platform, map routing, auto resource deployment, geo-coordinate API,
  todo app, photo gallery)

## Layout

| path | what |
|---|---|
| `src/` | application code |
| `infra/` | infrastructure as code / deployment config |
| `docs/` | the graded documentation, one file per required section (01–07) |
| `history/log.md` | dated work log, newest first |
| `history/decisions.md` | decisions with alternatives and reason (feeds docs 01–03) |
| `task.md` | task list and status |
| `assignment/` | course assignment text, local only |

## Documentation sections (`docs/`)
1. Software architecture
2. Deployment options
3. Cloud services used: description, reason for selection
4. Cost structure at different usage levels (per service)
5. Configuration of used cloud services
6. Security considerations
7. Literature & AI prompt index: log every AI prompt that shaped code or docs here

## Rules
- **This repo is PUBLIC** (github.com/JustWantCookies/CIS). Nothing that is in any way critical goes into it: no
  secrets, keys, tokens, passwords, `.env`, tfstate, account/subscription/project IDs, internal URLs or endpoints,
  personal data (names, emails, addresses), real user data, or the course assignment text. Use `.env.example` /
  `*.tfvars.example` with placeholders. When in doubt, leave it out and ask.
- Keep the PoC small and free-tier where possible; note the real cost figures in `docs/04-costs.md`.
- Record decisions in `history/decisions.md` when made, and a line in `history/log.md` per work session.
