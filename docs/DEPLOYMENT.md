# Deployment guide — ITCG HR Recruitment System

For whoever installs and runs the system on the company server (IT). It covers one
server running everything; the system is internal and small (tens of users), so that is
enough.

```
 browser ──HTTPS──▶ reverse proxy (nginx / IIS) ──HTTP──▶ API on 127.0.0.1:4100
                                                          ├─ /api/v1/…  the API
                                                          └─ everything else: the web app
                                                     ──▶ PostgreSQL 16+
                                                     ──▶ Microsoft Graph (SharePoint, email)
```

Two ways to run it: **Docker / Portainer** (section 12, one image + PostgreSQL), or Node.js
installed on the server as a service (sections 4–5). Sections 2, 3, 6–11 apply to both.

## 1. What the server needs

| Item                                  | Notes                                                                           |
| ------------------------------------- | ------------------------------------------------------------------------------- |
| Node.js 22 LTS or newer               | `node -v`                                                                       |
| pnpm 11 (`corepack enable`)           | installs exactly the versions in `pnpm-lock.yaml`                               |
| PostgreSQL 16 or newer                | its own database and user; not reachable from outside the server                |
| A company address + HTTPS certificate | e.g. `https://hr.itcgindia.com`                                                 |
| Outbound HTTPS                        | `login.microsoftonline.com`, `graph.microsoft.com`, the company SharePoint site |

## 2. Microsoft set-up (IT, once)

1. **Sign-in:** the two app registrations in `docs/auth/ENTRA_SETUP.md`, in the company
   tenant. On **HR Recruitment Web → Authentication → Single-page application**, add the
   redirect URI `https://hr.itcgindia.com/sign-in` (the address + `/sign-in`; the same is
   used after sign-out). Keep `http://localhost:5173/sign-in` only on a test registration.
2. **Documents:** the SharePoint app with `Sites.Selected`, write access to the one HR site.
3. **Email:** a sender mailbox (e.g. `hr-recruitment@…`) and the Graph application
   permission `Mail.Send` for the SharePoint app. Ideally limit it to that one mailbox with
   an Exchange application access policy.

## 3. Settings (`.env`)

Start from **`.env.production.example`** (every production value, with `<placeholders>`):
copy it to `.env` next to the code (or point `ENV_FILE` at a file elsewhere), readable
only by the service account, and fill in each `<…>`. The API refuses to start when a
required value is missing or unsafe (e.g. `AUTH_MODE=dev`, or an `http://` address in
production). The company time zone (India, `Asia/Kolkata`) and currency (INR) are set in
**Settings → Company settings**, not in this file. Values that **must** change for production:

| Setting                   | Production value                                                               |
| ------------------------- | ------------------------------------------------------------------------------ |
| `NODE_ENV`                | `production`                                                                   |
| `WEB_ORIGIN`              | the public address, e.g. `https://hr.itcgindia.com` (also used in email links) |
| `DATABASE_URL`            | the production database; a strong password                                     |
| `AUTH_MODE`               | `entra` (the API refuses `dev` in production)                                  |
| `ENTRA_*`, `VITE_ENTRA_*` | from step 2.1                                                                  |
| `VITE_ENTRA_REDIRECT_URI` | `https://hr.itcgindia.com/sign-in`, exactly as registered in step 2.1          |
| `STORAGE_PROVIDER`        | `sharepoint`, with the `SHAREPOINT_*` values                                   |
| `EMAIL_PROVIDER`          | `graph`, with `GRAPH_SENDER_MAILBOX`                                           |
| `EMAIL_ONLY_TO`           | **empty** once testing is over (otherwise only those addresses get emails)     |
| `WEB_DIST_DIR`            | `../web/dist` (the API serves the web app)                                     |
| `RATE_LIMIT_*`            | defaults are fine (300 a minute, 30 uploads per 10 minutes per person)         |

`VITE_…` values are written into the web app **when it is built**: change one, build again.

## 4. Install and build

```sh
git clone <repository> /opt/hr-recruitment      # or a folder on the Windows server
cd /opt/hr-recruitment
cp .env.example .env && edit .env               # step 3
pnpm install --frozen-lockfile
pnpm --filter @hr/web build                     # → apps/web/dist
pnpm --filter @hr/api build                     # → apps/api/dist/index.js
pnpm --filter @hr/api db:deploy                 # database changes (safe to repeat)
pnpm --filter @hr/api db:seed                   # roles, lists, templates (safe to repeat)
```

