# Feature matrix

Status describes the named scope. VERIFIED means there is evidence for the listed behavior. Broader workflows are split into separate rows.

| Feature | Status | Evidence or remaining work | Priority |
|---|---|---|---|
| Login and session restoration, five roles | VERIFIED | Authenticated MySQL tests and browser smoke | Critical |
| Session revocation, last active Admin and safe DTOs | IMPLEMENTED | Hashed session keys, scoped Admin user mutations, safe read DTOs. Expand integration coverage | Critical |
| Explicit branch route permission overrides | VERIFIED | Admin write and manager Reports restriction tested | Critical |
| Nested branch ownership | IN_PROGRESS | Orders, reports, procurement, preparation and evidence reviewed. Full resource-by-resource tests remain | Critical |
| Dine-in order, service, bill, payment and table cleaning | VERIFIED | API integration test through waiter, kitchen and cashier | Critical |
| Takeaway payment gate, kitchen and handover | VERIFIED | API integration test, simultaneous same-key checkout and full cashier/kitchen browser journey | Critical |
| Order edits and item-level kitchen status | VERIFIED | Revision API test confirms historical price and tax, delta items and per-item readiness | Critical |
| Cash and split collection, invoice identity | VERIFIED | Integration tests confirm invoice reuse, manual collection and two tender rows after simultaneous retries | Critical |
| Partial and full manual refunds | VERIFIED | Sequential partial and full refund transitions tested with two original tenders | Critical |
| Cashier open/close and cash reconciliation | VERIFIED | Cash drawer opening, collection and closing tested. Split/refund reconciliation and cash sold outside a drawer need more tests | High |
| Manual branch UPI QR and installment checkout | VERIFIED | Disposable MySQL verifies QR-only read, branch authorization, explicit manual collection, duplicate reference rejection and takeaway gating. Merchant-app confirmation is operational | Critical |
| Print simulator and physical acknowledgment distinction | VERIFIED | Integration test confirms simulation with no physical delivery timestamp | High |
| Thermal hardware, network bridge and production receipt printing | BLOCKED | Requires printer hardware and deployment configuration | High |
| Notification read isolation | VERIFIED | Two user receipts tested on the same branch broadcast | High |
| Authenticated live branch updates | IMPLEMENTED | Real Socket.IO tested role policy, branch assignment and active session revocation. Reconnect and multi-worker tests remain | High |
| Direct stock movements | VERIFIED | Two concurrent mutations tested in MySQL | High |
| Suppliers, purchases, expenses and payroll | IN_PROGRESS | Admin accounting, expense and payroll APIs and forms. Chromium verified procurement and MySQL verifies reconciliation | High |
| Weighted inventory valuation, recipe stock, units and transfers | VERIFIED | MySQL known-value reconciliation covers purchase conversion, weighted depletion, waste, linked movements, transfer retry, and historical recipe snapshots. Legacy valuation stays unknown | High |
| Historical valuation and cost corrections | IMPLEMENTED | Audited valuation API and screen. MySQL test verifies append-only sale cost corrections. Pre-journal opening/reconstruction still needed | High |
| Balanced accounting journal | VERIFIED | MySQL tests reconcile sales, tax, collections, returns, inventory, payroll, expense, supplier and cash lines against known amounts | Critical |
| Dashboard date/branch filters and real sales series | IMPLEMENTED | Dashboard and Manager report smoke plus three timezone calendar tests. Historical comparisons remain partial | High |
| Profit and loss and journal drill-down | VERIFIED | Known-value P&L and journal CSV verified in API suite. Legacy omissions flagged. Full analytics charts, drill-through, Excel and PDF remain | High |
| Recurring task occurrence and assignment | VERIFIED | Concurrent worker tested. Custom and daylight saving boundary tests remain | High |
| Collaborative task completion | VERIFIED | Parent state changes only after both members complete in integration test | High |
| Task creation variants, manager UI and dependencies | IN_PROGRESS | Role-wide selection, templates and scheduling controls with MySQL tests. Dependencies and complete browser workflow remain | High |
| Private photo evidence | VERIFIED | PNG upload, retrieval with no-store, and task completion tested. Image decoding, scanning, and additional authorization coverage remain | High |
| Branch administration and branch workspace | IMPLEMENTED | Branch create, edit, archive, restore and branch workspace controls. Browser route verified | High |
| Admin/manager CRUD, settings, reservations and waiting | IN_PROGRESS | Menu category/item and Manager settings forms are functional. Employee, reservations, waiting, and other Admin forms remain partial | High |
| Audited corrections | IMPLEMENTED | Branch correction and immutable cost correction verified. Chromium verified account field changes and appended notes | High |
| Admin data explorer, attendance and enterprise report exports | IN_PROGRESS | 22 allowlisted explorer collections and CSV. Attendance, import and enterprise exports remain | Medium |
| Router and responsive navigation | VERIFIED | Five-role Chromium smoke on desktop, tablet and mobile | High |
| Production packaging | IMPLEMENTED | Compose syntax validated. Deployment, TLS and restore drill pending | High |
| Managed backups, restore, production monitoring and MFA | BLOCKED | Infrastructure and identity integration decisions and credentials needed | High |

