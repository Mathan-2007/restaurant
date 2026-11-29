# RestaurantOS — Complete Native Mobile Workflow and Dashboard Redesign

The previous mobile application architecture does not fully match my actual restaurant operational requirements.

This document supersedes all previous conflicting mobile UI, navigation, table management, task timing, customer management and order workflow requirements.

Modify the existing React Native application. Do not recreate the project.

Read the existing source code, Copilot instructions, mobile requirements, feature matrix and implementation progress before making changes.

Preserve existing working backend functionality, security, financial records and database records.

Implement actual functionality. Do not stop after planning.

# 1. Core product vision

This application is a manager-controlled, time-based restaurant employee workflow system.

It must not look like a complicated restaurant management ERP for operational employees.

The primary objective is to make employees immediately understand what they need to do at the current time.

The manager controls the daily operational schedule.

Employees perform their assigned work from a single dashboard.

Exactly five roles exist:

- ADMIN
- MANAGER
- CASHIER
- WAITER
- KITCHEN_STAFF

Admin has a separate business management interface.

Manager has an appropriate management interface.

Waiter, Cashier and Kitchen Staff must have a single operational dashboard.

The application must be simple enough for employees with limited technical knowledge to operate without training.

# 2. Remove unnecessary operational navigation

For Waiter, Cashier and Kitchen Staff, remove unnecessary bottom navigation and separate permanent tabs such as:

- Tables.
- Orders.
- Tasks.
- Alerts.
- Kitchen.
- Billing.
- Profile tabs.

Replace these with a single dynamic dashboard.

A small profile icon in the header is sufficient for account information and logout.

Notifications should appear through contextual banners, indicators and sounds rather than requiring a dedicated alerts page.

Use contextual bottom sheets, modals or focused full-screen forms when additional space is necessary.

For example, clicking Take Order can open a focused native ordering form.

After submitting the order, return directly to the dashboard.

Do not remove useful underlying APIs or business records merely because their separate navigation pages are no longer required.

# 3. Manager and branch assignments

Admin can assign any number of stores to a manager.

There must be no arbitrary maximum number of assigned stores.

Manager can switch between assigned stores.

Cashier, Waiter and Kitchen Staff belong to exactly one store.

All employee tasks, menus, ingredients, orders, payments, kitchen tickets and notifications must remain strictly branch-isolated.

Manager must never accidentally assign tasks to employees from another branch.

Changing the selected branch must refresh all branch-specific information and clear stale data from the previous branch.

# 4. Dynamic task creation

Manager must be able to create any operational task.

Do not hardcode task names or schedules.

Task creation fields:

- Task title.
- Written instructions.
- Branch.
- Scheduled date.
- Start time.
- End time.
- Assigned employees.
- Checklist items.
- Optional or mandatory photo evidence.
- Required photo count.
- Completion policy.
- Review requirement.
- Recurrence.
- Task category or operational action type.

Manager can create simple written tasks with no checklist when appropriate.

Manager can add any number of bullet-point checklist items.

Each checklist item can be marked required or optional.

Photo evidence must be configurable by the manager.

The employee should see the camera icon only when photo evidence is permitted or required.

Manager must be able to preview exactly how an assigned task will appear on the employee dashboard.

# 5. Individual and combined assignments

Manager must be able to assign tasks to:

- One specific employee.
- Multiple selected employees.
- All waiters.
- All cashiers.
- All kitchen staff.
- All operational employees of the branch.
- A custom employee group.

Support two explicit completion modes.

## Individual mode

Each assigned employee must complete their own task independently.

Each employee has independent checklist progress, evidence and completion status.

## Collaborative mode

Multiple employees work on a shared task with tracked individual contributions and a clearly defined shared completion rule.

Manager can review who completed each checklist item and who submitted evidence.

One employee must not accidentally complete every other employee's individual task.

Collaborative task updates must synchronize in real time.

# 6. Dynamic task types

Implement a reusable task system that supports different operational actions.

The manager chooses the task type when creating a task.

Supported task types should include:

## A. Written instruction task

A simple instruction that the employee reads and performs.

Example: Open the restaurant.

## B. Checklist task

A task containing required or optional bullet-point checklist items.

Example:

- Clean dining surfaces.
- Wash utensils.
- Arrange chairs.

## C. Photo evidence task

A written or checklist task requiring optional or mandatory photo evidence.

## D. Order-taking session

A scheduled operational task that enables authorized waiters or cashiers to create new customer orders only during the assigned time window.

## E. Kitchen operations session

A scheduled task that displays incoming kitchen orders, preparation progress and relevant kitchen actions.

## F. Food preparation task

A task that specifies dishes, ingredients, preparation quantities and instructions.

## G. Remaining food and ingredient verification

A task that allows employees to report actual remaining food, ingredients and wastage.

## H. Custom task

A flexible task containing manager-defined instructions, checklist items, evidence requirements and supported operational actions.

These are reusable functional task types, not fixed task names.

The manager can create unlimited tasks using these supported types.

# 7. Single employee dashboard — Exact layout

This is the most important UI requirement.

Waiter, Cashier and Kitchen Staff must use the same reusable dashboard architecture.

The actual task content changes according to role, permissions, assigned tasks and current time.

Dashboard structure from top to bottom:

## Section A — Compact header

Display only:

