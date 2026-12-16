# ProRab AI Agent

A web service with which small companies run their daily work: requests, customers, orders, calendar, invoices and payments.

Start with [AGENTS.md](AGENTS.md) and the [milestones page](docs/milestones/README.md). The commands are listed there in [commands](docs/milestones/README.md#commands).

## Start on your machine

You need Node.js of the version in `.nvmrc` and Docker with Compose.

1. Run `npm install`.
2. Run `npm run dev`. It copies `.env.example` to `.env.local` if that file is missing, starts PostgreSQL, RustFS and Mailpit, applies the migrations, and starts the application and the worker.
3. Open `http://localhost:3000`. Emails of the application arrive at `http://localhost:8025`.

No cloud account is needed. The [local stack](docs/architecture.md#local-stack) explains which container replaces which online service.

### Docker with Colima on a Mac

Tests start containers with Testcontainers. With Colima, tell Testcontainers where Docker is:

```bash
echo "docker.host=unix://$HOME/.colima/default/docker.sock" >> ~/.testcontainers.properties
```
