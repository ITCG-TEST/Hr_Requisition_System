# Microsoft Entra ID sign-in: setup guide

This guide is for the ITCG Microsoft 365 / Entra ID administrator. It is needed
before the system can use `AUTH_MODE=entra` (required in production). Until
then, development uses `AUTH_MODE=dev` (pick a test user).

You create **two app registrations** in the Entra admin centre
(<https://entra.microsoft.com> → Identity → Applications → App registrations).

> **One registration is also fine** (this is how ITCG's test tenant is set up): use the same
> application for both parts. Do section 1 (Expose an API, `access_as_user`, token version 2)
> and section 2 steps 2 and 4 (Single-page application redirect URI, permission to its own
> `access_as_user` scope, admin consent) on that one app. Then all client IDs in `.env` are the
> same ID.
>
> **Use a registration of its own.** Never reuse the registration of another product (e.g. App Hub):
> changing its secret, token version or Application ID URI can break that product.
>
> **No client secret is needed for sign-in.** Never paste a secret into chat or e-mail. If one
> is exposed, delete it in _Certificates & secrets_ and create a new one.

## 1. The API ("HR Recruitment API")

1. **New registration** → Name `HR Recruitment API` → Accounts in **this organizational directory only** → Register.
2. Copy **Application (client) ID** → `ENTRA_API_CLIENT_ID`.
   Copy **Directory (tenant) ID** → `ENTRA_TENANT_ID`.
3. **Expose an API** → Application ID URI → accept `api://<client-id>` → this is `ENTRA_API_AUDIENCE`.
4. **Expose an API → Add a scope**: name `access_as_user`, who can consent: **Admins only**, display name "Access HR Recruitment System".
5. **Manifest**: set `"requestedAccessTokenVersion": 2` (older portals: `"accessTokenAcceptedVersion": 2`).
   The API only accepts v2 tokens (issuer `https://login.microsoftonline.com/<tenant>/v2.0`).

## 2. The web app ("HR Recruitment Web")

1. **New registration** → Name `HR Recruitment Web` → this directory only.
2. **Authentication → Add a platform → Single-page application**, redirect URIs:
   - `http://localhost:5173/sign-in` (development; Microsoft returns users to this page)
   - the production address + `/sign-in`, e.g. `https://hr.itcgindia.com/sign-in` (when known)
3. Copy its **Application (client) ID** → `VITE_ENTRA_SPA_CLIENT_ID`; tenant ID → `VITE_ENTRA_TENANT_ID`.
4. **API permissions → Add → My APIs → HR Recruitment API → `access_as_user`** → **Grant admin consent**.
5. `VITE_ENTRA_API_SCOPE` = `api://<api-client-id>/access_as_user`.
6. No client secret is needed: the browser uses the secure PKCE flow.

## 3. Who can sign in

- Optional but recommended: in **Enterprise applications → HR Recruitment Web → Properties**, set
  **Assignment required = Yes** and assign the ITCG staff group.
- Signing in to Microsoft is not enough. The person must also exist in the HR system's
  `users` table (active). The first time they sign in, the system matches them by **email**
  and remembers their Microsoft account ID. After that, only the account ID is used.
- Someone not in the HR system gets "Your account is not set up in the HR system", and the
  attempt is recorded in the audit log.

## 4. Adding the people who may sign in (until the Admin screen exists)

Copy `local-users.example.json` to `local-users.json` (git-ignored), list each person's
employee code, name, work email, designation code, roles and manager, then run:

```bash
pnpm users:local
```

It can be re-run safely. Roles are set to exactly what the file says.

## 5. Settings summary (`.env`)

```dotenv
AUTH_MODE=entra
ENTRA_TENANT_ID=<directory (tenant) ID>
ENTRA_API_CLIENT_ID=<HR Recruitment API client ID>
ENTRA_API_AUDIENCE=api://<HR Recruitment API client ID>
VITE_ENTRA_TENANT_ID=<directory (tenant) ID>
VITE_ENTRA_SPA_CLIENT_ID=<HR Recruitment Web client ID>
VITE_ENTRA_API_SCOPE=api://<HR Recruitment API client ID>/access_as_user
```

None of these values are secrets (they are IDs), but they are still kept out of git in `.env`.

After filling these in, restart `pnpm dev:api` and `pnpm dev:web`. The sign-in page then shows
**Sign in with Microsoft**. To go back to test users, set `AUTH_MODE=dev`.