The first people (at least one Admin and the HR team): list them in `local-users.json`
(git-ignored; copy `local-users.example.json`) and run `pnpm users:local` — see
`docs/auth/ENTRA_SETUP.md` section 4. After that, admins add people in Settings → Users.

## 5. Run it as a service

Start command, from `apps/api`: `pnpm start` (= `node --enable-source-maps dist/index.js`).
It stops cleanly on SIGTERM (finishes requests, closes the database).

**Linux (systemd)** `/etc/systemd/system/hr-recruitment.service`:

```ini
[Unit]
Description=ITCG HR Recruitment
After=network.target postgresql.service

[Service]
User=hr-recruitment
WorkingDirectory=/opt/hr-recruitment/apps/api
ExecStart=/usr/bin/node --enable-source-maps dist/index.js
Restart=on-failure
Environment=ENV_FILE=/opt/hr-recruitment/.env

[Install]
WantedBy=multi-user.target
```

**Windows:** run the same command as a service with NSSM (or a scheduled task at start-up),
working folder `apps\api`, restart on failure.

Run **one** copy. Two copies are safe for emails (each email is claimed once) but request
limits would be counted per copy.

## 6. HTTPS (reverse proxy)

The API listens on plain HTTP on the server only; the proxy adds HTTPS. The API trusts
exactly **one** proxy in front of it (for the real visitor address in the audit log).

nginx:

```nginx
server {
  listen 443 ssl;
  server_name hr.itcgindia.com;
  ssl_certificate     /etc/ssl/hr.crt;
  ssl_certificate_key /etc/ssl/hr.key;
  client_max_body_size 30m;                 # largest upload + room
  location / {
    proxy_pass http://127.0.0.1:4100;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
  }
}
server { listen 80; server_name hr.itcgindia.com; return 301 https://$host$request_uri; }
```

IIS: URL Rewrite + Application Request Routing, one reverse-proxy rule to
`http://127.0.0.1:4100`, request size limit 30 MB.

## 7. Check it works

| Check                           | Expected                                                   |
| ------------------------------- | ---------------------------------------------------------- |
| `https://…/api/v1/health/ready` | `{"data":{"status":"ready","checks":{"database":"up"}}}`   |
| The log on start                | `Documents: SharePoint…`, `Emails: graph…`, no `TEST MODE` |
| Sign in with Microsoft          | the dashboard with your name                               |
| A test requisition              | the manager receives the email                             |

## 8. Backups (must be set up before real use)

| What      | How                                                                          | How often        |
| --------- | ---------------------------------------------------------------------------- | ---------------- |
| Database  | `pg_dump -Fc -d hr_recruitment -f hr_YYYY-MM-DD.dump`, copied off the server | nightly, keep 30 |
| Documents | SharePoint version history + the site's retention policy (IT)                | —                |
| `.env`    | a copy in the company password safe (it holds secrets)                       | on change        |

**Restore test, once a month:** restore last night's dump into a throwaway database
(`pg_restore -d hr_restore_test hr_….dump`), count requisitions and users, delete it.
A backup that was never restored is not a backup.

## 9. Monitoring

- Every 1–5 minutes, check `GET /api/v1/health/ready`; alert IT when it is not 200.
  (Health checks are never rate-limited.)
- Logs are one JSON line per request (with a request ID that users see in error messages);
  keep 30 days. They never contain sign-in tokens or file contents.
- Emails that could not be sent: `notification_outbox` rows with status `DEAD`
  (the reason is in `last_error`; every attempt in `notification_logs`). The server log
  also says "Email not sent; giving up".

## 10. Updating to a new version

```sh
cd /opt/hr-recruitment
pg_dump -Fc -d hr_recruitment -f before_update.dump    # backup first
git pull
pnpm install --frozen-lockfile
pnpm --filter @hr/web build && pnpm --filter @hr/api build
pnpm --filter @hr/api db:deploy && pnpm --filter @hr/api db:seed
systemctl restart hr-recruitment                       # or restart the Windows service
```

Then step 7. To go back: the previous version's code and `before_update.dump`.

## 11. Security checklist

- [ ] `NODE_ENV=production`, `AUTH_MODE=entra` (the API refuses to start otherwise)
- [ ] HTTPS only; port 4100 and PostgreSQL not reachable from outside the server
- [ ] `.env` readable only by the service account; secrets not in git
- [ ] `EMAIL_ONLY_TO` empty after testing
- [ ] Admin and Super Admin given to named people only
- [ ] Nightly backups running, one restore tested
- [ ] `pnpm audit --prod` shows no known vulnerabilities before each update

