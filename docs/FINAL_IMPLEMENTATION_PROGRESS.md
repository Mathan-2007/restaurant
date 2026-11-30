# RestaurantOS final implementation progress

Updated: 30 November 2026

This tracker records verified progress toward the user-provided final implementation brief. A status applies only to the specific scope in its row.

| Phase / area | Status | Verified work and remaining scope |
|---|---|---|
| Phase 1: repository and baseline | VERIFIED | Existing native app, Express/Prisma backend, migrations, instructions and tests inspected. Full suite now passes 51 tests with no skips on isolated disposable MySQL. |
| Phase 2: ORDER_TAKING authorization | VERIFIED (backend) | New order/visit creation requires active branch assignment, active membership, eligible member/task status and server time inside the scheduled window. Assignment rows are shared-locked. Missing, future, expired, wrong-branch and client-clock spoof cases are rejected. Existing order servicing remains available after the window. |
| Phase 2: table-free dine-in | VERIFIED | Dine-in no longer requires a table or session; optional free-text seating is supported; historical table/session paths and records remain. |
| Phase 3: CustomerVisit backend | VERIFIED | Added branch-scoped CustomerVisit with independent visit IDs (no phone dedupe), idempotent create, paginated/searchable list, detail, nullable historical-compatible order link, and separate payment/fulfillment aggregates. Same-phone visits, retry replay, multi-order workspace, cross-branch denial and partial payment are tested. |
| Phase 3: Cashier and Waiter UI | PARTIALLY IMPLEMENTED | Shared two-column visit grid, search, server pagination, customer workspace, menu filtering/virtualization, additional orders, Waiter service/payment request view and Cashier payment navigation are implemented. Existing unpaid orders can be revised by their creator (Waiter dine-in / Cashier takeaway); server rejects cross-owner/type edits. Native create-visit/order/edit/payment requests persist keys in SecureStore; web order editor sends retry-stable edit keys. Cashier has a fully-paid takeaway handover swipe gated on READY; backend tests prove payment/fulfillment separation. Cashier now receives `payment.requested` through its authenticated branch socket, de-duplicates the event, refreshes visits/orders and shows an immediate alert. UI has typecheck/build evidence, not device validation. |
| Phase 4: task schedule/timing | PARTIAL | Checklist toggles and photo evidence are available for the whole active task window in Cashier/Chef, while completion alone remains locked until the final five minutes (or task start for shorter tasks). Evidence API rejects uploads outside the assignment window. A shared operational schedule now filters by branch-local day (including overnight spans), uses per-member status colors, auto-scrolls once to the active task, and refreshes time/data on app resume. Pure date-boundary/status checks, typecheck, Android export/build pass; staff-role schedule rendering is not device-verified. Collaborative completion, individual copies, reasoned Manager review and a new branch-scoped, reason-audited overdue reopen endpoint are covered by isolated backend tests. Manager live schedule state refreshes every 30 seconds/on app resume; explicit preview replaces the hardcoded normal preview time. Full schedule/task device verification remains incomplete. |
| Phase 5: Chef | PARTIAL | Kitchen revisions publish a dedicated `order.revised` outbox/socket event; Chef gets a deduplicated native three-tone alert and revision banner, then must acknowledge the latest ticket. Backend tests verify event routing and reject stale ticket actions. Metro export bundles the WAV and Android debug build passes. Physical sound/role flow and printer hardware acknowledgement remain unverified. |
| Phase 6: Manager and Admin | PARTIAL | Manager task editor now supports individual required/optional checklist items and preserves them through edits/templates; Manager schedule views use branch-local date filtering, include overnight overlaps, and query shifts through the next branch-local midnight. Mobile typecheck, Android export/build and backend optional-checklist persistence tests pass; these Manager changes are not device-verified. Required full manager assignment/report coverage remains incomplete or unverified. Admin Overview/Finance now support today, yesterday, weekly, monthly, last month and inclusive custom date ranges; selected-branch reports use that branch timezone and all-branch reports state the business default timezone. Date bounds are sent to the existing historical accounting/dashboard APIs. Payroll create/list/approve/pay is now connected in a native Admin tab, with branch-assigned employee selection and audited approval/payment reasons; its existing lifecycle test also verifies list labels/status. Native payroll interaction remains device-unverified. Native Admin refund review now aggregates the existing branch cashier API, displays original order/tender context, and supports reasoned approval/rejection with method/reference rules. Integration test proves Admin access to the existing secure branch routes; native interaction remains device-unverified. Native Finance now connects expense creation/listing, selected-period list filtering, reasoned approval and separate settlement. UPI/card settlements require a reference. Backend range validation is covered by integration tests; UI remains device-unverified. Native Admin Procurement now supports supplier create/edit/archive/restore, branch inventory selection, purchase draft entry, reasoned receive/reject, and idempotent partial/full supplier settlements. Purchase creation now persists an idempotency key and request fingerprint; same-body retries return the original purchase and changed-body key reuse returns 409. Native and web clients reuse stable keys. A nullable-column/index migration was applied after disposable testing and a fresh restore-verified backup; all 74 business-table row counts matched the pre-migration backup. Tests cover concurrent replay, conflict and response-field privacy. UI remains device-unverified. Attendance, additional inventory controls, backup and some exports remain incomplete or unverified. |
| Phase 7: security, payments and synchronization | PARTIAL | Order/visit branch authorization, CSRF/session protections, visit/order-edit idempotency, payment and task test coverage exist. Mobile create-visit/order/edit/payment request keys persist in SecureStore; restart replay is not device-verified. Full endpoint/socket review, payment concurrency matrix and reconnect/state deduplication coverage remain. Backend dependency audit found four high Prisma-tooling advisories; compatible fix requires a Prisma 7 major upgrade and was not forced. Mobile audit found three moderate advisories. |
| Phase 8: automated/native tests | PARTIAL | Backend 52/52 on disposable MySQL, including Cashier delivery of `payment.requested` over an authenticated socket; mobile typecheck and Android debug build pass. Earlier verification also includes backend lint/build, frontend lint/build and Expo Doctor 20/20. Added `.github/workflows/restaurantos-ci.yml`; GitHub has not run it because changes are unpushed. Physical Android has rendered both Waiter and Manager dashboards. The latest Manager session and branch survived app process termination/relaunch; screenshot saved. No business mutations were made on the real account. Chef, Cashier and Admin screens and the five-role workflow remain unverified. |
| Phase 9: production/release preparation | BLOCKED / NOT VERIFIED | No signed release build, production OAuth/push credentials, printer acknowledgement, CI completion or production recovery drill. External credentials and hardware are not available in this workspace. |

