# RestaurantOS next-agent handover

Updated: 30 November 2026

## Objective

Continue the active goal and user-provided “RestaurantOS — Final Implementation, Repair and Production Readiness” brief. The initial Metro bind issue was fixed; a later device-to-Metro connection interruption was observed while Metro is currently reachable from the host. The product work is not complete. Refer to `docs/FINAL_IMPLEMENTATION_PROGRESS.md`, `docs/FINAL_FEATURE_MATRIX.md`, `docs/FINAL_TEST_RESULTS.md` and `docs/FINAL_SECURITY_AUDIT.md`.

## Workspace and runtime

- Repository: `/home/mathan/Desktop/new_os_build_by_me`.
- Existing app uses Expo SDK 58.1 / React Native 0.88 and React Navigation. Do not replace it with a WebView/router migration.
- Metro must use LAN host mode on port 8081 for the connected Android device.
- Connected physical device: Realme RMX3997IN, serial `4P8L6L6XHEW8U8LV`.
- Backend local API: port 4000; Android USB reverse: `adb reverse tcp:4000 tcp:4000`.
- Debug APK: `mobile/android/app/build/outputs/apk/debug/app-debug.apk`.
- Actual Waiter screenshot: `artifacts/native/waiter-dashboard-2026-11-29.png`.

## Database safety and migrations

- Working database: `restaurant_management` on port 3306. Never use it for tests.
- Test DB: isolated disposable MySQL `restaurantos-mobile-test-mysql`, `restaurantos_mobile_test` on port 13318.
- Pre-migration backup: `/home/mathan/restaurantos-backups/restaurant_management-20261129-pre-customer-visits.sql.gz`; SHA-256 is recorded in the progress/security docs.
- Backup restore was performed in a separate disposable DB. All 74 table row counts matched the source before migration.
- Three forward-only migrations were deployed to the working DB after the restore check; working `prisma migrate status` reports up to date.
- Do not reset, drop, destructively seed, delete database volumes or modify applied migration files.

## Current implementation and latest checks

- Backend order/visit creation checks active ORDER_TAKING membership/status/window using server time.
- Dine-in allows no table; optional seating text and legacy table/session paths are preserved.
- `CustomerVisit` APIs and schema support unique independent visits, idempotent creation, search/pagination, detail, nullable linked historical orders and separate payment/fulfillment aggregates.
- Native Waiter/Cashier visit grid/workspace is present; unpaid order edit controls are implemented. Backend now verifies Waiter own dine-in and Cashier own takeaway edits and creates revision records.
- Backend suite: 52 passed, 0 skipped on disposable MySQL, including authenticated socket delivery of `payment.requested` to Cashier. Backend lint/build, frontend lint/build and mobile typecheck pass. Expo Doctor passed 20/20 earlier. Android `assembleDebug` passes; latest APK SHA-256 `32a00e7f8cc74d0693901d1a00584b06ff2410ec34e40422695b5caa415038ec` (292,323,385 bytes).
- The prior installed-app session rendered a real Manager account at Restaurant Branch 2 read-only; a later reinstall/deep-link opened the login screen. No isolated test credentials are available in the device session, so do not use a live account for mutations.
- Waiter and Manager dashboards have rendered on-device. Cashier, Chef and Admin screens, visit/payment/task mutations and end-to-end interactions are not verified.
- Current Manager capture: `artifacts/native/manager-dashboard-2026-11-30.png`. Historical Waiter capture contains a pre-migration visit error and is not passing visit-workspace evidence.
- npm audit: backend four high Prisma tooling advisories; Prisma 7.10.1 major upgrade suggested. Frontend four moderate and mobile three moderate advisories. No forced upgrades.

## Exact next tasks

1. Test SecureStore idempotency replay across process termination/relaunch on an isolated Android test account; exercise visit/order/edit/payment and takeaway handover controls on-device.
2. Verify Cashier `payment.requested` alert/refresh and payment/fulfillment sequencing on native Android.
3. Verify the shared Waiter/Cashier/Chef schedule on-device: today-only branch timezone filtering, overnight tasks, member completion colors, one-row FlatList and active-task auto-scroll. Then test Chef revision acknowledgement/sound and Cashier/Chef checklist/photo controls through the full active window and final-five-minute completion boundary. Physically verify the Manager task editor, live schedule refresh and overdue reopen using an isolated role account.
4. Continue Chef and Admin gaps from the final brief. Manager task editor now supports per-item optional checklists and branch-timezone overnight schedules, but those changes still need on-device verification with a disposable Manager test account. Avoid claiming all requested screens are complete based on partial current implementations.
5. Verify Admin period/date selection and branch timezone on Android with a safe Admin test account; capture a genuine Admin screenshot. The UI now supports today, yesterday, week, month, last month and custom dates, but the report interaction remains unverified on-device. Continue identifying/implementing the missing Admin modules in the final brief.
6. Provision/use isolated test accounts against the disposable DB for Android mutations across all roles; capture genuine device screenshots for Cashier and Chef as well as workflow evidence. The current device app was left on the Manager dashboard.
7. Verify Admin Payroll and Refunds screens on Android with isolated test credentials. Backend lifecycle/authorization and native builds pass; no Admin writes have been tried on the physical device. Continue remaining Admin work (attendance, backup and reports), plus device verification for Finance/Payroll/Refunds/Procurement. Procurement UI is connected to existing APIs but has not been exercised on-device.
8. Run the new GitHub Actions workflow after push; review Prisma 7 migration compatibility and dependency advisories without `npm audit fix --force`.

