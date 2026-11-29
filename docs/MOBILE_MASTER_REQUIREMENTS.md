# Mobile master requirements

This application reuses the existing RestaurantOS backend and MySQL database. It is a native Expo/React Native application, not a website wrapper.

- Exactly five roles: ADMIN, MANAGER, CASHIER, WAITER, KITCHEN_STAFF.
- Native Android is the first build target; iOS source compatibility is included where Expo supports it.
- Google Sign-In is the production identity provider. Password login is development-only.
- Employee accounts are provisioned in the backend; the mobile app never creates users or assigns roles.
- Branch/object authorization remains server-enforced.
- Sensitive mutations require the mobile CSRF token and bearer session.
- Financial, inventory and task mutations must return success only after backend persistence.

## Authoritative workflow specification (29 November 2026)

[`RESTAURANTOS_NATIVE_MOBILE_WORKFLOW_SPEC.md`](RESTAURANTOS_NATIVE_MOBILE_WORKFLOW_SPEC.md) is the authoritative specification for native mobile workflows and supersedes conflicting mobile requirements in older documents. In particular, Waiter, Cashier and Kitchen Staff use one operational dashboard without permanent bottom tabs; tasks use a single horizontal schedule row; customer orders do not require a fixed table; and task timing and all business permissions remain enforced by the backend. Preserve Admin and Manager business functionality while delivering this workflow in phases.
