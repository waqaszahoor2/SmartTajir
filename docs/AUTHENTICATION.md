# SMART TAJIR Authentication

## First-owner setup

`POST /api/v1/auth/setup-owner` creates the first Owner account. It is
available only when no Owner role or Owner user assignment exists.

## Login

`POST /api/v1/auth/login` verifies an Argon2id password. Successful login
revokes existing sessions and creates a new server-managed random session.
Login attempts are rate-limited by client address and normalized username.

## Cookies

- `smart_tajir_session`: HTTP-only, Secure in production, SameSite=Strict,
  scoped to `/api`.
- `smart_tajir_csrf`: SameSite=Strict, readable by same-origin frontend code,
  scoped to `/`, and returned with login/setup so the frontend can send
  `X-CSRF-Token`.

The session and CSRF raw secrets are never written to the database. Only
SHA-256 hashes are stored.

## Session endpoints

- `GET /api/v1/auth/me`
- `GET /api/v1/auth/sessions`
- `POST /api/v1/auth/logout`
- `DELETE /api/v1/auth/sessions/{session_id}`

Logout and session revocation require matching CSRF cookie and header values.
Expired or revoked sessions are rejected. Mutations accept the exact same
origin or an explicitly configured CORS origin.

## Audit events

Authentication events include owner setup, blocked setup, login success,
login failure, login block, logout, and session revocation.
