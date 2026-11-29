# Restaurant Operations Management System

Secure, multi-branch restaurant operations platform for managers, cashiers, waiters and kitchen staff.

## Development

```sh
docker compose up -d mysql
test -f backend/.env || cp backend/.env.example backend/.env
cd backend
npm install
npm run prisma:generate
npm run prisma:deploy
npm run dev
```

In a second terminal:

```sh
cd frontend
npm install
test -f .env || cp .env.example .env
npm run dev
```

Frontend: `http://localhost:5173` or the alternate Vite port shown in terminal. Backend: `http://localhost:4000`.

## Development Accounts

Password: `Dev@12345`

- `admin@restaurant.local`
- `manager1@restaurant.local`
- `cashier1@restaurant.local`
- `waiter1@restaurant.local`
- `kitchen-staff1@restaurant.local`

The optional demo seed creates six branches in a separate local database whose name ends in `_demo`. Set `DATABASE_URL` to that database before running `SEED_RESET_CONFIRM=YES_RESET_DEVELOPMENT_DATA npm run prisma:seed`. The seed refuses the regular database. See [testing](docs/TESTING.md) for fixtures that do not reset a database.

## Manual UPI payments

Configure the branch business UPI ID and merchant name under **Settings**. In checkout, issue the invoice and show or print its amount-specific QR. Record UPI only after the cashier independently checks the money received in the business app. Displaying or scanning the code does not change the invoice. See [manual payments](docs/PAYMENTS.md).

## Verification

```sh
cd backend && npm test && npm run build
cd ../frontend && npm run build
```
