# Mandatory Technology Stack and Development Instructions

This repository is governed by the following permanent specification. These instructions override conflicting technology choices in future implementation prompts.

## Technology Stack

### Frontend

- React.js with TypeScript
- Vite
- Tailwind CSS
- React Router
- TanStack Query for server-state management
- Socket.IO Client for real-time updates
- Lucide React for icons
- PWA support for mobile, tablet, and desktop

### Backend

- Node.js
- Express.js with TypeScript
- REST API architecture
- Socket.IO for real-time communication
- Zod for request validation
- Multer for controlled image uploads
- Pino for structured logging

### Database

- MySQL 8.4 LTS
- Prisma ORM configured with the MySQL provider
- Database migrations and seed scripts
- Foreign keys, indexes, and unique constraints
- ACID transactions for orders, billing, payments, and inventory

Do not use PostgreSQL, MongoDB, Firebase, or Supabase.

## Project Structure

Maintain this modular architecture:

- `frontend/` — React application
- `backend/` — Node.js Express API
- `backend/prisma/` — MySQL schema, migrations, and seed data
- `backend/src/modules/` — Independent business modules
- `backend/src/middleware/` — Authentication, authorization, and validation
- `backend/src/services/` — Business logic
- `backend/src/sockets/` — Real-time communication
- `backend/src/jobs/` — Scheduled tasks and print queues
- `docs/` — Architecture, API, and database documentation
- `tests/` — Automated tests

## Roles and Authorization

Support exactly five roles:

- Admin — Reserved for future implementation; do not build the admin dashboard
- Manager — Can manage multiple assigned shops
- Cashier — Assigned to exactly one shop
- Waiter — Assigned to exactly one shop
- Kitchen Staff — Assigned to exactly one shop

Every shop-specific operation must enforce shop-level authorization on the backend.

Never trust role information, shop IDs, prices, payment amounts, or permissions supplied by the frontend.

A staff member from one shop must never access orders, tasks, menus, notifications, photos, or financial information belonging to another shop.

## Security Requirements

Security is required from the beginning:

- Secure server-side session authentication
- HttpOnly, Secure production cookies with appropriate SameSite settings
- Argon2id password hashing
- CSRF protection
- Role-based and shop-level access control
- Object-level authorization against IDOR and BOLA
- Parameterized database queries
- SQL injection and XSS prevention
- Strict Zod request validation
- Helmet security headers
- Restricted CORS configuration
- Login and API rate limiting
- Secure file upload validation
- Private photo storage with authorized access
- Session expiration and revocation
- Audit logging for sensitive operations
- Environment variables for credentials and secrets
- Idempotency protection against duplicate orders and payments
- Server-side validation of every order, task, and payment state transition

Do not store authentication tokens, passwords, sensitive business data, or authoritative permissions in localStorage or sessionStorage.

## Database Requirements

The normalized MySQL database must support:

- Users
- Roles
- Shops
- Manager shop assignments
- Employee shop assignments
- Shifts
- Task templates
- Task schedules
- Task assignments
- Task groups
- Task checklists
- Task completion records
- Photo evidence
- Menu categories
- Menu items
- Menu availability
- Order-taking schedules
- Restaurant tables
- Orders
- Order items
- Order revisions
- Kitchen tickets
- Print jobs
- Payments
- Invoices
- Inventory
- Food preparation records
- Remaining food records
- Notifications
- Daily opening and closing records
- Audit logs
- Sessions
- Shop settings

Use proper relationships, timestamps, constraints, and indexes. Use DECIMAL for monetary values and never floating-point values for billing calculations. Store timestamps consistently in UTC and display them according to the shop timezone. All operational data must persist in MySQL; do not use hardcoded arrays or browser storage as substitutes for the database.

## UI and UX Requirements

- Modern, clean, mobile-first interface inspired by restaurant ordering usability
- Large touch-friendly controls
- Minimal navigation
- Role-specific dashboards
- Clear status indicators
- Responsive layouts
- Real-time updates
- Skeleton loading states
- Meaningful empty states
- Clear error messages
- Accessible typography
- Minimal unnecessary animations
- Slide-to-confirm for important operations
- Accessible confirmation alternatives for users unable to slide
- Prevent accidental submissions, duplicate requests, and repeated clicks