- Employee name.
- Current store.
- Role.
- Current date.
- Shift timing.
- Small profile icon.

Do not waste screen space with large greetings, unnecessary banners or business statistics.

## Section B — Today's Schedule

Replace the existing vertical schedule list with a horizontally scrollable grid.

Mandatory layout:

- Exactly one row.
- Dynamically generated multiple columns.
- Compact rectangular task cards.
- Consistent card width.
- Horizontal scrolling.
- No wrapping into multiple rows.
- No large vertical schedule list.

Use a horizontal React Native FlatList or an equivalent performant native implementation.

Each schedule card must display:

- Task name.
- Start time.
- End time.
- Status icon.
- Status colour.

Colour rules:

- Green: Completed.
- Orange: Ongoing or pending.
- Grey: Upcoming and locked.
- Red: Overdue or missed.

Example horizontal arrangement:

[Opening] [Cleaning] [Preparation] [Take Orders] [Closing]

The number of cards must depend entirely on actual manager assignments.

Automatically scroll to the current task when the dashboard opens or the active task changes.

Allow employees to manually scroll backward and forward.

Clicking a completed task opens its read-only completion details.

Clicking a future task shows its scheduled time and instructions but does not unlock its operational actions.

Clicking an ongoing task displays its actual working content.

When multiple tasks are active, allow the employee to switch between them without losing progress.

## Section C — Current task

This must occupy the main working area of the dashboard.

Display:

- Task title.
- Written instructions.
- Start time.
- End time.
- Remaining time when useful.
- Required checklist items.
- Optional checklist items.
- Photo evidence when configured.
- Appropriate operational controls.
- Slide-to-complete.

The content must dynamically change based on task type.

For a checklist task, display the checklist.

For an order-taking session, display the ordering interface.

For a kitchen operations session, display kitchen tickets.

For a food preparation task, display preparation instructions and quantities.

For a remaining food task, display quantity-entry fields.

Do not display every operational module simultaneously.

## Section D — Next task

Show a compact preview of the next scheduled task.

Display:

- Task name.
- Scheduled start time.
- Scheduled end time.
- Locked status.

Future tasks must not become actionable before their scheduled start time.

## Section E — Completed tasks

Display completed task history below the current and next tasks.

Show:

- Task name.
- Actual completion time.
- Submitted evidence.
- Approval status where applicable.

Allow employees to expand completed task details.

Keep this section compact so it does not distract from current work.

# 8. Strict task timing and completion rules

All timing restrictions must be enforced by the backend using authoritative server time.

Do not trust the mobile device clock.

Use the branch timezone for schedule display.

Store timestamps consistently in UTC.

For ordinary scheduled tasks:

1. Before start time, the task is locked.
2. At start time, the task becomes active.
3. During the task period, employees can read instructions, complete checklist items and capture evidence.
4. The final completion action becomes available only during the last five minutes before the scheduled end time.
5. Required checklist items and mandatory evidence must be satisfied before completion.
6. Employee slides to complete.
7. Backend validates the completion request.
8. Only after backend confirmation does the task become completed.

Example:

Task: Clean restaurant.

Start: 3:15 PM.

End: 3:30 PM.

Checklist available from 3:15 PM.

Completion unlocks at 3:25 PM.

Completion window: 3:25 PM until 3:30 PM.

Before 3:25 PM, the completion slider must be disabled.

Show a clear message:

Completion unlocks at 3:25 PM.

For tasks shorter than five minutes, completion must not become available before the scheduled start time.

If the deadline passes without completion:

- Mark the task overdue or missed.
- Keep the unfinished task visible.
- Do not automatically mark it completed.
- Require an authorized manager extension, reopening or documented late-completion policy.
- Record the actual completion time and reason.

Manager can configure authorized schedule exceptions.

All exceptions must be audited.

Completing a task early must not unlock the next task before its scheduled start time.

For example, if cleaning finishes at 3:27 PM and preparation starts at 3:30 PM, preparation remains locked until 3:30 PM.

Do not apply the ordinary checklist completion rule in a way that prevents ongoing order fulfillment, kitchen preparation, billing or payment processing.

# 9. Task completion gesture

Implement a reusable native left-to-right slide confirmation component.

The employee must deliberately drag the slider from left to right.

A simple accidental tap must not complete the task.

Requirements:

- Disabled before the completion window.
- Disabled while required checklist items remain unchecked.
- Disabled while mandatory evidence is missing.
- Disabled during an active submission.
- Smooth gesture animation.
- Haptic feedback.
- Reset when released before the required threshold.
- Loading indicator during backend submission.
- Success state only after backend confirmation.
- Error recovery.
- Duplicate submission prevention.
- Accessible alternative confirmation mechanism.

Use the same confirmation component for important order and payment actions where appropriate.

# 10. Manager task management interface

Manager must have a simple but powerful management interface.

Manager dashboard should show:

- Selected store.
- Today's schedule.
- Assigned employees.
- Employee progress.
- Ongoing tasks.
- Upcoming tasks.
- Overdue tasks.
- Pending approvals.
- Current operational sessions.

Provide a prominent Assign Task action.

The manager must be able to:

- Create a task.
- Edit an existing task.
- Duplicate a task.
- Cancel a task.
- Reschedule a task.
- Extend a task.
- Reassign employees.
- Change checklist requirements.
- Configure photo evidence.
- Review completed tasks.
- Approve or reject evidence.
- Request resubmission.

