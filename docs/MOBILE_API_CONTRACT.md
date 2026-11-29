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

Cashier takeaway creation accepts optional `customerName` (2–100 characters) and `customerPhone` (7–20 characters) on `POST /api/orders/:shopId`; the native cashier flow collects and sends both. These values are returned with order details. The `20261129200000_order_customer_contact` migration adds nullable fields so existing orders and API clients remain valid. Checkout totals come from `GET /api/payments/:shopId/:orderId/checkout`; manual collections use `POST /api/payments/:shopId/:orderId/pay` with an idempotency key. The server remains authoritative for payment eligibility, balance and order state.

Do not send client-provided role, branch ownership or final price for authorization. The backend derives identity and enforces branch scope.

## Task timing contract update
`POST /api/tasks/:shopId/:taskId/complete` uses server time for every ordinary task, including written tasks without checklists. Completion is rejected before `max(scheduledStart, scheduledEnd - 5 minutes)` with `TASK_COMPLETION_TOO_EARLY`, and after `scheduledEnd` with `TASK_DEADLINE_PASSED`. The client clock only informs the UI; it does not authorize completion. Manager extension/reopening exceptions are not yet represented in this contract and remain unimplemented.