## 12. Docker / Portainer

Files: `Dockerfile` (one image: the API serving the built web app), `docker-entrypoint.sh`,
`docker-compose.portainer.yml` (the stack: the app + PostgreSQL, database not published).

**Start-up order, every time the container starts:** database changes
(`prisma migrate deploy`), system lists and email templates (the seed: never overwrites,
no test users in production), then the API. `RUN_MIGRATIONS=false` skips the first two.
Health check: `/api/v1/health/ready`. Runs as a non-root user. The image never contains
`.env`, `local-users.json` or documents (`.dockerignore`).

**Portainer → Stacks → Add stack → Repository** (this repository, compose path
`docker-compose.portainer.yml`), then under **Environment variables**:

| Variable                                                                          | Value                                                                                                                                                                               |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WEB_ORIGIN`                                                                      | `https://hr-recruitment.itcgapps.biz` (hyphen, never `_`; no `/` at the end)                                                                                                        |
| `POSTGRES_PASSWORD`                                                               | long, letters and digits only (it is put inside the database address)                                                                                                               |
| `MICROSOFT_TENANT_ID`, `MICROSOFT_CLIENT_ID`                                      | step 2.1, one app registration for the web app and the API; used for sign-in in the browser (**build time**) and by the API. The older names (`ENTRA_*`, `VITE_ENTRA_*`) still work |
| `MICROSOFT_REDIRECT_URI`                                                          | `https://hr-recruitment.itcgapps.biz/sign-in` (registered under **Single-page application**, not Web), or empty (= `WEB_ORIGIN/sign-in`)                                            |
| `SHAREPOINT_*`                                                                    | step 2.2; the secret only here                                                                                                                                                      |
| `MAIL_DRIVER`                                                                     | `graph` (with `GRAPH_SENDER_MAILBOX`, address only, and `EMAIL_FROM_NAME`) or `smtp` (with `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM`)     |
| `EMAIL_ONLY_TO`                                                                   | test addresses while testing, then **empty**                                                                                                                                        |
| optional: `APP_PORT` (4100), `APP_BIND` (127.0.0.1), `POSTGRES_USER`, `LOG_LEVEL` | see the comments in the stack file                                                                                                                                                  |

`NODE_ENV=production`, `AUTH_MODE=entra`, `DATABASE_URL` (pointing at the `postgres`
service, not `localhost`) and `WEB_DIST_DIR` are set by the stack file. A missing required
value stops the deploy with its name; a wrong one stops the container with the reason in its
log.

**HTTPS:** the proxy (Nginx Proxy Manager, Traefik, …) serves `https://hr-recruitment.itcgapps.biz`
and forwards to the app on port 4100, with the upload limit at 30 MB (section 6). The app
port is bound to `127.0.0.1` by default: set `APP_BIND=0.0.0.0` only if the proxy is on
another machine, or put the app on the proxy's Docker network instead.

**Building elsewhere:** `docker build -t <registry>/hr-recruitment:<version> --build-arg
VITE_ENTRA_TENANT_ID=… --build-arg VITE_ENTRA_SPA_CLIENT_ID=… --build-arg
VITE_ENTRA_API_SCOPE=… .`, push it, and set `APP_IMAGE` to that name. Behind a network that
inspects HTTPS (an antivirus or company proxy) add `--secret id=extra_ca,src=<its certificate.pem>`;
it is used only while building and is not kept in the image.

**The first people** (section 4): a `local-users.json` that also lists the departments and
designations they use (`"departments": [{ "code": "HR", "name": "Human Resources" }]`,
same for `"designations"`), because a new production database has none. Then:

```sh
docker cp local-users.json hr-recruitment-app-1:/tmp/users.json
docker exec hr-recruitment-app-1 ./node_modules/.bin/tsx prisma/local-users.ts /tmp/users.json
docker exec -u root hr-recruitment-app-1 rm /tmp/users.json
```

**Backups:** `docker exec hr-recruitment-postgres-1 pg_dump -U hr_app -Fc hr_recruitment > hr_YYYY-MM-DD.dump`
(section 8). The data is in the Docker volume `hr-recruitment_hr_pgdata`: never delete the
stack with "remove volumes".

**Updating:** back up, then in Portainer **Pull and redeploy** (with "Re-pull image / rebuild").
The new container applies database changes itself on start.
