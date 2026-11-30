# Final implementation security audit

Updated: 30 November 2026

This is a scoped audit of recent order/visit changes, not a security certification of the whole application.

| Control | Status | Evidence / remaining work |
|---|---|---|
| Authentication and session validation on order routes | VERIFIED IN SCOPE | Existing `requireAuth` and active-session lookup; revoked-session integration tests pass. |
| Branch scope for order/visit read/write | VERIFIED IN SCOPE | `requireShop` plus cross-branch CustomerVisit request test. Full route-by-route object authorization review remains. |
| ORDER_TAKING membership/state/time | VERIFIED | Parameterized SQL validates branch/task/member state and server-clock interval; matching task row is locked during new order creation. Missing/future/expired/spoof tests pass. |
| Visit/order/payment/procurement replay | PARTIAL | Server idempotency exists for visit/order creation, payment collection, order edits and purchase creation. Mobile persists create/edit/payment/purchase request keys in SecureStore. Exact order-edit and purchase replay plus mismatched-body conflicts are integration-tested; process-restart replay remains unverified on device. |
| Revision ownership | VERIFIED IN SCOPE | Waiter edits are limited to own dine-in order; Cashier to own takeaway; version/status/payment checks remain. Integration tests verify Cashier ownership and cross-role denial. Full manager override review remains. |
| SQL injection | PARTIAL REVIEW | New SQL is Prisma tagged-template parameterized. Full raw-query and endpoint audit remains outstanding. |
| Payment concurrency, overpayment and refunds | PARTIAL REVIEW | Existing amount/payment checks and suite coverage remain; full concurrent tender/refund/reconciliation matrix remains. |
| Socket authorization/revocation/reconnect | PARTIAL REVIEW | Existing branch/session coverage and client dedupe foundation; event-wide review and on-device reconnect remain. |
| Upload privacy/validation | PARTIAL REVIEW | Existing task-photo tests; exhaustive content/type/size/rate-limit and private-download audit remains. |
| Manager task reopen authorization and audit | VERIFIED IN SCOPE | New route requires Manager role, assigned branch, expired unresolved task, a future extended deadline and reason; workflow test verifies cross-branch denial, duplicate rejection and audit before/after values. Full task-route audit remains outstanding. |
| Mobile request replay | PARTIAL REVIEW | Create-visit/order/edit/payment requests persist idempotency keys in SecureStore before sending. Backend order-edit key/fingerprint/result handling is covered by isolated integration tests. App-restart replay remains unverified on device. |
| Dependency audit | ACTION REQUIRED | `npm audit` reports four high backend findings (`prisma`, `@prisma/config`, `deepmerge-ts`, `effect`) through Prisma 6.18 tooling. npm points to Prisma 7.10.1, a major update; no forced upgrade was attempted. Frontend has four moderate findings (`glob`, `minimatch`, `workbox-build`, `vite-plugin-pwa`); mobile has three moderate findings. Expo's offered automatic remediation crosses a major SDK version, so it was not applied. Review compatibility and update in a dedicated dependency change. |
| Secrets and production configuration | NOT VERIFIED | No credentials were printed or added. Production OAuth, HTTPS, push and signing setup require external configuration. |
| Backup/recovery | VERIFIED FOR PRE-MIGRATION SNAPSHOTS ONLY | Earlier backup SHA-256 `826be04b45922370ddf9f5dbb9aaedbee2b1ad007c4950367fcc65907fc5cd93`; latest pre-purchase-idempotency backup SHA-256 `29e20cea94aa8dec0b1d83e7921e6b91df83c5a477a80d38791a4ea4277c42d9`. Both were restored to separate disposable MySQL instances and table counts compared; latest post-migration comparison confirms all 74 business-table row counts match. Production recovery procedures/regular backups still need operational setup. |

Tests and automated database mutations use only disposable MySQL on port 13318. Four additive forward migrations were applied to the working database only after verified backup/restore checks. No payment gateway was introduced.
