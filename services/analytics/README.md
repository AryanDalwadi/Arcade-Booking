# Analytics service

Owns the **analytics** bounded context and its PostgreSQL schema/database. Utilization and loyalty facts stay in this database. `GET /v1/revenue` reads completed payments, refunds, booking tax snapshots, and venue names through separate read connections.

## Run

Build `packages/contracts` first, then run `npm install`, `npm run migrate`, and `npm run dev` in this directory. Copy `.env.example` to `.env`.

- Liveness: `GET /health/live`
- Readiness: `GET /health/ready`
- API base: `/v1`
- Staff utilization: `GET /v1/utilization` (Dynamo-shaped projection; PostgreSQL `event_facts` is the log of record)
- Staff revenue: `GET /v1/revenue?preset=month&grain=day` (net cash, GST, and taxable revenue)

Kafka/Redis startup failures are logged with the dependency name. The process remains alive where safe, but readiness stays false until required dependencies connect. SIGTERM/SIGINT stop HTTP acceptance and close adapters.

## Ownership

Database: `arcade_analytics`. Migrations in `migrations/` create only this service's tables. 