Use slide-to-confirm for order submission, task completion, payment requests, and other critical actions.

## Performance Requirements

- Database-level pagination, filtering, and searching
- Optimized MySQL indexes
- Database connection pooling
- Lazy-loaded React routes
- Efficient component rendering
- Image compression
- Shop-specific Socket.IO rooms with server-side authorization
- Background processing for print jobs and scheduled tasks
- Automatic reconnection and state synchronization
- Transaction-safe concurrent operations
- Optimized API response sizes
- Never load an entire database table into the frontend

## Business Logic Requirements

Preserve all implemented workflows:

- Dynamic opening and closing tasks
- Individual and group task assignments
- Recurring task templates
- Time-based task schedules
- Optional mandatory photo evidence
- Dine-in and takeaway orders
- Kitchen ticket printing
- Edited-order notifications with distinct sounds
- Order revision history
- Manager-controlled menus and prices
- Cashier billing and payment confirmation
- Remaining-food and inventory tracking
- Real-time shop-specific updates

Keep service completion and payment completion separate. An order must not be marked fully completed until payment is confirmed.

## Development Workflow

For every implementation prompt:

1. Inspect the existing repository.
2. Understand the existing architecture and database schema.
3. Create a short implementation plan.
4. Implement working frontend and backend functionality.
5. Connect functionality to MySQL.
6. Create necessary database migrations.
7. Add realistic development seed data.
8. Test successful and unsuccessful operations.
9. Test unauthorized access and cross-shop data isolation.
10. Fix errors before completing the phase.
11. Update project documentation.
12. Report implemented features, changed files, test results, and remaining issues.

Never replace working functionality with placeholders or mock implementations. Never disable security controls to make a feature work. Do not implement future phases prematurely.

## Native Mobile Development Priority

- The primary product is the React Native/Expo Android application in `mobile/`; do not spend development time improving the legacy website.
- Keep exactly five roles: ADMIN, MANAGER, CASHIER, WAITER, and KITCHEN_STAFF.
- Production authentication is Google Sign-In only. The mobile password login route is development-only and must remain unavailable in production.
- Use secure native storage for bearer and CSRF session credentials. Never store secrets or authoritative role/branch permissions in AsyncStorage or localStorage.
- Reuse existing `/api` contracts. Enforce branch and object authorization in the backend for every mutation.
- Use native Expo modules for camera, secure storage, haptics, notifications and Socket.IO; do not create a WebView wrapper.
- Every visible action must execute a real mutation or load real data. Do not add placeholders or fabricated statistics.
- Use left-to-right native slide confirmation for critical task, order, billing and payment actions, with an accessible alternative confirmation.
- Live events must use authenticated Socket.IO subscriptions, event deduplication, reconnection invalidation and server-side session/branch rechecks.
- Update `docs/MOBILE_FEATURE_MATRIX.md` and `docs/MOBILE_IMPLEMENTATION_PROGRESS.md` after meaningful implementation batches.
- External blockers: Google OAuth credentials/SHA fingerprints, push credentials, release keystore, HTTPS production origin and physical printer acknowledgement.

## Final Instruction

Whenever a future prompt mentions PostgreSQL, replace it with an equivalent MySQL-compatible implementation. Use React.js, Node.js, Express.js, and MySQL throughout the project.

Prioritize development in this order:

1. Security
2. Data integrity
3. Functionality
4. Performance
5. User experience
6. Scalability

Do not begin the complete application until explicitly instructed by Prompt 01 or a subsequent implementation prompt. Implement each phase individually.

## Current authoritative mobile workflow

The mobile workflow document [`docs/RESTAURANTOS_NATIVE_MOBILE_WORKFLOW_SPEC.md`](../docs/RESTAURANTOS_NATIVE_MOBILE_WORKFLOW_SPEC.md) supersedes conflicting mobile workflow/navigation/table/task-timing requirements above. Preserve the five roles and all working backend/security behavior; Admin and Manager still require their business-management surfaces. Waiter, Cashier and Kitchen Staff enter a single shared operational dashboard without bottom tabs. Their schedule is one horizontally scrolling row, customer orders use flexible references without mandatory fixed tables, and task/order/payment authorization remains backend enforced. Track implementation and verification in the mobile feature matrix and progress log.
