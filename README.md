# HR Recruitment Management System

Internal hiring requisitions, candidate management, historical import and employee referrals.
Developed by **ITCG Solutions Pvt Ltd**.

> Status: under development, level by level. See [`docs/PROGRESS.md`](docs/PROGRESS.md).

## Prerequisites

- Node.js 22+ (developed on 24.x)
- pnpm 11 (`npm install -g pnpm`)
- Docker Desktop (running)

## Quick start (development)

```bash
pnpm install                 # install all workspace packages
cp .env.example .env         # create your local environment file
pnpm services:up             # start PostgreSQL (localhost:55432) + Mailpit in Docker
pnpm db:migrate              # create/update database tables
pnpm db:seed                 # insert system data + fake dev users
pnpm dev:web                 # frontend  → http://localhost:5173
pnpm dev:api                 # backend   → http://localhost:4100/api/v1
```

Check the backend is running:

| URL                                       | Meaning                                         |
| ----------------------------------------- | ----------------------------------------------- |
| http://localhost:4100/api/v1/health       | the API process is running (`200`)              |
| http://localhost:4100/api/v1/health/ready | the API can reach the database (`200` or `503`) |

Sign-in: in development (`AUTH_MODE=dev`) the app sends the chosen test user's employee code
in the `X-Dev-User` header (`GET /api/v1/auth/dev-users` lists them). Production uses Microsoft
sign-in (`AUTH_MODE=entra`). Setup: [docs/auth/ENTRA_SETUP.md](docs/auth/ENTRA_SETUP.md).

## Tests

`pnpm test` runs all automated tests: the API tests and the web screen tests (a simulated
browser with a fake API). Database tests use a **separate database**,
`hr_recruitment_test`, which is dropped and rebuilt (migrations + seed) at the start of
every run, so your development data is never touched. Docker must be running.

## Repository layout

```
apps/
  web/          React + Vite frontend
  api/          Node.js + Express backend (and email worker)
packages/
  shared/       Code used by both: roles, statuses, validation schemas
docs/
  PROGRESS.md   What is done, test results, pending work
  DECISIONS.md  Architecture decisions and change requests
  Change_Audit_Log.docx   Word audit log of every change (generated)
  change-log/changes.json Source entries for the audit log
  srs/          Requirements documents
docker-compose.yml   Local PostgreSQL and Mailpit
.env.example         Template of all configuration variables
```

## Common scripts (run from repository root)

| Command                                                  | Purpose                                                             |
| -------------------------------------------------------- | ------------------------------------------------------------------- |
| `pnpm typecheck`                                         | Type-check every package                                            |
| `pnpm lint`                                              | Lint the whole repository                                           |
| `pnpm format` / `pnpm format:check`                      | Format / verify formatting                                          |
| `pnpm services:up` / `services:down` / `services:status` | Manage Docker services                                              |
| `pnpm dev:web` / `pnpm dev:api`                          | Run frontend / backend in watch mode                                |
| `pnpm changelog:build`                                   | Regenerate `docs/Change_Audit_Log.docx`                             |
| `pnpm test`                                              | Run automated tests (database tests need `services:up` + `db:seed`) |
| `pnpm db:migrate` / `pnpm db:status`                     | Apply migrations / show migration status                            |
| `pnpm db:seed`                                           | Insert system data and development users (safe to re-run)           |
| `pnpm db:studio`                                         | Browse the database in Prisma Studio (web UI)                       |
| `pnpm users:local`                                       | Add/update real people from `local-users.json` (git-ignored)        |
| `pnpm db:reset`                                          | ⚠️ Delete all data and rebuild the database (development only)      |