## Purchase creation retry safety (30 November 2026)

- Added nullable `Purchase.requestKey` and `Purchase.requestFingerprint` with unique index in `20261130200000_purchase_create_idempotency`; applied using `prisma migrate deploy` after isolated DB migration/test verification and backup restore comparison. No historical purchases were rewritten.
- Backend purchase POST now requires `Idempotency-Key`, returns the saved record for an exact same-actor retry (including concurrent requests), and rejects changed payload/actor reuse with 409. Internal request identity fields are removed from purchase responses.
- Web Admin Procurement keeps the same key for a repeated unchanged purchase payload; native Admin Procurement uses the SecureStore-backed `apiRequestIdempotent` helper.
- Integration suite: 5 files, 51 passed, 0 skipped on `restaurantos_mobile_test` (port 13318). Backend lint/build, frontend build/lint, mobile typecheck, Expo Android export (1,494 modules) and Android debug build passed.
- Fresh backup: `/home/mathan/restaurantos-backups/restaurant_management-20261130-pre-purchase-idempotency.sql.gz`, SHA-256 `29e20cea94aa8dec0b1d83e7921e6b91df83c5a477a80d38791a4ea4277c42d9`. Restored to a separate temporary MySQL instance before migration (75 table counts matched); post-migration comparison confirmed all 74 business table row counts unchanged (3,722 rows); `_prisma_migrations` increased from 24 to 25 as expected. Working schema reports 25/25 migrations applied.
- The pasted Metro log shows a refused connection to `10.217.91.160:8081`. On retest, the USB-tether IP had changed to `10.128.182.28`; Metro had stopped during export. Restarted Expo on port 8081, confirmed HTTP 200 at the current address and successful device TCP access, and the dev client fetched/bundled the current app JS (1,606 modules). The old URL was stale and Metro was unavailable at that time; no app-code crash was found. The device opened the app's login screen; no test credentials were available and no business action was taken. Backend port 4000 was mapped with `adb reverse`; API `/health` returned healthy with database ready.

