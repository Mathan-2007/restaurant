# RestaurantOS next-agent handover

Updated: 29 November 2026

## Objective

Continue the active goal from `docs/FINAL_IMPLEMENTATION_PROGRESS.md` and the user-provided “RestaurantOS — Final Implementation, Repair and Production Readiness” brief. Do not treat the Metro incident as the end of the requested work.

## Current workspace state

- Repository root: `/home/mathan/Desktop/new_os_build_by_me`.
- Current code contains uncommitted Phase 2 order authorization, seating migration and mobile order entry changes.
- Metro was restarted as a LAN server on port 8081. The connected Android device can reach the packager at `10.217.91.160:8081`.
- Backend development server is listening on port 4000. `adb reverse tcp:4000 tcp:4000` is configured for this device.
- Physical device: Realme RMX3997IN, serial `4P8L6L6XHEW8U8LV`.
- Debug APK: `mobile/android/app/build/outputs/apk/debug/app-debug.apk`.
- Actual native screenshot: `artifacts/native/waiter-dashboard-2026-11-29.png`.
- No working-database migration was run. Disposable MySQL test DB is `restaurantos_mobile_test` on 13318.

## Latest verified checks

- Backend: Prisma validate/generate, `npm run lint`, `npm run build`, integration suite (49 passed, 0 skipped).
- Frontend: lint and production build passed.
- Mobile: strict TypeScript passed; Android debug Gradle build passed and installed.
- Device: Metro bundle loaded and the authenticated Waiter dashboard rendered. The remaining roles and full mutations were not tested on-device.

## Code changes in progress

- `backend/src/modules/orders/orders.routes.ts`: server-authoritative active `ORDER_TAKING` check inside the order transaction; optional table-free dine-in; seating field; legacy table selection retained.
- `backend/prisma/schema.prisma` and `backend/prisma/migrations/20261129210000_order_seating_reference/`: safe nullable seating field.
- `backend/tests/workflows.test.ts`: assignment and seating API coverage; fixture users are removed from branch assignment after their timing tests so task roster expectations remain isolated.
- `mobile/src/components/OrderTakingInterface.tsx`: customer details required, table selector removed, optional Waiter seating text, retry key reused in screen lifetime.
- `mobile/src/screens/DashboardScreen.tsx` and `CashierHomeScreen.tsx`: new-order UI gate follows current assigned ORDER_TAKING task.

## Exact next task

Implement separate `CustomerVisit` persistence and APIs:

1. Add an additive Prisma model/migration with a unique visit number, branch, order type, customer name/mobile, optional seating reference, opener, timestamps and status. Do not deduplicate by phone.
2. Link new orders to visits with a nullable relation so historical orders remain intact. Keep old order endpoints backward compatible.
3. Add branch-scoped visit creation/list/detail APIs with idempotency, pagination, search, and separately computed outstanding payment and fulfillment states.
4. Test same phone creates independent visits, same idempotency key replays one visit, cross-branch access is denied, partial payments remain ongoing, and takeaway completion waits for handover.
5. Replace the Cashier and Waiter order list with a shared native two-column customer visit grid and focused visit workspace; use existing native architecture and Expo SDK 58.1 docs before API-sensitive changes.
6. Then continue shared schedules/task timing, Chef revisions, Manager/Admin coverage, security audit, CI and all-role Android journeys.

## Guardrails

- Never reset/drop/seed or run mutating tests on the working restaurant database.
- Never edit applied migrations; use timestamped forward migrations and test only on disposable MySQL first.
- Do not claim five-role native verification until all five native journeys actually run and screenshots are retained.
- Keep `FINAL_IMPLEMENTATION_PROGRESS.md`, `FINAL_FEATURE_MATRIX.md`, `FINAL_TEST_RESULTS.md`, `FINAL_SECURITY_AUDIT.md` and this handover current after each major batch.
- No commit has been created for this batch.
