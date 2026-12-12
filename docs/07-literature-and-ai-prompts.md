# 7. Literature & AI prompt index

## 7.1 Literature and sources

### Security standards and methods

1. OWASP Foundation: *OWASP Top 10 (2021)*. <https://owasp.org/Top10/>
2. OWASP Foundation: *OWASP API Security Top 10 (2023)*. <https://owasp.org/API-Security/editions/2023/en/0x11-t10/>
3. OWASP Foundation: *Application Security Verification Standard (ASVS)*.
   <https://owasp.org/www-project-application-security-verification-standard/>
4. OWASP Cheat Sheet Series: *Content Security Policy*, *Authentication*, *Multifactor Authentication*,
   *Denial of Service*. <https://cheatsheetseries.owasp.org/>
5. NIST: *SP 800-63B, Digital Identity Guidelines: Authentication and Lifecycle Management* (password length,
   OTP and rate-limiting guidance). <https://pages.nist.gov/800-63-3/sp800-63b.html>
6. Shostack, A.: *Threat Modeling: Designing for Security*. Wiley, 2014 (STRIDE).
7. IETF RFC 6238: *TOTP: Time-Based One-Time Password Algorithm*. <https://datatracker.ietf.org/doc/html/rfc6238>
8. ITU-T Recommendation E.164: *The international public telecommunication numbering plan*.
   <https://www.itu.int/rec/T-REC-E.164>
9. MDN Web Docs: *Content Security Policy (CSP)* and *Strict-Transport-Security*.
   <https://developer.mozilla.org/en-US/docs/Web/HTTP/CSP>
10. Regulation (EU) 2016/679 (GDPR), Art. 5 (data minimisation) and Art. 17 (right to erasure).
    <https://eur-lex.europa.eu/eli/reg/2016/679/oj>

### Platform documentation

11. Supabase: *Row Level Security*. <https://supabase.com/docs/guides/database/postgres/row-level-security>
12. Supabase: *Securing your API / Data API hardening*. <https://supabase.com/docs/guides/api/securing-your-api>
13. Supabase: *Multi-Factor Authentication*. <https://supabase.com/docs/guides/auth/auth-mfa>
14. Supabase: *Enable CAPTCHA protection*. <https://supabase.com/docs/guides/auth/auth-captcha>
15. Supabase: *Edge Functions*. <https://supabase.com/docs/guides/functions>
16. Supabase: *Database Advisors / linter*. <https://supabase.com/docs/guides/database/database-linter>
17. Supabase: *Local development with the CLI*. <https://supabase.com/docs/guides/local-development>
18. PostgreSQL 17 documentation: *ALTER DEFAULT PRIVILEGES*, *Row Security Policies*, *Range Types / exclusion
    constraints*, *Explicit Locking*. <https://www.postgresql.org/docs/17/>
19. PostgREST documentation: *Transactions, response status and headers (`response.status`)*.
    <https://docs.postgrest.org/en/stable/references/transactions.html>
20. Cloudflare: *Pages: Headers*. <https://developers.cloudflare.com/pages/configuration/headers/>
21. Cloudflare: *Turnstile*. <https://developers.cloudflare.com/turnstile/>
22. libphonenumber-js (phone number parsing and E.164 formatting).
    <https://github.com/catamphetamine/libphonenumber-js>
23. zod (TypeScript schema validation). <https://zod.dev/>
24. gitleaks (secret scanning). <https://github.com/gitleaks/gitleaks>

### Pricing (doc 04, read on 2026-12-12)

25. Supabase pricing. <https://supabase.com/pricing>
26. Supabase compute and disk. <https://supabase.com/docs/guides/platform/compute-and-disk>
27. Supabase Edge Functions pricing. <https://supabase.com/docs/guides/functions/pricing>
28. Cloudflare Pages limits. <https://developers.cloudflare.com/pages/platform/limits/>
29. Cloudflare Turnstile plans. <https://developers.cloudflare.com/turnstile/plans/>

## 7.2 AI usage