When a manager edits an assigned task:

- Notify affected employees.
- Update their dashboards in real time.
- Preserve relevant task history.
- Do not silently discard already completed checklist items or submitted evidence.
- Handle version conflicts safely.

# 11. Reusable schedules and task templates

Manager should not recreate the same schedule every day.

Implement:

- Save task as template.
- Save complete daily schedule as template.
- Copy yesterday's schedule.
- Duplicate an existing task.
- Daily recurrence.
- Weekly recurrence.
- Selected weekdays.
- Custom recurring schedules.
- Individual and collaborative assignment templates.
- Pause recurrence.
- Resume recurrence.
- Edit future occurrences.
- Schedule preview before publishing.

Prevent duplicate recurring tasks.

Changes to templates must not silently modify historical completed tasks.

# 12. Order-taking time windows

Order taking is a special manager-assigned operational task.

Manager chooses:

- Store.
- Date.
- Start time.
- End time.
- Authorized waiters.
- Authorized cashiers.
- Available menu.
- Permitted order types.
- Applicable operational instructions.

Example:

Take Orders.

Start: 4:00 PM.

End: 9:00 PM.

Assigned employees: Selected waiters and cashiers.

During this time window, the employee dashboard automatically displays the order-taking interface.

Before 4:00 PM:

- Take New Order is locked or unavailable.
- Employee cannot submit a new order through direct API requests.

Between 4:00 PM and 9:00 PM:

- Authorized employees can create new orders.
- The current task area displays the relevant ordering interface.

At or after 9:00 PM:

- New order creation becomes unavailable.
- Existing orders remain visible until resolved.
- Kitchen can finish existing orders.
- Waiters can serve existing orders.
- Cashiers can generate bills and accept payments.
- Authorized employees can complete existing customer workflows.

Never abandon unpaid or unfinished customer orders when an ordering session ends.

Use backend authorization for order-taking windows.

Do not enforce this only by hiding the mobile button.

If a draft was created before the window ended but submitted afterward, reject new order submission unless an authorized exception applies.

Manager can extend an ordering session when necessary.

Record extensions and exceptions in the audit history.

# 13. Remove mandatory fixed table management

The restaurant must not depend on fixed table numbers.

Remove fixed table grids and mandatory table selection from the operational mobile workflow.

Reason:

Multiple independent customer groups may sit at the same table.

The number of tables may differ between stores.

Employees may use their own flexible customer identification references.

Replace mandatory table-based ordering with customer-based ordering.

Each customer order must have a unique backend-generated identifier.

A customer reference is only a human-readable identification label.

Examples:

- Window side.
- Group A.
- Near entrance.
- Blue shirt group.
- Table 5, Group 2.
- Outdoor seating.
- Family near counter.

Do not require a fixed list of tables.

Allow multiple customer orders to use the same seating reference.

Never use the reference text as the unique database identifier.

Preserve historical table-related records and existing database relationships where necessary.

Make table references optional through safe backward-compatible migrations.

Do not delete historical orders or table data.

# 14. Customer identification

When a customer arrives, the waiter or cashier creates a customer order.

The initial form should contain:

- Customer name.
- Customer phone number.
- Custom customer identification or seating reference.
- Order type: Dine-in or Takeaway.

The seating reference is a simple editable text field.

Allow the employee to enter whatever reference helps identify the customer.

Ask for customer name and phone number.

Provide an authorized anonymous or walk-in option if the customer declines to share personal information.

Validate phone numbers when supplied.

Support repeated customers without accidentally merging unrelated active orders.

Protect customer information.

Do not expose customer phone numbers to kitchen staff when unnecessary.

Do not use customer information for marketing without appropriate consent.

Keep customer data accessible only to authorized employees.

# 15. Manager menu and dish management

Manager controls the menu for each assigned store.

Manager must be able to:

- Create food categories.
- Add food items.
- Upload food images.
- Set food names.
- Set prices.
- Set descriptions.
- Configure available quantities.
- Mark food available or unavailable.
- Configure breakfast, lunch and dinner menus.
- Configure time-based menus.
- Assign menus to order-taking sessions.
- Configure store-specific dishes.
- Temporarily stop selling an item.
- Update prices without changing historical orders.

Different stores may have different menus, prices and availability.

Waiter and Cashier must see only the menu applicable to their current store and authorized ordering session.

The backend must validate current prices, availability and order-taking permissions.

Never trust client-submitted prices.

# 16. Waiter dashboard during order-taking

When the assigned order-taking session becomes active, replace the ordinary current task checklist with a simple ordering workspace.

Display:

- Active session timing.
- Take New Order button.
- Pending customer orders.
- Ready-to-serve orders.
- Awaiting payment orders.
- Completed orders.

Keep the design compact.

Do not introduce separate permanent navigation tabs.

Use collapsible sections or contextual filters when there are many orders.

Pending orders must appear in orange.

Completed orders must appear in green.

Use additional text labels to distinguish preparing, ready, served and awaiting payment.

Do not rely only on colour.

# 17. Complete customer order creation

When the waiter selects Take New Order:

Step 1: Customer information.

- Customer name.
- Phone number.
- Custom seating reference.

Step 2: Select food.

Display:

- Food categories.
- Search.
- Food name.
- Price.
- Available quantity when applicable.
- Food image when available.
- Add button.
- Quantity controls.

Step 3: Review order.

Display:

- Selected items.
- Quantities.
- Special instructions.
- Subtotal.
- Applicable taxes.
- Total amount.

Step 4: Slide to confirm order.

Only after successful slide confirmation and backend validation should the order reach the kitchen.

Before confirmation:

- The order is a draft.
- Kitchen must not receive a ticket.
- No kitchen notification should be triggered.
- No kitchen print job should be generated.

After confirmation:

- Create the confirmed order.
- Generate a unique order number.
- Send the order to the correct branch kitchen.
- Generate a kitchen print job.
- Play the new-order notification sound.
- Return the waiter to the dashboard.
- Display the customer order under Pending.

Prevent duplicate order creation if the employee retries a request.

# 18. Pending customer order card

Each active customer order card should display:

- Order number.
- Customer name.
- Custom seating reference.
- Order time.
- Item count.
- Total amount.
- Kitchen status.
- Payment status.
- Relevant actions.

Available actions depend on the current order state.

Possible actions:

- View order.
- Edit order.
- Mark served.
- Request payment.
- View invoice.
- Show payment QR.
- View payment confirmation.

Do not display actions that are not valid for the current order state.

Keep fulfillment and payment status separate.

A served order is not automatically paid.

A paid order is not automatically fulfilled.

# 19. Order editing

Waiter or authorized cashier can edit an existing eligible order.

Allow:

- Add items.
- Remove items.
- Change quantities.
- Change special instructions.
- Update customer reference.
- Provide edit reason where required.

Before submitting the edit, show the differences between the original and updated order.

Require slide-to-confirm for submitting an order revision.

After successful confirmation:

- Save a new order revision.
- Preserve previous order history.
- Notify the kitchen immediately.
- Display an EDITED banner on the kitchen dashboard.
- Play a distinct edited-order sound.
- Generate an EDITED kitchen print ticket.
- Include the accurate changes in the ticket.

Example:

Order #104 — EDITED.

Added: Chicken Biryani × 1.

Removed: Parotta × 2.

Changed: Fried Rice quantity 1 to 3.

Updated instruction: Less spicy.

Do not send the entire order as a new duplicate order.

Kitchen staff must clearly understand what changed.

If an item has already been prepared, enforce appropriate cancellation or manager-approval rules.

Prevent concurrent revisions from overwriting one another.

Do not allow unauthorized edits to settled invoices.

Use existing financial correction mechanisms when necessary.

# 20. Kitchen Staff single dashboard

Kitchen Staff must use the same single-dashboard architecture.

The top contains the horizontal Today's Schedule grid.

The main working area changes according to the assigned task.

During opening or cleaning tasks:

- Show written instructions.
- Show checklist.
- Show photo evidence if required.
- Show completion slider.

During preparation tasks:

- Show assigned dishes.
- Show preparation targets.
- Show ingredients.
- Show quantities.
- Show relevant instructions.

During kitchen operations:

- Show incoming orders.
- Show preparing orders.
- Show edited orders.
- Show ready orders.

During closing tasks:

- Show remaining food checks.
- Show ingredient checks.
- Show wastage reporting.
- Show cleaning and closing instructions.

Do not create a separate permanent Kitchen tab.

Existing unfinished kitchen tickets must remain accessible even when the scheduled kitchen session ends.

# 21. Kitchen order cards

Each kitchen ticket must display:

- Order number.
- Customer reference when useful.
- Dine-in or Takeaway.
- Ordered items.
- Quantities.
- Special instructions.
- Order creation time.
- Preparation timer.
- Revision number.
- Current status.

Kitchen actions:

- Accept or start preparation.
- Update preparation progress.
- Mark individual items ready.
- Mark complete order ready.
- Acknowledge edited order.
- View revision differences.

Use large, clear touch targets suitable for a busy kitchen.

Avoid unnecessary customer personal information.

Do not display customer phone numbers to kitchen staff unless a legitimate operational requirement exists.

# 22. Kitchen notification banners and sounds

When a new order arrives:

- Display a small contextual notification banner.
- Play a distinct new-order sound.
- Highlight the new kitchen ticket.

When an order is edited:

- Display a clearly visible EDITED banner.
- Play a different sound.
- Highlight the changed items.

When an order is cancelled:

- Display a cancellation banner.
- Play an appropriate distinct sound.

When a manager assigns or changes an important task:

- Display a contextual task notification.

Do not create a permanent Alerts tab for operational employees.

Use native sound playback.

Avoid excessive repeated sounds.

Deduplicate events using unique event identifiers.

Do not replay old notifications unnecessarily after reconnection.

Use foreground real-time notifications and appropriate native push notifications for background delivery.

Do not claim guaranteed background delivery without actual platform support and verification.

# 23. Kitchen printing

Reuse the existing backend printing architecture.

Generate kitchen print jobs only after confirmed operational actions.

Support:

- New order tickets.
- Edited order tickets.
- Cancellation notices.
- Reprints.
- Failed print retries.

An edited ticket must clearly contain the word EDITED.

Include:

- Order number.
- Revision number.
- Timestamp.
- Added items.
- Removed items.
- Changed quantities.
- Changed instructions.

Do not generate duplicate preparation instructions.

