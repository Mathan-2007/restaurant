# Implementation progress

## Current continuation checkpoint, 29 November 2026

- Implemented manual cashier-confirmed UPI, per-invoice partial payments, duplicate reference protection, branch QR settings and audited checkout. Cashier collection does not release takeaway until the invoice balance clears under the default branch policy.
- Added costed ingredient/recipe movements, auditable accounting journals and Admin profit measures. Admin screens now cover accounts, explorer, procurement, payroll, audit, permissions and settings. Manager screens cover shifts, recipes, stock changes and task administration. Main changes are in `backend/src/modules/{accounting,admin,operations,payments,tasks}`, `frontend/src/pages`, and the Prisma migrations.
- Disposable MySQL passed 41 tests, all 16 migrations and the Prisma schema comparison. Backend and frontend lint, type checks and builds passed. Three reporting calendar tests passed. Chromium passed five-role smoke, takeaway handoff, accounting and Admin/Manager mutations, Manager inventory at seven widths and three Web Audio alert previews. See [test details](TESTING.md).
- The production images built and booted in a local isolated stack. Its health and direct-route requests passed. The read benchmark completed 120/120 requests at p95 21.61 ms. Backend dependency audit shows four unresolved high Prisma CLI/config findings.
- Regular MySQL retains the same volume, 13 applied migrations, 51 users, six branches and 534 payments. Its host port binds to loopback. Pending migrations and commands are recorded in [deployment](DEPLOYMENT.md).
- Next implementation task: build branch-scoped attendance and connect it to shifts and payroll. Continue with daily preparation targets, remaining-food reconciliation and configurable branch opening and closing. Keep historical costs unavailable unless there is source evidence. See the [requirement matrix](FEATURE_MATRIX.md) for every current defect and verification gap.

## Earlier manual UPI and operations checkpoint, 29 November 2026

- Manual UPI replaces the earlier merchant gateway proposal. Branch Settings protect and audit the payment address; checkout now issues amount-specific safe QR images, supports installments and prevents reused tender references. The cashier verifies actual receipt in the merchant app.
- Forward migrations `20261129170000_manual_upi_installments` and `20261129171000_physical_print_ack` applied to disposable MySQL on port 13317. The regular database on port 3306 was only inspected.
- API run after those two migrations passed 37 tests. It covers QR without state mutation, partial UPI plus balance payment, manual confirmation history, duplicate reference checks, takeaway release, accounting and printer contracts.
- Replaced static Admin accounts, payments/finance, audit, payroll, procurement, inventory and permission screens in this continuation. Manager inventory/recipes and team/shift controls are functional. Complete Manager task batch, final Chromium tests and report counts before claiming verification.
- Exact next task: apply the task-width migration to disposable MySQL, run the consolidated API/browser suites, record the live database pending migrations and finish the traceable requirement matrix. Do not run seeds or resets on the regular database.


## Accounting continuation

- Added the balanced accounting journal and weighted inventory cost history on migration `20261129160000_inventory_accounting`. Existing cost fields remain unknown until evidence is recorded.
- Linked sales, collection, refunds, purchase receipts, supplier balances, expenses, payroll, waste, transfers and manual historical corrections to source records.
- Added real Admin P&L and journal/export screens, procurement forms and branch inventory/recipe workspaces. See [accounting policy](ACCOUNTING.md).
- Verified 26 API tests on the 13-migration disposable MySQL 8.4 database, including a known-value reconciliation, idempotent supplier settlement and transfer, and immutable correction history.
- Frontend production dependency audit reported zero vulnerabilities. Backend audit reported four high findings in the Prisma CLI/config dependency chain. The suggested automatic update crosses Prisma major versions and was not applied.


## 29 November 2026

- Repaired session storage and CSRF restoration, credential DTOs, audit redaction, account revocation and authorized live updates. Pre-existing sessions use the old cookie format and users will need to sign in after deployment.
- Repaired branch Reports routing and enabled explicit per-role branch permissions while preserving the base role policy. Review and save legacy permissions to make them active under the new policy.
- Reworked ordering and ticket revisions, payment-gated takeaway, billing, split tender collection, refund review and cashier reconciliation. Physical and simulated print acknowledgments have separate statuses.
- Added working waiter ordering and editing, cashier, kitchen and task views, live status, branch workspace and branch forms. Replaced generated chart values with real aggregates and added date and branch selection.
- Serialized stock updates and important finance transitions. Added assigned task recurrence, task member completion, private evidence checks and independent notification read receipts.
- Separated development and production Compose configurations. Production still needs deployment services and verification.

## Evidence

- 12 Prisma migrations applied to disposable MySQL 8.4.
- Backend strict TypeScript, backend build, frontend lint and frontend build passed.
- 24 API tests passed in the most recent complete run at time of writing.
- Chromium smoke passed for Admin, Manager, Cashier, Waiter and Kitchen Staff at the recorded desktop, tablet and phone sizes. Cashier and kitchen also completed the takeaway browser journey. See [TESTING.md](TESTING.md).

## Next batch

Start with the first item in [REPAIR_PLAN.md](REPAIR_PLAN.md). Use [FEATURE_MATRIX.md](FEATURE_MATRIX.md) to distinguish verified behavior from incomplete flows. Retain the existing MySQL schema and avoid assuming historical costs, physical printer success or provider verification.