## Metro and backend incident

The pasted Android error `Failed to load app from http://10.217.91.160:8081` was a stale USB-tether IP: the computer now has `10.128.182.28`, and the old address is no longer assigned. Metro was stopped after the Android export. Restarted with `npx expo start --dev-client --host lan --port 8081`, confirmed HTTP 200 and device TCP reachability at the current IP, then opened the current dev-client URL; Metro logged a successful Android JS bundle (1,606 modules). The opened app displayed its login screen. No test login was available, so role UI was not reverified and no business data was touched. `adb reverse tcp:4000 tcp:4000` is set for backend access. The earlier Manager screenshot remains at `artifacts/native/manager-dashboard-2026-11-30.png`.

Development startup:

```sh
cd mobile
npm start -- --dev-client --host lan --port 8081
```

For the physical Android device and local backend:

```sh
adb reverse tcp:4000 tcp:4000
```

## Database safety evidence

- Backup: `/home/mathan/restaurantos-backups/restaurant_management-20261129-pre-customer-visits.sql.gz`
- SHA-256: `826be04b45922370ddf9f5dbb9aaedbee2b1ad007c4950367fcc65907fc5cd93`
- Restore check: separate disposable MySQL DB; all 74 table row counts exactly matched the source before migration.
- Migrations deployed forward: `20261129210000_order_seating_reference`, `20261129213000_customer_visits`, and `20261129220000_sync_updated_at_defaults`.
- `prisma migrate status` reports the working schema up to date. Integration tests continue to use only `restaurantos_mobile_test` on port 13318.

## Exact next implementation task

Verify the new Cashier payment-request alert and Chef revision sound/acknowledgement on a real Android session; validate SecureStore retries and Cashier payment/handover on-device when the device is free. Continue with task-window/schedule behavior, remaining Chef/Manager/Admin flows, socket/security review and release readiness. Run the new CI workflow after push. Update the feature matrix, results and handover after each batch. Never claim all-role verification from the single Waiter screen.

## 30 November native reliability batch

