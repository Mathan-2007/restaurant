# RestaurantOS accounting policy

## Dates and recognition

- Customer receipts debit cash clearing and credit customer deposits. Cash clearing combines actual cash entries and manually recorded electronic tender. It is not a bank reconciliation or a claim of provider settlement.
- Dine-in sales are recognized on settlement. Paid takeaways are recognized at handoff. Before handoff a takeaway collection remains a deposit. The sale recognizes gross sales before tax and a separate sales tax liability.
- Sales returns reverse sales and the invoice's proportional tax. The difference between consecutive cumulative tax allocations assigns the final residual exactly. Refunds of deposits reduce the deposit. Refunds do not restore prepared food to ingredient stock.
- Approved purchases debit tracked inventory or unallocated-purchase clearing and credit supplier payable unless already paid. A supplier settlement reduces payable and cash clearing, never COGS. Purchase records may carry a separate commercial record date. Physical stock history follows receipt recording time.
- Approved expenses accrue on the expense record date. An already-paid expense records cash on that date. Explicit settlement of an accrued expense uses the recording time. Payroll accrues at the approved period end, then payment reduces payroll payable. Paying an older approval without an accrual posts at the known payment date.
- Journal reports use inclusive ISO instants. A single-branch P&L filter uses the branch timezone. Combined filters use the reporting browser timezone. Comparison uses the immediately prior equal elapsed interval.

## Weighted inventory valuation

- Every item has a stock unit, quantity and independently nullable value. Purchases convert compatible mass, volume and count units. Different measurement families require a separate stock item. A conversion that cannot fit three quantity decimals must use a finer stock unit.
- Tracked landed cost includes transport, entered nonrecoverable tax, and the applied discount. The system allocates the total using invoice-line weights and cumulative cent rounding. Lines with no ingredient mapping stay in a separate clearing account.
- Receipts add their landed cost to existing known stock. Weighted cost is the remaining known value divided by quantity. Outgoing movements take rounded cost; the last withdrawal clears any remaining cents. Transfers post equal value to both branches and convert recipient quantities. Unknown stock remains unknown when mixed with a receipt unless counted and independently revalued.
- One meal's recipe is a per-serving quantity specification. The system records the effective recipe version, ingredient names, actual stock units, quantities, and monetary values at settled fulfillment. Preparation records never deduct these same ingredients. Insufficient or missing stock is flagged rather than creating negative stock, and the cost gap keeps profit unavailable.
- Inventory usage outside sales and waste reduce stock separately. Unpriced movements remain marked. Older inventory began with no trusted cost baseline and migration does not infer a value.

## Reporting and audit

The journal has a unique business event and source ID per entry. It only writes balanced, single-sided posting lines. Database constraints validate each line and applications write journal, stock, order state and applicable audit data in one transaction. Prior unbalanced legacy transaction summary rows are retained but are excluded from the new journal report.

The P&L labels recorded amounts, exposes missing and legacy transaction counts, and withholds profit when relevant costs or reconciliations are missing. Admin can record an evidenced inventory valuation at its current quantity or append missing cost to a new sale snapshot. The original snapshot and movements remain unchanged. Historic orders from before the journal rollout without snapshots are flagged and still require an explicit opening/reconstruction process. Menu-item contribution is before returns because the current refund model does not identify returned order lines.

Supplier balances exclude unverified legacy partial payments from the known amount and count them separately. The cash flow statement reports recorded journal movements and marks legacy source rows outside the journal. It does not estimate previous cash disbursements.

## Operating the screens

- Admin `Profit & Loss` and `Financial Overview`: choose date and branches, compare the prior interval, drill into journal accounts and export CSV, or resolve missing sale costs.
- Admin `Suppliers`, `Purchases` and `Expenses`: manage supplier records, review incoming purchases, post supplier settlements and record expenses.
- Admin or Manager `Inventory`: manage ingredients, movements, stock transfers and recipe quantities. Admin can additionally post an evidenced valuation.