Track print job status.

Distinguish:

- Queued.
- Sending.
- Acknowledged.
- Failed.
- Simulated.

Never mark a simulated print as physically printed.

If physical printer hardware is unavailable, complete the software integration and document the hardware verification blocker.

# 24. Dine-in payment workflow

When the customer finishes eating:

1. Waiter opens the pending customer order.
2. Waiter reviews the order.
3. Waiter slides to request payment.
4. Cashier receives the billing request.
5. Backend generates or retrieves the existing invoice.
6. Customer can pay using the displayed business UPI QR or at the cashier.
7. Cashier independently verifies the actual received payment.
8. Cashier manually confirms payment.
9. Backend records the transaction.
10. Waiter dashboard receives the updated payment status.
11. Fully paid and fulfilled order becomes completed.
12. Completed order appears in green.

Requesting payment must not automatically mark the order paid.

Showing the QR must not automatically mark the order paid.

An order remains pending or awaiting payment until actual payment is confirmed.

# 25. Google Pay Business payment architecture

We do not use Razorpay, Stripe or any other payment gateway.

Do not add payment gateway dependencies.

Use the existing Google Pay Business UPI QR workflow.

Each store must have its own authorized merchant information and UPI configuration.

Support:

- Display business UPI QR.
- Amount-specific UPI QR when configured.
- Cash payments.
- Manually confirmed UPI payments.
- Manually confirmed card payments.
- Partial payments.
- Split payments.
- Outstanding balances.
- Full refunds.
- Partial refunds.

Payment process:

1. Display the correct invoice amount.
2. Display the correct store's UPI QR.
3. Customer scans the QR using a UPI application.
4. Customer pays.
5. Cashier independently checks the received money in Google Pay Business.
6. Cashier manually confirms the actual received amount.
7. Backend records the payment and updates the outstanding balance.

Never treat a screenshot, QR scan or client-side success message as verified payment.

Record transaction references when available.

Prevent duplicate payment references where applicable.

Record:

- Store.
- Order.
- Invoice.
- Amount.
- Payment method.
- Confirming employee.
- Confirmation time.
- Transaction reference when available.

Only authorized employees can confirm payments.

Preserve existing financial safeguards and reconciliation.

# 26. Cashier single dashboard

Cashier must also have only one operational dashboard.

The horizontal Today's Schedule remains at the top.

During ordinary assigned tasks, display the relevant instructions and checklist.

During an active order-taking session, display:

- Take New Order.
- Takeaway orders.
- Pending billing requests.
- Awaiting payment.
- Completed orders.

Billing requests and outstanding customer payments must remain accessible outside the order-taking window so existing orders can be settled.

Cashier should not need to navigate through multiple permanent tabs.

Use contextual forms for invoices, payment confirmation, refunds and reconciliation.

# 27. Takeaway workflow

For parcel or takeaway customers:

1. Customer approaches cashier.
2. Cashier enters customer details or authorized walk-in information.
3. Cashier selects Takeaway.
4. Cashier selects food items.
5. Cashier reviews the order.
6. Cashier confirms the order.
7. Cashier generates the invoice.
8. Customer pays.
9. Cashier independently verifies actual payment.
10. Cashier manually confirms payment.
11. Fully paid order is released to the kitchen.
12. Kitchen receives the notification and print job.
13. Kitchen prepares the food.
14. Kitchen marks the order ready.
15. Waiter or authorized employee hands over the parcel.
16. Employee confirms handoff.
17. Order becomes completed.

Do not release unpaid or partially paid takeaway orders to the kitchen by default.

If an authorized alternative business policy exists, enforce it explicitly and audit its use.

# 28. Food preparation and ingredient management

Manager purchases or records ingredients for each store.

Manager can configure:

- Ingredient name.
- Purchased quantity.
- Unit.
- Purchase cost.
- Supplier.
- Purchase date.
- Assigned store.
- Expected usage.
- Available stock.

Manager can assign food preparation tasks.

Example:

Prepare Chicken Biryani.

Target: 50 portions.

Time: 3:30 PM to 4:00 PM.

Ingredients:

- Rice.
- Chicken.
- Onion.
- Tomato.
- Spices.

The assigned employee dashboard must display the actual preparation instructions and target quantities.

Allow reporting:

- Planned quantity.
- Actual prepared quantity.
- Ingredient consumption.
- Wastage.
- Remaining quantity.
- Notes.
- Photo evidence when configured.

Do not deduct inventory twice.

Use existing inventory and accounting functionality.

# 29. Closing and remaining food verification

Manager can assign end-of-day verification tasks to kitchen staff, waiters, cashiers or selected employees.

Manager chooses which food items and ingredients must be checked.

Employee dashboard displays the required quantity-entry fields.

For each item, support:

- Item name.
- Unit.
- Prepared quantity when applicable.
- Remaining quantity.
- Wasted quantity.
- Actual stock count.
- Reason for discrepancies.
- Photo evidence if required.

Employee completes the required checks and slides to submit during the authorized completion window.

Manager can:

- Review the report.
- Compare expected and actual stock.
- Approve.
- Reject.
- Request correction.
- Review historical records.

Approved inventory adjustments must be recorded accurately.

Preserve audit history.

# 30. Manager complete daily workflow

The manager's daily workflow should be straightforward.

Before opening:

- Select store.
- Review ingredients.
- Record purchases.
- Configure available dishes.
- Configure prices and quantities.
- Prepare employee schedules.
- Assign opening and cleaning tasks.
- Assign preparation tasks.
- Configure order-taking windows.
- Assign closing tasks.

During operations:

- Monitor employee progress.
- Review submitted evidence.
- Handle overdue tasks.
- Extend or reschedule tasks.
- Update food availability.
- Monitor pending customer orders.
- Monitor kitchen preparation.
- Handle operational exceptions.

At closing:

- Assign remaining food verification.
- Review ingredient counts.
- Review wastage.
- Review employee completion.
- Review unresolved orders and payments.
- Review cashier reconciliation.
- Prepare or reuse tomorrow's schedule.

Manager must be able to perform these actions from the native application.

# 31. Admin application

Admin remains separate from the operational employee dashboard.

Preserve all previously documented Admin business management requirements.

Admin must be able to:

- Create and manage stores.
- Assign any number of stores to managers.
- Create and manage employees.
- Provision Google accounts.
- Configure roles and permissions.
- Review branch operations.
- Review orders and payments.
- Manage inventory and suppliers.
- Review vegetable purchases.
- Manage expenses.
- Manage attendance and payroll.
- Review profit and loss.
- Review financial analytics.
- Access historical records.
- Review audit logs.
- Configure system settings.
- Review system health.
- Review backup status.

Admin can access authorized branch workspaces while preserving the actual Admin identity in audit records.

Do not allow unauthorized financial changes or modification of original immutable audit evidence.

Do not prioritize unnecessary Admin redesign over completing the core employee workflow.

# 32. Authentication

Production authentication must remain Google Sign-In only.

Temporary email/password authentication is allowed for development testing.

Requirements:

- No public registration.
- No user-selected role.
- Admin provisions employee accounts.
- Backend verifies Google identity.
- Only authorized active employees can sign in.
- Role and branch assignments come from the backend.
- Secure native session storage.
- Session restoration.
- Session revocation.
- Secure logout.
- Production development login disabled.

Google OAuth credentials may require my input.

Do not let missing Google credentials block unrelated development.

# 33. Native UI/UX requirements

The application must be native React Native, not a WebView or embedded website.

Design principles:

- Simple.
- Fast.
- Clean.
- Compact.
- Professional.
- Minimal navigation.
- Large touch targets.
- Clear task status.
- Contextual actions.
- Consistent spacing.
- Readable typography.
- Smooth gestures.
- Meaningful loading states.
- Clear error messages.

Use green for completed work.

Use orange for ongoing and pending work.

Use grey for locked future work.

Use red for overdue work and errors.

Use text and icons alongside colour for accessibility.

Avoid:

- Excessive dashboards.
- Unnecessary statistics.
- Large decorative cards.
- Unnecessary graphs for operational employees.
- Fixed table grids.
- Permanent Orders tabs.
- Permanent Tasks tabs.
- Permanent Alerts tabs.
- Permanent Billing tabs.
- Excessive buttons.
- Cluttered headers.
- Placeholder screens.
- Fake data.

The employee should be able to open the application, understand the current task and perform it immediately.

Use compact native forms and contextual bottom sheets.

Support small phones, large phones and tablets.

# 34. Real-time synchronization

Reuse existing authenticated Socket.IO infrastructure.

Synchronize:

- New task assignments.
- Task edits.
- Checklist updates.
- Collaborative task progress.
- Task completion.
- Manager approvals.
- Manager rejections.
- Schedule changes.
- Order-taking window changes.
- Menu availability changes.
- New orders.
- Edited orders.
- Cancelled orders.
- Kitchen readiness.
- Billing requests.
- Payment confirmations.
- Remaining food reviews.

Implement:

- Authenticated connections.
- Branch-specific subscriptions.
- User-specific events.
- Automatic reconnection.
- Event deduplication.
- Query refresh.
- Missed-event recovery.
- Session revocation.
- Connection state handling.

Do not expose events across unauthorized branches.

# 35. Security and backend enforcement

All important business rules must be enforced on the backend.

The mobile application is not a trusted authorization boundary.

Enforce:

- Role permissions.
- Branch ownership.
- Employee task ownership.
- Manager branch assignments.
- Task start times.
- Task completion windows.
- Required checklist items.
- Required photo evidence.
- Order-taking time windows.
- Menu availability.
- Correct menu prices.
- Order state transitions.
- Payment authorization.
- Duplicate transaction prevention.
- Inventory consistency.
- Session revocation.

Do not trust:

- Device clock.
- Client-provided role.
- Client-provided branch.
- Client-provided price.
- Client-provided completion status.
- Client-provided payment status.
- Modified mobile application requests.

Use transactions and concurrency protection for critical operations.

Use private evidence storage.

Validate uploaded files.

Protect customer personal information.

Do not expose passwords, session credentials or database secrets.

# 36. Database migration and compatibility

Inspect the existing Prisma schema and backend APIs.

Determine which existing structures can support the revised workflow.

Reuse existing functionality wherever possible.

Add safe forward migrations only when required.

Potential schema changes may include:

- Optional table association.
- Customer name and phone.
- Custom seating reference.
- Task operational type.
- Order-taking session assignments.
- Task completion timing policy.
- Individual checklist progress.
- Collaborative task contributions.
- Task version history.
- Order revision differences.