The PoC was built with **Claude Code**, Anthropic's coding agent, in the Claude desktop app, using the model
**Claude Opus 5.5**. The project instructions in `CLAUDE.md` steered every session: security as the main focus, a
public repository, a testing policy and the documentation structure. The agent:

- planned the design with us
- wrote the migrations, Edge Functions, frontend, tests, CI and documentation
- ran the local stack and the tests
- reviewed its own work critically

Every result was checked by running the security test suite and the Supabase Security Advisor. Design decisions were
taken by us and are recorded with alternatives in `history/decisions.md`.

The agent also used sub-steps that were not typed by us: web searches, and a fetch agent that read the provider
pricing pages for doc 04. These are listed as derived prompts below.

## 7.3 Prompt index

Prompts are quoted as typed (typos included), or summarised where they contained the course assignment text, which is
not reproduced in this public repository.

| # | Date | Prompt | What it shaped |
|---|---|---|---|
| P1 | 2026-12-12 | *(Summarised.)* Pasted the course's documentation and use-case requirements and asked for a project plan for a secure cloud PoC | `CLAUDE.md`, `task.md` requirement map, docs skeleton |
| P2 | 2026-12-12 | "We will use supabase; Write into the Claude MD that this has to be a very secure project. -> we will do a Website where you can rent cars. (so mocking of https://www.billiger-mietwagen.de/) -- we need users/auth - small mock inventory - each use can only have two cars max at a time. each user needs to input a phone number and phone numbers are unique. - lets continue planing - what do we do where so everything that is wanted is also provided for the professor" | Use case, platform decision, security focus in `CLAUDE.md`, functional rules, `history/decisions.md` |
| P3 | 2026-12-12 | "1) overlaping 2) cant we do that on supabase too? 3) mock it 4) DefinitlyMietwagenAndNotAUebungsproject.com" (answers to planning questions: meaning of the two-car rule, hosting, SMS, brand name) | Two-car rule = overlapping in time; evaluation of Supabase hosting (rejected → Cloudflare Pages); mocked SMS; brand name |
| P4 | 2026-12-12 | "2) good - 3) yes 4) fix the definitely - about next -> do we have any planing left. do we need more descisions?" | Admin role with MFA, mocked email verification, manual CLI deployment, testing policy, remaining defaults |
| P5 | 2026-12-12 | "supabase is now installed - how to log in - then you can start with implementation" | Whole implementation: Supabase config, 3 migrations, seed, Edge Functions, React frontend, security tests (29), CI workflow |
| P6 | 2026-12-12 | "Please make a full critical review over everything and check if security particualar is o.k." | Security review with live probes against the local stack: 4 high, 4 medium and several low findings (doc 06 § 6.9) |
| P7 | 2026-12-12 | "Yes, fix them" | Fixes for all high and medium findings, new tests SEC-08/26/33/34/46, residual risks recorded |
| P8 | 2026-12-12 | "Committe die Änderungen im Arbeitsverzeichnis mit einer sinnvollen Commit-Nachricht." | Branch `poc-implementation` and commit (after a check for secrets in the staged changes) |
| P9 | 2026-12-12 | "Create PR" (app button) | Pull request with summary, review notes and residual risks |
| P10 | 2026-12-12 | "Auto-fix einschalten" (enable automatic fixing of CI failures) | CI watch; the first CI run then flagged a gitleaks false positive, which was fixed (runtime-generated test password, `.gitleaksignore`) |
| P11 | 2026-12-12 | "can you check that all docs files are filed out - so we can provide this to the prof" | Docs 01–07 written from the code, tests and decisions; pricing research for doc 04 |

### Derived prompts (issued by the agent, not typed by us)

| # | Purpose | Prompt (summary) | Result used in |
|---|---|---|---|
| D1 | Pricing research | Web searches for current Supabase and Cloudflare Pages / Turnstile pricing; fetch of the Supabase pricing and compute pages with a request for exact figures (plans, quotas, overage, compute add-ons, Pro-only security features) | Doc 04 |

### Not AI-generated

- The use-case idea, the security requirements and all design decisions (made by us when answering P2–P4).
- The choice of fixes after the review (P7).
- Account setup and deployment to the hosted services (done manually; see doc 02).