## Requirement-by-requirement tracker

These counts credit an entire numbered requirement only when its applicable controls and workflow have verification evidence. The rows above record narrower successes inside incomplete requirements. A browser entry of “pending” is unresolved, including when the API integration passed.

| Group | Verified | Total |
|---|---:|---:|
| Financial accounting deliverables in §2 | 16 | 20 |
| Super Admin | 1 | 10 |
| Manager | 0 | 8 |
| Inventory | 2 | 7 |
| Analytics | 1 | 10 |
| UI/UX | 1 | 10 |
| Security | 1 | 9 |
| Production integrations | 2 | 10 |

| ID | Requirement and status | Backend / database | Frontend and authorization | Automated / browser evidence | Remaining or external blocker |
|---|---|---|---|---|---|
| 1 | Manual checkout and UPI — VERIFIED | Branch settings, amount-specific QR, tender references, invoice link, installments and ledger | Settings for Admin/assigned managers, cashier verification and print view | MySQL concurrency and reference checks. Mobile Chromium QR, print preview, confirmation and two tenders passed | Real merchant-app confirmation remains an operator step during rollout |
| 2.1 | Historical inventory costing — IN_PROGRESS | Recorded stock movement values and known opening corrections | Ingredient history, Admin revaluation | MySQL movements and correction tests | Pre-rollout historical reconstruction requires evidence |
| 2.2 | Weighted average valuation — VERIFIED | Decimal carrying value and cents allocated atomically | Scoped stock UI | MySQL weighted receipt, use, waste and transfer | Legacy values may remain unknown |
| 2.3 | Historical ingredients — VERIFIED | Immutable recipe component and cost snapshots | Authorized source drill-down | MySQL recipe edit preserves old snapshot | Historic gaps shown explicitly |
| 2.4 | Recipe costing — VERIFIED | Versioned recipe changes and unit compatibility | Admin/Manager recipe editor in inventory | MySQL and mobile Chromium recipe save | Multiple measurement families are kept separate |
| 2.5 | COGS — VERIFIED | Recognized fulfillment posts a single consumption event | Admin COGS and linked journal | Reconciliation including no duplicate consumption | Missing costs withhold profit |
| 2.6 | Gross sales — VERIFIED | Fulfilled sales credited before tax | P&L, Admin only | MySQL fixture 50.00 | Pre-journal rows flagged separately |
| 2.7 | Net sales — VERIFIED | Sales less posted returns, excludes tax | P&L, Admin only | MySQL fixture 40.00 | Historic returns may be unallocated |
| 2.8 | Gross profit — VERIFIED | Net sales minus known, complete COGS | P&L, Admin only | MySQL fixture 20.00 | Incomplete periods show unavailable |
| 2.9 | Operating expenses — VERIFIED | Approved expense accrual and manual settlement | Admin Expenses | MySQL fixture 3.00 | Historical pre-journal rows flagged |
| 2.10 | Net profit and loss — VERIFIED | Subtracts payroll, expense, waste and non-sale usage | P&L, Admin only | MySQL profit 6.00 | No estimates for missing costs |
| 2.11 | Cash flow — VERIFIED | Separate dated receipts and disbursements in cash clearing | P&L, Admin only | MySQL cash flow 27.00 | Bank reconciliation is outside this calculation |
| 2.12 | Margins — VERIFIED | Decimal margin only above zero sales with coverage | P&L, Admin only | MySQL fixture 15% | None for zero/incomplete net sales |
| 2.13 | Supplier balances — VERIFIED | Settlement reduces payable with idempotency | Admin Purchases | MySQL 80.00 outstanding, Chromium settlement | Legacy partial balances are identified as unknown |
| 2.14 | Payroll expenses — VERIFIED | Accrual and payout separated | Admin Payroll | MySQL salary 4.00, no double posting | Salary configuration, attendance and export remain separately open |
| 2.15 | Waste costs — VERIFIED | Outgoing ingredient waste valued at weighted cost | Scoped ingredient movement form | MySQL 7.00 waste | Prepared food attribution and approval remain open |
| 2.16 | Branch profitability — IN_PROGRESS | Single-branch and same-currency period results | Admin P&L branch filter | MySQL and Chromium scoped fixture | Comparative branch ranking and drill-through |
| 2.17 | Item profitability — IN_PROGRESS | Costed units and gross contribution before returns | Admin P&L item table | MySQL product contribution 30.00 | Item-level refund and waste attribution |
| 2.18 | Financial journals — VERIFIED | Balanced unique entries reference source records | Admin dated journal, source detail and CSV | MySQL debit/credit, export and idempotency | Earlier ledger rows remain read-only evidence |
| 2.19 | Financial reconciliation — VERIFIED | Journal and quantity + value checks | P&L control totals and flagged unknowns | Known-value integration and concurrent transfers | Operational bank reconcile not implied |
| 2.20 | Historical corrections — IN_PROGRESS | Append-only cost addendum and stock revaluation | Admin reason and evidence required | MySQL corrections preserve original rows | Archived pre-journal sales and broader corrections |
| 3.1 | Admin CRUD across all modules — IN_PROGRESS | Existing CRUD plus journals, accounts, suppliers, payroll and audit APIs | Admin management screens expanded | Finance, accounts and branch integration tests | Table/reservation, attendance/prep and other controls incomplete |
| 3.2 | Branches and employees — IN_PROGRESS | Role assignments, account status/reset and last-admin guard | Branch and account management | Account reassignment revokes session in integration | Profile/performance and end-to-end coverage |
| 3.3 | Permission editor — VERIFIED | Five roles, explicit route and live-event restrictions, SQL backed | Admin role editor only | MySQL rule and live socket policy/revocation tests | No permission override grants beyond built-in policy |
| 3.4 | Every branch workspace — IN_PROGRESS | Admin operations keep actor identity | Branch workspace and selected role controls | Admin order/kitchen/accounting APIs | Full role-specific workspace navigation and waiter capabilities |
| 3.5 | Attendance and payroll — IN_PROGRESS | Shift time records and corrections plus accrued payroll | Admin attendance and payroll, team shifts and employee punches | MySQL attendance, correction and payroll integration tests | Automatic wage calculation, overtime and leave rules |
| 3.6 | Administrative overrides — IN_PROGRESS | Audited stock and sale corrections and narrow business corrections | Admin protected forms | Audit and immutable cost correction tests | Expanded order, expense and payment reversals |
| 3.7 | Data explorer — IN_PROGRESS | Allowlisted projections, filtering, sort, history and CSV | Admin explorer, management links | Every allowlisted model queried, role exclusion tested | Validated import and remaining record families |
| 3.8 | Historical records — IN_PROGRESS | Order revisions, prices, invoice and cost history | Explorer, journals and branch filters | MySQL historical recipe and order audit | Broader historical effective dating and old records |
| 3.9 | Audit interface — IMPLEMENTED | Filtered sanitized projections, CSV and append-only notes | Admin field comparison, filters and notes | MySQL audit API and CSV, plus Chromium field comparison and append-only notes | Historical actor role snapshots |
| 3.10 | Global search and settings — IN_PROGRESS | Explorer, policy, branch and sanitized settings APIs | Ctrl+K, Admin/Manager configuration | Build and explorer API | Complete operational settings and backup policies |
| 4.1 | Multi-branch management — IN_PROGRESS | Assignment scoping on APIs and sockets | Branch switching | Assigned versus unassigned database/socket tests | Combined manager analytics |
| 4.2 | Employee and shifts — IN_PROGRESS | Scoped employees, shift scheduling and audited punches | Manager directory, schedule and attendance | Employee creation and shift in Chromium. Attendance API tested | Employee performance and payroll automation |
| 4.3 | Menu pricing and schedules — IN_PROGRESS | Existing menu category/item APIs and order hours | Menu editor and branch times | Prior menu verification | Images and breakfast/lunch/dinner availability |
| 4.4 | Dynamic task assignment — IN_PROGRESS | Roles, people, whole branch, copies, recurrence | Manager workspace and employee completion | MySQL copies, collaborative completion and recurrence | Dependencies and some workflows |
| 4.5 | Evidence and reviews — IN_PROGRESS | Assigned, started, active-task uploads and approval/rejection | Manager review and employee evidence | MySQL PNG and task tests | Resubmission, decoding and camera coverage |
| 4.6 | Preparation targets — IN_PROGRESS | Preparation records with audited quantities | Kitchen stock and remaining-food workspace | No full journey | Daily target setup and ingredient-specific production |
| 4.7 | Remaining food — IN_PROGRESS | Kitchen count, discrepancy, audited single review and allocated disposition | Kitchen count and Manager approval forms | MySQL branch scope, duplicate approval and unchanged ingredient stock | Carry-forward into next-day preparation and prepared-food waste costing |
| 4.8 | Opening and closing — IN_PROGRESS | Transactional shop open/close, flexible task templates | Operational settings and tasks | Order state checks | Configurable prerequisites and approval |
| 5.1 | Individual ingredient purchases — VERIFIED | Linked dated purchase receipt with supplier, units and approver | Admin purchases and Manager ingredient history | MySQL receipt conversion and Chromium receipt | Supplier trends are a separate requirement |
| 5.2 | Supplier prices and comparisons — IN_PROGRESS | Source invoices and price lines retained | History under ingredient records | MySQL source record link | Trend graph and comparison UI |
| 5.3 | Daily consumption — IN_PROGRESS | One recipe deduction at fulfillment, movement ledger | Ingredient history | MySQL one consumption event | Production targets and trend analysis |
| 5.4 | Remaining stock calculation — VERIFIED | Opening/closing and all recorded atomic movement types | Ingredient movement history | MySQL quantity and value reconcile | Historic opening can remain unknown |
| 5.5 | Wastage tracking — IN_PROGRESS | Stock usage and weighted waste | Manager waste input | Known-value verified | Approval and prepared food attribution |
| 5.6 | Stock transfers — IN_PROGRESS | Idempotent atomic inter-branch transfer with matching units/currency | Scoped transfer form | MySQL transfer repeat and valuation | Request, dispatch, receipt and discrepancies |
| 5.7 | Inventory reconciliation — IN_PROGRESS | Weighted valuation and audited corrections | History and valuation | MySQL correction | Physical count and approval workflow |
| 6.1 | Date filtering — VERIFIED | ISO ranges | Accounting presets and branch-timezone calendar | Node India, DST and leap date tests | Combined reports use the selected reporting calendar |
| 6.2 | Historical period comparisons — IN_PROGRESS | Dated journal totals | Prior equal period with percentage change when comparable | MySQL reconciliation | Branch comparison series |
| 6.3 | Interactive P&L graphs — IN_PROGRESS | Recorded sales, costs and expenses | Measure bars, coverage notice and account drill-down | Known-value API totals and Chromium account chart drill-down | Calculated metrics lack combined-account drill-down |
| 6.4 | Branch performance — IN_PROGRESS | Scoped finance summary and operational counts | Branch filters | MySQL scoped totals | Ranked comparisons and branch profile drill-down |
| 6.5 | Employee performance — IN_PROGRESS | Task and shift source records | Manager team and task workspaces | Selected API mutations | Meaningful time-scoped performance metrics |
| 6.6 | Item profitability — IN_PROGRESS | Linked recipe cost and recognized sales | Item contribution table | MySQL historical recipe and contribution | Price history and attribution of waste and returns |
| 6.7 | Ingredient expenditure — IN_PROGRESS | Linked purchases, inventory usage and adjustments | Movement history | MySQL source checks | Trends and transaction drill-down |
| 6.8 | Chart drill-down — IN_PROGRESS | Journal account and safe source retrieval | Chart account links, ingredient history | Journal/source API | Combined measures, branch profile and other charts |
| 6.9 | PDF, Excel and CSV — IN_PROGRESS | Invoice PDF; journal, audit, explorer and recognized sales CSV | Scoped downloads and date filters | Journal and Manager recognized sales CSV | Full filtered PDF/Excel reports |
| 6.10 | Demand forecasting — NOT_STARTED | No forecast is posted | No invented data | None | Sufficient clean history and method validation |
| 7.1 | Chromium page coverage — IN_PROGRESS | Dedicated MySQL fixtures | Five role workspaces | Five-role smoke | All routes and actions |
| 7.2 | Typography and visual hierarchy — IN_PROGRESS | Shared value projections | Shared forms, status indicators and layouts | Selected Chromium screens | Review remaining interfaces |
| 7.3 | Admin and Manager dashboards — IN_PROGRESS | Real aggregates | Executive filters and P&L | Reconciliation and selected browser interactions | Comparable branch and staff analytics |
| 7.4 | Buttons and forms — IN_PROGRESS | Existing CRUD and new authenticated mutations | Selected working forms | Finance and operational mutation tests | Every visible action and legacy placeholder |
| 7.5 | Mobile waiter — IN_PROGRESS | Dine-in, revisions and billing | Table and order workspaces | API journey and mobile smoke | Full mobile interaction journey |
| 7.6 | Cashier checkout — VERIFIED | Invoice, balance, installment and manual confirmation | Cashier detail, customer QR and receipt | MySQL and mobile Chromium UPI plus cash with two recorded tenders | Operator verifies real deposits in the merchant app |
| 7.7 | Kitchen touchscreen — IN_PROGRESS | Tickets, item status and edits | Large tickets and live updates | API lifecycle and takeaway handoff | Touch, revised tickets and actual audio |
| 7.8 | Loading and errors — IN_PROGRESS | Reports surface query failure | Shared loading, empty and error controls | Selected screens | Retry coverage for legacy routes |
| 7.9 | Honest zero values — IN_PROGRESS | Real totals, recognized-only sales and unavailable profit on missing costs | Accounting coverage and report retry state | Known-value and missing-cost API fixtures | Verify all remaining dashboards under failed requests |
| 7.10 | Responsive layouts — IN_PROGRESS | N/A | Mobile navigation, forms and overflow fixes | Manager inventory in Chromium at all seven widths and five-role navigation smoke | Other pages still need the full viewport and interaction matrix |
| 8.1 | Authenticated API security — IN_PROGRESS | CSRF, session, role and ownership checks | Session restoration | Authenticated MySQL tests | Endpoint and invalid-input coverage |
| 8.2 | Cross-branch authorization — IN_PROGRESS | Assigned-shop middleware and nested checks | Authorized shop selector | MySQL and real Socket.IO branch access | All nested objects, photos and notifications |
| 8.3 | Role escalation — IN_PROGRESS | Base policy, guarded role changes and explicit restrictions | Admin-only permission workspace | Selected denial cases | Full route and role combinations |
| 8.4 | Concurrent writes — IN_PROGRESS | Order, inventory and settlement locks and unique keys | Safe retries on supported mutations | Competing final tenders and stock changes | Concurrent approval, invoice and refund coverage |
| 8.5 | Sensitive fields — IN_PROGRESS | Sanitized DTOs, audit and CSV projections | Restricted management views | Auth/explorer and audit responses | Log inspection and frontend state coverage |
| 8.6 | Session and socket revocation — IN_PROGRESS | Revokes modified accounts and rechecks live subscribers | Reacts to session revocation | Live socket rule, branch and session tests | Full password, deactivation and reassignment journey |
| 8.7 | Dependency review — VERIFIED | npm audit reviewed Prisma-related findings | Frontend production audit clean | Both npm audit commands executed | Four high Prisma CLI/config chain findings remain |
| 8.8 | Dine-in end-to-end — IN_PROGRESS | Table, order revision, kitchen and settlement API | Role workspaces | MySQL dine-in and browser takeaway | Complete multi-context Chromium dine-in |
| 8.9 | Admin and Manager end-to-end — IN_PROGRESS | Authorized CRUD and finance | Selected real forms | Selected Admin and Manager Chromium mutations | Permission, menu, payroll, task and full control matrix |
| 9.1 | Physical printing — BLOCKED | Authenticated HTTPS bridge and explicit hardware acknowledgment | Ticket queue and reprints | Simulator and worker contract tests | Bridge receiver and physical thermal output verification |
| 9.2 | Kitchen sounds — IN_PROGRESS | Distinct event labels | Per-event toggles, previews and explicit user gesture | Chromium AudioContext completed three distinct previews | Live new, edit and cancel playback on the installed kitchen device |
| 9.3 | Manual UPI QR — VERIFIED | Branch QR and confirmed installment checkout | Customer display, print and cashier confirmation | MySQL checkout and mobile Chromium QR, print preview and partial settlement | Real merchant deposit confirmation occurs in the merchant app |
| 9.4 | Encrypted database backups — IN_PROGRESS | Operator work in progress | Deployment-only access | Pending isolated verification | Scheduling, retention and key management |
| 9.5 | Backup restoration — IN_PROGRESS | Operator work in progress | Deployment-only authorization | Pending isolated verification | Preview, isolated restore and documented evidence |
| 9.6 | HTTPS/cookies — IMPLEMENTED | Production validation, safe cookies and internal API | Same-origin production proxy | Compose syntax and local HTTP | Real ingress/TLS verification |
| 9.7 | Private MySQL networking — VERIFIED | Local MySQL bound to 127.0.0.1, production keeps DB internal | No UI | Live binding and same data-volume/counts verified | None for the configuration |
| 9.8 | Monitoring — IN_PROGRESS | Request IDs, health and worker logs/status | System health view | Health integration | Full monitoring, alarms and operational maintenance |
| 9.9 | Performance — IN_PROGRESS | Current local reads benchmarked | Admin pages split into branches | 120/120 read requests, p95 21.61 ms on test host | Production-scale writes, cross-instance events and resource behavior |
| 9.10 | Deployment — IN_PROGRESS | Compose and migration procedures | Production build successful | Config/build, disposable DB | Final infrastructure verification and runbooks |
| 10 | Realistic development data — IN_PROGRESS | Destructive seed guarded to isolated local `_demo` database | Shared seeded accounts | Tests create isolated known-value fixtures | Internally consistent demo datasets across all modules |
