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
pnpm services:up             # start PostgreSQL + Mailpit in Docker
pnpm dev:web                 # frontend  → http://localhost:5173
pnpm dev:api                 # backend   (real server from Level 4)
```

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

| Command                                                  | Purpose                                 |
| -------------------------------------------------------- | --------------------------------------- |
| `pnpm typecheck`                                         | Type-check every package                |
| `pnpm lint`                                              | Lint the whole repository               |
| `pnpm format` / `pnpm format:check`                      | Format / verify formatting              |
| `pnpm services:up` / `services:down` / `services:status` | Manage Docker services                  |
| `pnpm dev:web` / `pnpm dev:api`                          | Run frontend / backend in watch mode    |
| `pnpm changelog:build`                                   | Regenerate `docs/Change_Audit_Log.docx` |
