# Mobile API contract

The mobile app uses existing REST response envelopes:
- Success: `{ "success": true, "data": ... }`
- Failure: `{ "success": false, "error": { "code", "message" } }`

Native bearer authentication:
- `Authorization: Bearer <session-token>`
- Mutation header: `X-CSRF-Token: <csrf-token>`

Mobile endpoints:
- `POST /api/auth/google` — verify Google ID token and create a native session.
- `POST /api/auth/mobile/login` — development-only bearer password login.
- `POST /api/auth/mobile/logout` — revoke native session.
- `GET /api/auth/me` — restore identity and branch assignments.

Existing operational endpoints under `/api/tasks`, `/api/orders`, `/api/kitchen`, `/api/payments`, `/api/shops`, `/api/menu`, `/api/inventory`, `/api/employees`, `/api/admin` and `/api/notifications` remain the authoritative contracts.

Do not send client-provided role, branch ownership or final price for authorization. The backend derives identity and enforces branch scope.
