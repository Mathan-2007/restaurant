# Final implementation security audit

Updated: 29 November 2026

This is a scoped progress audit, not a certification of the whole application.

| Control | Status | Evidence / remaining work |
|---|---|---|
| Session validation on order routes | VERIFIED | `requireAuth` uses the active-session lookup. Existing revoked-session tests pass. |
| Role and branch scope on order creation | VERIFIED | Route allows operational roles and `requireShop` checks the employee's branch assignment. Existing branch authorization applies before transaction work. |
| Active ORDER_TAKING membership | VERIFIED | Parameterized SQL checks branch, task type, assignment/member states, membership and server-side start/end bounds; assignment is shared-locked during creation. |
| Client clock bypass | VERIFIED | Authorization receives server `new Date()`; a spoofed `clientTime` request remains rejected. |
| Request replay | PARTIAL | Existing order endpoint idempotency is retained and the current mobile screen keeps one key during retries. Key persistence across process restart remains unimplemented. |
| Database migration safety | VERIFIED FOR TEST DB | Nullable seating field is added by a forward migration and was applied only to disposable MySQL. Working database backup and deployment remain separate. |
| SQL injection | PARTIAL REVIEW | New raw SQL uses Prisma tagged-template parameters. Full raw query / route audit remains outstanding. |
| Payment concurrency, overpayment, refunds and audit | PARTIAL REVIEW | Existing payment routes have serializing/amount checks and suite coverage; full final acceptance matrix remains outstanding. |
| Socket authorization/revocation | PARTIAL REVIEW | Existing server tests cover revoked sessions and shop isolation. Complete event coverage, reconnection and client stale-state behavior remain. |
| Upload privacy/validation | PARTIAL REVIEW | Existing task photo tests pass; a full file/content/rate-limit review remains. |
| Credential/production configuration | NOT VERIFIED | No production OAuth, push or signing credentials were inspected or added. |
| Dependency vulnerabilities | NOT VERIFIED THIS BATCH | Existing `docs/TESTING.md` records four high backend Prisma tooling findings from a prior audit. Re-run `npm audit` and assess compatible Prisma updates before release; do not force-upgrade. |
| HTTPS, backup, monitoring and production recovery | NOT VERIFIED | Requires production deployment configuration and external infrastructure access. |

No production credentials were added. No payment gateway was introduced. Tests and migrations used only the disposable database.