These are potential requirements, not instructions to duplicate existing models.

Inspect the actual schema first.

Preserve historical records.

Do not delete existing table records merely because fixed tables are no longer mandatory.

Do not rewrite applied migrations.

Do not reset the regular database.

Do not run destructive seeds against the regular database.

Use an isolated disposable database for migration and integration testing.

Back up the regular database before applying approved migrations.

# 37. Offline and network failure handling

The application must clearly handle network failures.

Allow safe cached viewing of assigned tasks and appropriate menu information.

Clearly indicate offline or stale data.

Do not claim successful task completion without backend confirmation.

Do not claim successful order submission without backend confirmation.

Do not claim successful payment recording without backend confirmation.

Do not silently queue sensitive financial actions.

Preserve safe local drafts where appropriate.

When connectivity returns:

- Refresh permissions.
- Refresh schedules.
- Revalidate order-taking windows.
- Revalidate menu prices and availability.
- Revalidate order state.
- Prevent duplicate submissions.

# 38. Realistic test dataset

Create or reuse a safe isolated test dataset.

Include:

- One Admin.
- Multiple Managers.
- Multiple stores.
- Multiple waiters.
- Multiple cashiers.
- Multiple kitchen staff.
- Individual tasks.
- Collaborative tasks.
- Written tasks.
- Checklist tasks.
- Optional photo tasks.
- Mandatory photo tasks.
- Future tasks.
- Ongoing tasks.
- Completed tasks.
- Overdue tasks.
- Order-taking sessions.
- Kitchen operations sessions.
- Different branch menus.
- Customer-based dine-in orders.
- Multiple customer groups sharing the same seating reference.
- Takeaway orders.
- Edited orders.
- Partial payments.
- Completed payments.
- Ingredients.
- Food preparation.
- Remaining food.
- Wastage.

Use INR and Asia/Kolkata where appropriate.

Do not hardcode test data into production screens.

# 39. Example complete daily schedule

Use this only as an example for testing.

Do not hardcode it into application logic.

3:00 PM to 3:15 PM:

Open restaurant.

Written instructions and optional photo.

3:15 PM to 3:30 PM:

Clean restaurant.

Required checklist and mandatory photo.

3:30 PM to 4:00 PM:

Food preparation.

Manager-defined preparation quantities.

4:00 PM to 9:00 PM:

Order-taking session for assigned waiters and cashiers.

Kitchen operations session for assigned kitchen staff.

9:00 PM to 9:30 PM:

Remaining food and ingredient verification.

9:30 PM to 10:00 PM:

Closing and cleaning tasks.

The employee dashboard must automatically adapt throughout this schedule.

Manager can create completely different schedules for other stores, dates and employees.

# 40. Mandatory native acceptance tests

Test actual functionality on the connected Android device or a compatible emulator.

## Task workflow

Verify:

- Manager creates a written task.
- Manager creates a checklist task.
- Manager configures mandatory photo evidence.
- Manager assigns one employee.
- Manager assigns multiple employees.
- Individual completion remains independent.
- Collaborative progress synchronizes.
- Future task is locked.
- Task becomes active at scheduled start.
- Checklist can be completed during the task.
- Completion slider remains disabled before the last five minutes.
- Completion becomes available during the allowed window.
- Mandatory photo validation works.
- Backend rejects unauthorized early completion.
- Completed task becomes green.
- Next task remains locked until its scheduled start.
- Overdue task remains visible.
- Manager can approve or reject evidence.

## Schedule UI

Verify:

- Exactly one horizontal row.
- Dynamically generated columns.
- No vertical wrapping.
- Correct chronological ordering.
- Automatic scrolling to current task.
- Manual scrolling.
- Correct status colours.
- Multiple active tasks.
- Small phone layout.
- Large phone layout.
- Tablet layout.

## Ordering window

Verify:

- Order creation is blocked before start time.
- Order creation works during the authorized period.
- Order creation is blocked after end time.
- Direct API requests cannot bypass the restriction.
- Existing orders remain actionable after the session ends.
- Manager extension works.
- Device clock changes cannot bypass restrictions.

## Customer-based ordering

Verify:

- No mandatory table selection.
- Customer name and phone form.
- Authorized walk-in option.
- Custom seating reference.
- Multiple customers can share the same reference.
- Unique order identifiers.
- Draft order does not reach kitchen.
- Confirmed order reaches the correct kitchen.
- Other branches cannot access the order.

## Order editing

Verify:

- Add items.
- Remove items.
- Change quantities.
- Change instructions.
- Accurate revision differences.
- EDITED notification banner.
- Distinct notification sound.
- Correct edited print job.
- No duplicate kitchen orders.

## Payment workflow

Verify:

- Waiter requests payment.
- Cashier receives request.
- Invoice is generated once.
- Correct store UPI QR is displayed.
- QR display does not confirm payment.
- Cashier manually confirms actual payment.
- Partial payment leaves outstanding balance.
- Full payment settles the invoice.
- Duplicate payment is prevented.
- Completed and fulfilled order becomes green.

## Takeaway workflow

Verify:

- Cashier creates takeaway order.
- Invoice generated.
- Unpaid order does not reach kitchen.
- Partially paid order does not reach kitchen by default.
- Fully paid order reaches kitchen.
- Kitchen prepares order.
- Authorized employee confirms handoff.
- Order becomes completed.