- Create-visit, create-order and collect-payment operations use a stable SHA-256-derived request identity and store the server idempotency key in Expo SecureStore before sending. Keys are cleared after success or definitive non-retryable client errors; network, timeout, 408, 429 and server failures retain the key for replay.
- Order revision PATCH now uses the same persisted client key mechanism. The backend atomically persists request fingerprint and response with the revision, replays the original response on retry, and rejects key reuse with a different body. Isolated workflow tests cover replay and conflict.
- Cashier modal now offers `Confirm customer handover` only for fully-paid TAKEAWAY orders in READY status. After payment but before handover, it explains why the visit remains ongoing. A lost handover response triggers detail refresh so the cashier sees a committed completion without a duplicate transition.
- Chef revisions now emit `order.revised` after the new ticket commits. The native Chef listener deduplicates outbox event IDs, plays `mobile/assets/kitchen-revision.wav` through `expo-audio`, shows a revision notice and refreshes the kitchen queue. The backend already blocks status/item changes on stale tickets; a workflow test now verifies this boundary and successful acknowledgement of the new revision.
- Cashier now subscribes to `payment.requested`. It de-duplicates event IDs, alerts the cashier immediately and refreshes order/customer-visit data; a live Socket.IO integration assertion verifies delivery to a Cashier session on its authorized branch.
- Fixed Cashier/Chef task controls that had disabled checklists and evidence until the final-five-minute completion window. Active task checklist controls and camera evidence are available from scheduled start. Backend photo evidence now requires server time within the assignment window; a regression test confirms late uploads are rejected while active-window uploads still work.
- Replaced separate Waiter/Cashier/Chef schedule rows with the shared `OperationalTaskSchedule` FlatList and `useLiveClock` hook. Schedules now show only assignments overlapping the branch-local date, correctly include overnight tasks and treat midnight end times as exclusive. Card colors and labels use each employee's member completion state; the list scrolls to the active task once, and app resume refreshes both time and task data.
- Manager task editor now provides per-item Required/Optional toggles and add/remove controls. Assignment save, template save, task edit, and template selection preserve each checklist item's `isRequired` value. Manager overview and task schedule default to the branch-local date and include overnight assignments overlapping the selected day.
- Added SDK 58-compatible `expo-audio` and its `expo-asset` peer. Expo Doctor passes 20/20, mobile typecheck passes, Android prebuild/debug build pass, and `npx expo export --platform android` successfully bundles the revision sound. Device playback is not verified because the connected device is in active use.
- Expo config was aligned to SDK 58: splash configuration now uses `expo-splash-screen`; SDK-compatible `expo-crypto`, `expo-splash-screen`, `expo-system-ui`, and `react-native-worklets` dependencies are present. Android prebuild regenerated the ignored native project.
- Added a GitHub Actions workflow with ephemeral MySQL 8.4, backend migrate/lint/build/tests, frontend lint/build, Android prebuild/debug build, and non-blocking dependency audit reporting for known unresolved advisories. YAML was parsed locally; remote execution is pending push.
- Verified latest mobile/Manager batch: mobile TypeScript check, Android export (1,493 modules), Android debug build and `git diff --check` passed. Debug APK remains 290,475,427 bytes, SHA-256 `4fda454b8170597d6650604710b93ce8a0f58db336e4a4090183012d6c97a395`; these JavaScript UI changes are included in Metro/export, not a native binary delta. Manager task editor and schedule remain device-unverified. Existing backend template integration coverage includes an optional checklist item; full Manager workflow still needs test-account verification.
- Native device check (30 November): installed the latest debug APK with `adb install -r`; `adb reverse tcp:4000 tcp:4000`; connected to Metro at `http://10.217.91.160:8081` from the Expo dev-client screen. `Running "main"` appeared in logcat and the Manager dashboard rendered. Force-stop/relaunch retained the authenticated Manager session and selected Restaurant Branch 2. Captured `artifacts/native/manager-dashboard-2026-11-30.png`. This was read-only and created no order/payment or other business record. A cold-start React Native focus soft exception was logged but did not prevent rendering; no fatal exception or JS error was observed.
- Not verified: persistent replay through an actual process restart or payment/order mutations on device.


## Admin reporting range update

- Replaced the two-option Admin Overview/Finance period switch with Today, Yesterday, This week, This month, Last month and Custom. Custom dates are inclusive and require an explicit Apply action.
- Report boundaries are calculated with the existing IANA branch-time conversion utility, not the phone timezone. Single-branch mode follows the selected branch timezone; all-branch mode uses and labels the business default timezone (`Asia/Kolkata`).
- The existing `/api/admin/dashboard` and `/api/admin/finance/summary` endpoints still supply the figures; no financial data or accounting logic was replaced.
- Verification: `mobile npm run typecheck`, `npx expo export --platform android` (1,493 modules), Android `assembleDebug`, and `git diff --check` passed. The export was repeated after the final Custom-range input validation update. The Admin range interaction has not been exercised on the physical device.


## Native Admin payroll batch

- Added an Admin Payroll tab and native workflow to create a payroll draft for an active employee assigned to a selected branch, with branch-local period boundaries and precise decimal amount inputs.
- The screen lists up to 100 existing records with employee/branch labels and exposes the existing draft approval and payment transitions, each behind the existing audit-reason prompt.
- The existing `/api/admin/payroll` list route now enriches records through explicit minimal user/branch lookups because the current Prisma schema intentionally has no Payroll relations. No migration or working-database write was made.
- Added an integration assertion for payroll list status and safe employee/branch labels. The full isolated MySQL suite passes 5 files / 51 tests / 0 skipped; backend lint/build and mobile typecheck pass. Expo Android export (1,493 modules), debug APK build and `git diff --check` pass. Payroll UI interaction remains unverified on a physical device.


