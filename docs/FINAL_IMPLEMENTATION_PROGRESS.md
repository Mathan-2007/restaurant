# RestaurantOS final implementation progress

Updated: 29 November 2026

This tracker records verified work toward the final implementation brief. A status applies only to the scope named in its row.

| Phase / area | Status | Verified work and remaining scope |
|---|---|---|
| Phase 1: repository and baseline | VERIFIED | Existing native app, Express/Prisma backend, migrations and current instructions inspected. The disposable MySQL database was missing the existing order-contact migration; pending forward migrations were applied to that database only. Current backend suite passes 49 tests with no skips. |
| Phase 2: ORDER_TAKING authorization | VERIFIED (backend) | New order creation requires an active branch assignment, active membership, eligible assignment/member status, and server time in the scheduled interval. Assignment rows are shared-locked during order creation. Missing, future, expired and client-clock-spoofed requests are rejected. Existing order servicing routes remain separate. |
| Phase 2: table-free dine-in | PARTIAL | New orders may omit fixed tables and can save optional `seatingReference`. Existing table IDs and sessions remain supported. Forward migration adds nullable `Order.seatingReference`. Each order still has its existing unique `orderNumber`; a distinct multi-order `CustomerVisit` entity/workspace is not implemented. |
| Phase 3: Cashier and Waiter | PARTIAL | Native order entry no longer selects a table, asks both roles for customer name/mobile, accepts an optional Waiter seating reference, gates new orders by the assigned task, retains the request key during retries, and refreshes after success. Customer visit grid/search/pagination and multi-order workspace are not implemented. |
| Phase 4: task schedule/timing | PARTIAL | Existing schedule/task APIs and completion timing remain. The order-entry gate now uses the assignment window. Today-only schedule filtering, server-backed live checklist editing, resume/timezone handling, audited reopening and a full cross-role timing audit remain. |
| Phase 5: Chef | PARTIAL | Existing native Chef/kitchen ticket implementation remains. The current turn did not complete task-specific Chef workspaces, native revision sound, or a full revision/print acknowledgement journey. |
| Phase 6: Manager and Admin | PARTIAL | Existing native screens and backend functions remain. This turn did not complete the required full screen/action coverage or five-role workflow verification. |
| Phase 7: security, payments and synchronization | PARTIAL | Order authorization and manual-payment flows have automated backend coverage. Full endpoint/socket/security review, dependency audit, concurrency/replay review and reconnection verification remain. |
| Phase 8: automated and native tests | PARTIAL | Backend, web, mobile typecheck and Android debug build passed. The connected Android app loaded its JS bundle and showed the Waiter dashboard. Only one actual native screenshot is retained; five-role mutation journeys are not verified. |
| Phase 9: production/release preparation | NOT STARTED | Debug APK is available. No signed release build, release OAuth credentials, push credentials, printer hardware acknowledgement, CI completion or production backup/recovery verification was done in this batch. |

## Metro connection incident

The Android error `Failed to load app from http://10.217.91.160:8081` was caused by Expo Metro running with `--localhost`, bound only to `127.0.0.1:8081`. The Android device could not reach the computer over its USB network interface. Metro was restarted with LAN hosting; it now listens on `*:8081`, and both host and device can connect to `10.217.91.160:8081`. The app loaded the JS bundle on the connected device.

Start the dev client with:

```sh
cd mobile
npm start -- --dev-client --host lan --port 8081
```

For the backend over USB, keep the backend listening on port 4000 and run `adb reverse tcp:4000 tcp:4000`.

## Database safety

- The working restaurant database was not migrated or used by tests in this batch.
- Forward migrations `20261129200000_order_customer_contact` and `20261129210000_order_seating_reference` were applied to disposable `restaurantos_mobile_test` on port 13318.
- No migration was edited, and no database reset, truncate, or destructive seed was run.
- Before applying the new seating migration to a working environment, verify its target, take and verify a backup, then deploy forward only.

## Current build evidence

- Debug APK: `mobile/android/app/build/outputs/apk/debug/app-debug.apk`.
- Captured native Waiter dashboard: `artifacts/native/waiter-dashboard-2026-11-29.png`.
- A screenshot of the other four role screens and complete native workflows remains outstanding.

## Exact next implementation task

Implement a branch-scoped `CustomerVisit` model and idempotent create/list APIs without matching visits by phone. Link new orders to a visit while preserving nullable visit links for historical orders. Return paginated searchable visits with separate fulfillment/payment aggregates, add API tests for same-phone independent visits and retry deduplication, and then replace the Cashier/Waiter order list with the shared native customer grid/workspace.
