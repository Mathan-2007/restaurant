# Manual checkout and branch UPI

RestaurantOS uses manual cashier confirmation for cash, UPI, card and split tender. There is no payment gateway configuration, merchant API, webhook or automatic settlement.

## Setup and use

1. In the branch's **Settings**, enter its business UPI ID and merchant display name. An Admin can configure any branch; a Manager can configure assigned branches subject to the branch settings permission. Give a reason for any payment address change. UPI is available only for INR.
2. Issue the invoice on the cashier's checkout screen. Select all or part of its outstanding amount. Show or print the amount-specific QR. Its `upi://pay` data includes the configured address, merchant name, amount, currency and invoice description.
3. The customer scans with a UPI app. Before manually confirming in RestaurantOS, open the merchant app and check the actual incoming transfer, recipient and amount. A displayed or scanned code and a customer screenshot are not evidence that money arrived.
4. Enter the reference if the merchant app provides one. Provided UPI references are unique across the organization after normalizing case, spaces and hyphens. Card references are unique within a branch. Enter the card terminal reference when available. Split tenders must add up to the selected installment.
5. Record the rest of the balance in one or more installments. Each record links to the invoice and includes the actor, amount, method, branch and time. Duplicate retries under the same idempotency key return the original payment.
6. Takeaway stays out of the kitchen until fully funded unless the branch explicitly enables the earlier preparation policy. Handoff requires the full balance to be confirmed. Refunding a payment before handoff increases the amount still due. After a settled sale, refunds are separate financial adjustments and never reopen the sale.

## Rollout

The forward migration retains original references, reserves historical values present in successful payment records and links unambiguous historical invoices. It does not delete payments, rewrite old invoices or infer historical transaction references. For deployment instructions, see [DEPLOYMENT.md](DEPLOYMENT.md).