## Native Admin refund review batch

- Added a Refunds Admin tab that lists refund requests across all branches or a selected branch by reading the existing branch-scoped cashier/refund API; archived branches remain included in all-branch history.
- Pending requests can be approved or rejected with a required reason. Approval offers only the original payment tender (or the original tender components for split payments); UPI/card manual payouts require their transaction reference. Server-side tender, remaining balance, role, branch and audit checks remain authoritative.
- Integration coverage now verifies Admin can list and approve a refund using the existing operations routes; the existing Manager refund lifecycle remains covered. No duplicate financial route or schema change was added.
- Full disposable MySQL suite: 5 files / 51 passed / 0 skipped. Backend lint/build, mobile typecheck, Android export (1,493 modules), debug build, and `git diff --check` pass. Native review interactions remain unverified on-device.


## Native Admin expense workflow batch

- Added expense entry to Admin Finance with branch or corporate scope, category, amount, expense date (defaulted in the chosen branch timezone), vendor/notes, initial payment state/method and optional creation reason.
- Expense rows load using the active Admin report period and branch scope. Pending rows can be approved with an audit reason; approved unpaid rows can be settled separately with a reason and required UPI/card reference. Existing backend accounting journal and audit behavior remains the source of truth.
- Extended `GET /api/admin/expenses` to validate/filter by inclusive start/end dates. Disposable integration coverage verifies valid range inclusion and invalid date rejection.
- Backend suite: 5 files / 51 passed / 0 skipped; backend lint/build and mobile typecheck pass. Android export (1,493 modules), debug build (738 actionable tasks, 57 executed) and `git diff --check` pass. Finance UI interaction has not been done on the real device.


## Native Admin procurement batch

- Added an Admin Procurement tab with supplier create/edit/archive/restore, branch selector, branch inventory search, purchase line quantity/unit-price entry, invoice and notes, and purchase listing.
- Purchases are always submitted as unpaid drafts; server-calculated figures and unit conversions remain authoritative. Admin approval invokes existing stock receiving; reject is reasoned/audited. Settlement supports partial/full payment, card/UPI reference validation, and uses the existing device-persisted idempotent request helper.
- Supplier invoice is required in the mobile create form to engage the existing branch/supplier duplicate-invoice check. The purchase endpoint itself does not persist an idempotency key, so device behavior after a lost purchase-create response is still a limitation requiring a dedicated backend/key design.
- Full disposable MySQL suite: 5 files / 51 passed / 0 skipped. Includes supplier create/list/edit/archive/restore, purchase create/list/approve and stock receipt, and idempotent supplier settlement. Backend lint/build, mobile typecheck, Expo export (1,494 modules), Android debug build and `git diff --check` pass. Admin Procurement has not been tested on the physical device.
## Audited task reopen and Manager live status (30 November 2026)

- Added `POST /api/tasks/:shopId/:taskId/reopen`. It only accepts an expired, unresolved task; requires a future deadline later than the existing deadline and a reason; applies Manager role and assigned-branch checks; preserves completed members; reopens the task as `AVAILABLE` or `IN_PROGRESS`; writes a `TASK_REOPENED` audit row and emits `task.updated`.
- Disposable integration coverage verifies late completion is rejected before reopening, successful reopen and future deadline, audit reason/before/after values, duplicate reopen rejection, and cross-branch denial.
- Manager task screen exposes an editable branch-local new deadline and reason form for overdue tasks. Ordinary schedule status now follows live time, refreshes every 30 seconds and on app resume; time-preview mode is explicit.
- Backend suite: 5 files, 52 passed, 0 skipped; backend lint/build and mobile typecheck pass. Expo Android export (1,494 modules) passed. Android debug build passed (738 tasks; 57 executed, 681 up-to-date); the final edit was JS/TS-only.
- Manager task flow remains unverified on a physical account; current device is at login and isolated role credentials are unavailable.
