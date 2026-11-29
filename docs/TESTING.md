# Verification

Run the backend suite with `NODE_ENV=test`, `DATABASE_URL` set to a dedicated MySQL 8.4 database ending in `_test`, and the development/test session configuration. The suite creates its own authenticated fixtures. It skips the mutating workflow suite when the database name or environment fails the guard.

```sh
cd backend
npm run prisma:generate
npm run prisma:deploy
npm run build
npm run lint
npm test
cd ../frontend
npm run lint
npm run build
```

The 29 November 2026 run passed 24 source tests across three files, including all five logins, CSRF restoration, dine-in, takeaway, concurrency, refunds, notification isolation, inventory, recurrence, cash close, authorised PNG evidence, revisions and print simulation. Backend strict TypeScript checking is enabled and passed.

For the browser smoke test, keep the dedicated test database running after the API suite. Start the backend and frontend using that database and a matching localhost CORS origin. Install Python Playwright and its Chromium or supply `CHROMIUM_PATH` for an installed Chromium. Run from the repository root:

```sh
FRONTEND_URL=http://localhost:15317 python3 tests/browser_smoke.py
```

The script reads fixture email addresses from the dedicated database specified by `DATABASE_URL`. It opens five isolated browser contexts and checks sign-in, route navigation, refresh and JavaScript errors. Screenshots go to `SCREENSHOT_DIR` or `/tmp/restaurantos-browser`. The 29 November run passed at 1440×960, 1280×900, 820×1180, 414×896 and 390×844. An additional browser journey creates a takeaway, generates its invoice, collects cash, progresses the kitchen ticket, and checks live handoff. It adds a completed order to the disposable database.

## Accounting continuation

Run the same MySQL integration command after applying migration `20261129160000_inventory_accounting`. The fixture verifies recognized gross sales 50.00, returns 10.00, net sales 40.00, COGS 20.00, gross profit 20.00, net profit 6.00, cash flow 27.00, stock value before transfer 63.00, outstanding supplier balance 80.00, and balanced journal debits and credits. It also tests linked historical source records, transfers and retry semantics, cost corrections, authorizations and CSV.

The separate Chromium script exercises Admin finance, procurement and audited account changes plus Manager inventory and team flows. Run it using the same isolated environment and Playwright installation:

```sh
FRONTEND_URL=http://localhost:15317 python3 tests/browser_accounting.py
```

It saves screenshots under `SCREENSHOT_DIR` or `/tmp/restaurantos-accounting`. Run the API suite first to create a fresh finance fixture. Do not point either browser script at a working application database.

## Full continuation run, 29 November 2026

- Disposable MySQL 8.4 received all 16 forward migrations. `prisma validate` passed and `prisma migrate diff --from-url … --to-schema-datamodel prisma/schema.prisma --exit-code` reported no schema differences.
- Backend lint and build, frontend lint and production build, and `git diff --check` passed. The consolidated backend run passed 41 tests in four source files. Coverage includes manual UPI installments, simultaneous final tenders, authenticated journal and explorer reads, stock valuation, recurring task assignment, live Socket.IO revocation and print bridge contracts.
- `node --test tests/report_dates.test.mjs` passed three calendar tests for India reporting dates, DST transitions and leap months.
- Chromium passed the five-role smoke and takeaway handoff. A genuine Chromium AudioContext produced three distinct alert previews after a user action. The expanded accounting journey passed real Admin P&L drill-down, CSV, procurement, account and audit changes and Manager ingredient, recipe, employee and shift changes. Manager inventory had no page overflow at 320, 375, 390, 768, 1024, 1440 or 1920 pixels.
- The isolated read benchmark completed 120 of 120 requests with eight workers. Median was 15.15 ms, p95 was 21.61 ms, maximum was 27.17 ms and throughput was 501.42 requests per second. This measures a local seeded read workload.
- The frontend npm production audit found zero vulnerabilities. The backend audit reported four high findings through Prisma CLI/config dependencies. npm proposes an incompatible major version upgrade. Track the upgrade separately from the current schema rollout.
