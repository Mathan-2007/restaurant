# Final implementation feature matrix

Updated: 29 November 2026

Statuses are scoped to the acceptance area. `VERIFIED WORKING` requires test or runtime evidence; presence in source alone is not verification.

| Feature area | Status | Evidence / gap |
|---|---|---|
| Five role enum and role names | VERIFIED WORKING | Existing backend role enum and tests. |
| Backend branch authorization | VERIFIED WORKING | Existing `requireShop` checks employee/manager branch assignment; order route tests use branch-linked fixtures. Full endpoint audit remains. |
| ORDER_TAKING task authorization for creating orders | VERIFIED WORKING | Server-side assignment, membership, state and time checks; active/unassigned/future/expired/fake-client-time tests pass. |
| Table-free dine-in order creation | VERIFIED WORKING | API and mobile entry allow no table; integration tests create two visits with the same seating reference. |
| Optional seating reference and historical table compatibility | VERIFIED WORKING | Nullable additive migration; legacy table/session path retained. Verified against disposable MySQL only. |
| Customer visit as a separate entity | NOT IMPLEMENTED | Current identifier remains the unique order number; multiple orders cannot yet share a visit workspace. |
| Cashier customer grid, search, pagination and workspace | NOT IMPLEMENTED | Existing screen remains a recent order list and payment detail modal. |
| Waiter customer grid/workspace and payment request flow | PARTIALLY IMPLEMENTED | Existing native dine-in order flow remains; table selection removed. No visit workspace or cashier notification flow. |
| Persistent, cross-restart idempotency for mobile order retries | PARTIALLY IMPLEMENTED | Order entry reuses a request key while the current screen instance is open. Durable operation-key persistence across app restart remains. |
| Separate payment and fulfillment lifecycle | PARTIALLY IMPLEMENTED | Existing backend payment records and order statuses are separate records; full acceptance coverage for partial payment/takeaway handover remains. |
| Shared staff dashboard and today's schedule | PARTIALLY IMPLEMENTED | Native dashboards exist and Waiter dashboard ran on device. Strict today-only filtering, all-role UI/runtime verification and schedule resume behavior remain. |
| Task instructions/checklist/evidence/completion | PARTIALLY IMPLEMENTED | Backend and native task capabilities exist; complete active-window evidence behavior and audited reopen flow require further tests. |
| Chef kitchen grid/revisions/sound | PARTIALLY IMPLEMENTED | Existing native kitchen screen/API remains. Distinct sound and complete revision acknowledgement/print evidence not verified. |
| Manager scheduling and operational controls | PARTIALLY IMPLEMENTED | Existing backend/web/native capabilities; not all requested manager screens and role-isolation journeys verified. |
| Admin control center | PARTIALLY IMPLEMENTED | Existing overview/branch/employee/finance surfaces; full native financial write workflows and release verification remain. |
| Socket.IO auth/branch/reconnect/deduplication | PARTIALLY IMPLEMENTED | Existing foundation and backend tests; all required event types and native reconnect journeys not verified in this batch. |
| Payment integrity and manual verification | PARTIALLY IMPLEMENTED | Existing manual cash/UPI/card routes and automated coverage; full concurrent tender/refund/reconciliation acceptance suite still required. |
| Full endpoint/security and dependency audit | NOT VERIFIED | Existing audit notes report backend Prisma tooling advisories; fresh dependency audit and comprehensive endpoint review remain. |
| Backend automated test suite | VERIFIED WORKING | 49 tests passed, 0 skipped on disposable MySQL after migrations. |
| Frontend lint and build | VERIFIED WORKING | `npm run lint` and `npm run build` passed. |
| Mobile strict TypeScript check | VERIFIED WORKING | `npm run typecheck` passed after the native order-entry changes. |
| Android debug APK | VERIFIED WORKING | Gradle `assembleDebug` passed; APK installed on the connected Android device. |
| Native five-role end-to-end workflow | NOT VERIFIED | The Waiter dashboard rendered; device interaction with all five roles and order/payment/kitchen mutations remains. |
| Signed release APK/AAB and production credentials | BLOCKED | Release signing and external OAuth/push/provider credentials are not available in this workspace. |
