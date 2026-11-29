# Mobile testing

## Automated checks completed
- Strict TypeScript typecheck: passed.
- Native Android Gradle debug build: passed.
- Backend strict TypeScript lint: passed after mobile session changes.

## Native runtime pending
- Emulator: no AVD/system image installed.
- Physical Android: no connected device detected.
- Google Sign-In: external OAuth credentials unavailable.

## Required native test batches
1. Restore/revoke Google session and role/branch changes.
2. Shared task previous/ongoing/next/completed timeline.
3. Checklist/photo/slider completion and approval.
4. Waiter table-to-served workflow and kitchen editing.
5. Cashier invoice, split tender, UPI, refund and reconciliation.
6. Kitchen new/edited/cancelled sounds and printer acknowledgements.
7. Admin/Manager CRUD and report drill-down.
8. Small phone, large phone, tablet, keyboard, rotation and dark mode.

## 29 November 2026 native verification

- PASS: Mobile strict TypeScript typecheck.
- PASS: Backend strict TypeScript build.
- PASS: Android Gradle debug APK build.
- PASS: Physical Android device installed and launched the development build over USB.
- PASS: Backend health and `adb reverse tcp:4000 tcp:4000` connectivity.
- PASS: Real development login with the Waiter fixture and native role navigation to the Orders screen.
- PASS: Backend Vitest suite in the current environment: 19 passed, 25 skipped.
- PENDING: Device journeys for Manager task creation, checklist/photo completion, Waiter/Cashier/Kitchen mutations, and all five role sessions require credentials or additional native automation.

## Disposable test database result

- 29 November 2026: `restaurantos_mobile_test` migrated and tested on disposable MySQL port `13318`.
- Result: 5 test files passed, 44 tests passed, 0 skipped.
- The prior skips were environment guards in `attendance.test.ts` and `workflows.test.ts`: they require `NODE_ENV=test` and a database pathname ending in `_test`. The regular database was not used.
- Updated native APK clean-installed on the connected Android device and launched; full five-role screen automation remains to be completed.

## Revised dashboard and timing batch (29 November 2026)

- Implemented direct dashboard entry for Waiter, Cashier and Kitchen Staff, compact header, interactive horizontal schedule cards, locked future task details and read-only completed task view.
- Backend task completion now uses authoritative server time for every ordinary task: it unlocks at `max(scheduledStart, scheduledEnd - 5 minutes)` and rejects completion after the deadline with `TASK_DEADLINE_PASSED`.
- Added backend workflow coverage for written-task early completion and missed deadlines; updated evidence fixture to complete inside the allowed window.
- TypeScript and native build verification for this batch: pending.
- Native role journeys, branch timezone schedule display, end-to-end gesture behavior, authorized extensions/reopening, and actual screenshots remain unverified.

- PASS: Revised isolated MySQL backend test run after adding written-task timing/deadline cases: 5 files passed, 46 tests passed, 0 skipped.
- PASS: Final mobile TypeScript typecheck and backend TypeScript build.
- PASS: Final Android debug APK build and install on the attached device.
- BLOCKED: Screenshot/native dashboard visual verification; attached device remained on a black/locked Expo development launcher and did not show the app UI. No screenshot artifact was retained.
