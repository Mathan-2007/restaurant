# Deployment

`docker compose up -d mysql` is for local development and binds MySQL to loopback.

Use `docker-compose.prod.yml` for a production stack. Supply `MYSQL_PASSWORD`, `DATABASE_URL` with the internal MySQL host `mysql`, distinct random `SESSION_SECRET` and `CSRF_SECRET`, and the public HTTPS `CORS_ORIGIN` through runtime secret management. MySQL and the API stay internal to the Compose network. The frontend binds to loopback port 8080 and proxies the API and Socket.IO, so put a TLS reverse proxy in front of it.

Build the images, bring up MySQL, and use the backend container to run `npx prisma migrate deploy` before opening traffic to the application. Validate migrations on a copy, and take a coordinated backup of MySQL and private evidence before upgrading. The production environment enforces secure cookies and HTTPS origins. Never run the destructive demo seed on production.

Both images built and booted in the isolated `restaurantos-verify` Compose project. A fresh MySQL instance applied 16 migrations, nginx proxied `/health`, the `/profit-and-loss` route served the SPA directly, and only the frontend published a host port on `127.0.0.1:8080`. Deployment infrastructure still needs TLS, recovery, monitoring and hardware verification.

## Update the regular development database

On 29 November 2026, `restaurant_management` still had 13 applied migrations. These five forward migrations passed on isolated MySQL and are pending on the regular database:

- `20261129170000_manual_upi_installments`
- `20261129171000_physical_print_ack`
- `20261129172000_task_text_widths`
- `20261129173000_shift_attendance`
- `20261129174000_remaining_food_review`

After backing up the regular database, run this from the repository root with `backend/.env` configured for `restaurant_management`:

```sh
cd backend
npm run prisma:deploy
npm run prisma:generate
```

Restart the API after migration and client generation. The local MySQL service already binds to `127.0.0.1:3306`. Its existing volume and row counts were verified after applying the port configuration.