## Security tests

Verify:

- Cross-branch task access blocked.
- Cross-branch order access blocked.
- Unauthorized manager access blocked.
- Role escalation blocked.
- Early task completion blocked.
- Unauthorized order creation blocked.
- Unauthorized payment confirmation blocked.
- Sensitive data exposure prevented.
- Duplicate submissions prevented.
- Session revocation works.

# 41. Resolve previous testing gaps

The previous implementation reported 19 backend tests passed and 25 skipped.

Investigate why tests were skipped.

Configure the required isolated database and test environment.

Run all applicable tests.

Do not remove skip conditions without understanding their purpose.

Do not count skipped tests as successful.

Run:

- Mobile TypeScript typecheck.
- Backend TypeScript build.
- Backend integration tests.
- Authentication tests.
- Branch isolation tests.
- Task timing tests.
- Ordering window tests.
- Payment concurrency tests.
- Native Android end-to-end tests.
- Android debug APK build.

Record actual results.

# 42. Execution order

Complete the implementation in this order:

Phase 1: Inspect existing code and update conflicting project requirements.

Phase 2: Remove unnecessary operational bottom navigation.

Phase 3: Implement the single dashboard and one-row horizontal schedule.

Phase 4: Implement dynamic task types and manager task assignment.

Phase 5: Implement backend-enforced task timing and completion windows.

Phase 6: Complete individual and collaborative tasks, checklists and camera evidence.

Phase 7: Implement manager-controlled order-taking sessions.

Phase 8: Replace mandatory table selection with flexible customer-based orders.

Phase 9: Complete Waiter ordering and editing workflow.

Phase 10: Complete Kitchen dashboard, revision notifications, sounds and print jobs.

Phase 11: Complete Cashier dashboard, billing and manual UPI payments.

Phase 12: Complete takeaway workflow.

Phase 13: Complete manager menu, ingredient, preparation and closing workflows.

Phase 14: Complete Admin requirements.

Phase 15: Verify security, real-time synchronization and all native workflows.

Phase 16: Optimize performance and generate updated APK.

Do not repeat already verified implementation unnecessarily.

# 43. Persistent documentation

Update:

- .github/copilot-instructions.md
- docs/MOBILE_MASTER_REQUIREMENTS.md
- docs/MOBILE_FEATURE_MATRIX.md
- docs/MOBILE_IMPLEMENTATION_PROGRESS.md
- docs/MOBILE_API_CONTRACT.md
- docs/MOBILE_TESTING.md
- docs/MOBILE_SETUP.md
- docs/MOBILE_RELEASE.md

Mark this revised document as the authoritative mobile workflow specification.

Remove or clearly supersede conflicting requirements concerning:

- Fixed tables.
- Mandatory table selection.
- Operational bottom navigation.
- Separate permanent Orders pages.
- Separate permanent Alerts pages.
- Unrestricted order-taking.
- Early task completion.
- Previous vertical schedule design.

Preserve unrelated valid requirements.

Track each feature using:

- NOT_STARTED
- IN_PROGRESS
- IMPLEMENTED
- VERIFIED
- BLOCKED

Record actual evidence for verified features.

After each implementation batch, record:

- Completed features.
- Changed files.
- Test results.
- Remaining defects.
- Pending migrations.
- External blockers.
- Exact next implementation task.

# 44. Mandatory working rules

- Work inside the existing project.
- Modify the existing React Native application.
- Reuse the existing backend.
- Do not recreate the project.
- Do not rebuild the website.
- Do not introduce fixed table dependencies.
- Do not introduce unnecessary employee navigation.
- Do not hardcode daily schedules.
- Do not hardcode task names.
- Do not create fake data.
- Do not create placeholder screens.
- Do not weaken backend authorization.
- Do not destroy existing records.
- Do not expose secrets.
- Do not overwrite unrelated changes.
- Do not push changes without authorization.
- Do not claim untested features are verified.
- Do not stop after planning.

Missing Google OAuth credentials, push notification credentials, printer hardware or release signing must not block independent software implementation.

Continue achievable work.

If usage limits are approaching, save the exact current progress and next task in the documentation.

# 45. Final deliverables

Provide:

1. Updated native React Native application.
2. Single operational dashboard for Waiter, Cashier and Kitchen Staff.
3. One-row horizontal dynamic schedule.
4. Complete Manager task assignment.
5. Individual and collaborative task completion.
6. Strict server-enforced task timing.
7. Manager-controlled order-taking sessions.
8. Flexible customer-based ordering without mandatory tables.
9. Complete order editing.
10. Kitchen notifications and printing integration.
11. Manual Google Pay Business UPI workflow.
12. Complete dine-in and takeaway workflows.
13. Ingredient and remaining food management.
14. Separate Admin business dashboard.
15. Actual native Android screenshots.
16. Actual automated test results.
17. Updated feature matrix.
18. Safe migration instructions.
19. Updated installable Android APK.
20. Remaining external blockers.

Start by inspecting the existing mobile application and implementing the revised single-dashboard architecture.

The most important requirement is simplicity.

The manager assigns the work. The employee opens the application, sees the current task, performs it and completes it.

Everything must dynamically follow the manager's schedule.

Implement the actual application now.