# Microsoft Entra ID sign-in: setup guide

This guide is for the ITCG Microsoft 365 / Entra ID administrator. It is needed
before the system can use `AUTH_MODE=entra` (required in production). Until
then, development uses `AUTH_MODE=dev` (pick a test user).

You create **two app registrations** in the Entra admin centre
(<https://entra.microsoft.com> → Identity → Applications → App registrations).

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
   - `http://localhost:5173` (development)
   - the production URL, e.g. `https://hr.itcgindia.com` (when known)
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

## 4. Settings summary (`.env`)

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