## Latest mobile batch (30 November)

- `mobile/src/services/api.ts` now derives stable request identities and persists idempotency keys to Expo SecureStore for create-visit, create-order and collect-payment requests. Key cleanup follows confirmed success or definitive non-retryable 4xx responses; ambiguous errors retain the key.
- Order revision PATCH is also idempotent: backend atomically stores the request fingerprint and public result with the edit; tests verify exact retry replay and changed-body conflict. Mobile editor uses a persisted operation key scoped to the order and exact payload.
- Expo SDK 58 config now uses the `expo-splash-screen` plugin and includes SDK-compatible `expo-crypto`, `expo-system-ui`, and `react-native-worklets`. Android prebuild regenerated the ignored native project.
- Typecheck passed; Expo Doctor previously passed 20/20. The latest Gradle debug build passes. Current APK: `mobile/android/app/build/outputs/apk/debug/app-debug.apk` (292,323,385 bytes; SHA-256 `32a00e7f8cc74d0693901d1a00584b06ff2410ec34e40422695b5caa415038ec`).
- Cashier and Chef task checklist/photo controls are enabled throughout the active assignment interval, with completion alone gated by the final five minutes. The photo API rejects uploads after scheduled end; active and expired cases are covered in the disposable integration test.
- Added Cashier subscription to the authenticated `payment.requested` socket event. The client de-duplicates it, alerts and refreshes the queue. Isolated socket integration assertion confirms delivery to an authorized Cashier branch session; native alert behavior remains unverified.
- Latest APK was installed on the connected Realme. The old Metro URL `10.217.91.160:8081` became stale when USB tether changed the host address to `10.128.182.28`; restarting Metro and opening the current dev-client URL loaded the JS bundle. The current screen is login; earlier read-only Manager dashboard/process-relaunch evidence is saved as `artifacts/native/manager-dashboard-2026-11-30.png`.
- Waiter/Cashier/Chef now share `mobile/src/components/OperationalTaskSchedule.tsx` and `mobile/src/hooks/useLiveClock.ts`. Branch-day overlap/status logic is in `mobile/src/utils/operationalSchedule.ts`; pure boundary checks and mobile typecheck/export/build passed. Role-specific schedule behavior has not yet been exercised on-device.
- Added `.github/workflows/restaurantos-ci.yml` for isolated MySQL backend verification, frontend checks, native Android debug builds and advisory reporting. YAML parses locally; workflow has not executed in GitHub since the branch remains unpushed.
- Next reliability step: test retry with the same key across process termination/relaunch on an isolated test account, then exercise create/edit/payment mutations on Android. Do not use production orders/payments for verification.
- Device launch/process restart is now verified for read-only Manager flow; SecureStore operation replay and native order/payment mutations are still pending.
7. Add/verify CI, signed release preparation, and document credential/printer/production infrastructure blockers.

## Guardrails

- Keep historical records and backward compatibility.
- Run tests only against port 13318 disposable MySQL.
- Use official Expo versioned docs before Expo/React Native API-sensitive changes.
- No fake production data, no gateway integrations, no exposed credentials and no unverified success claims.
- No commit has been created for the current batch.

- Admin Overview/Finance gained six report periods (Today, Yesterday, This week, This month, Last month, Custom). Selected-branch ranges use its timezone; all-branch uses the labeled business default. Custom range applies only after valid YYYY-MM-DD dates are confirmed. Mobile typecheck, Android export, debug APK build and `git diff --check` pass; this interaction has not been tested on-device.

- Native Admin now has a Payroll tab. It creates drafts using an active assigned employee, displays branch/user labels from the list API, and requests an audit reason for approval and payment. Integration test, backend lint/build, mobile typecheck, Expo export and Android debug build pass. Device payroll workflow remains unverified.

- Admin Refunds tab now reads existing branch-scoped refund/payment context and submits approvals/rejections to the existing audited route. Tender selection follows the original payment; UPI/card require manual payout references. All-branch scope includes archived branch history. Admin listing/approval is in integration coverage; device interaction remains unverified.

- Admin Finance now creates expenses, filters listed expenses by the selected date range and branch, approves with a reason, and settles approved unpaid records separately. UPI/card settlement requires a reference. Backend range coverage and all build checks pass; no expense UI write was tested on the physical device.

- Admin Procurement now provides native supplier management, purchase drafting from branch inventory, reasoned purchase approval/rejection, idempotent supplier settlement, and purchase-create replay safety. The `20261130200000_purchase_create_idempotency` migration is applied. Exact retry replay and changed-body conflict are covered in the disposable integration suite. Fresh backup `/home/mathan/restaurantos-backups/restaurant_management-20261130-pre-purchase-idempotency.sql.gz` restored and verified before deployment; all 74 business-table row counts remain unchanged.
