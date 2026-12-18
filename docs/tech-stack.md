# Tech stack

Each phase adds only what its stories need. Versions are fixed in the repository.

## MVP

| Area | Choice |
|---|---|
| Language | TypeScript |
| Application | Next.js: pages, GraphQL and REST in one application |
| Background work | One worker process from the same code |
| GraphQL | GraphQL Yoga and Pothos on the server, urql in the browser, types from GraphQL Code Generator |
| Live updates | Server-sent events, started by PostgreSQL `LISTEN` and `NOTIFY` |
| Database | PostgreSQL, through Prisma |
| Events and timers | Tables in PostgreSQL, read by the worker; behind an [interface](architecture.md#interfaces) |
| Sign-in | Own sessions in the database, Argon2id. No sign-in library |
| UI | React, Tailwind CSS, Radix, React Hook Form, Zod, dnd-kit, as in the [UI guide](ui/README.md) |
| Documents | React PDF |
| Files | S3 online, RustFS locally |
| Email | SMTP: SES online, Mailpit locally |
| Tests | Vitest, Testcontainers with real PostgreSQL, Playwright, axe, Storybook |

## Pilot adds

| Area | Choice |
|---|---|
| AI | Model by setting: Claude Haiku 5.5 on Amazon Bedrock, or DeepSeek V4 Flash through OpenRouter |
| Embeddings | Open model BGE-M3 on our own CPU, in a container with Text Embeddings Inference. Stored and searched in PostgreSQL with `pgvector` |
| Chat widget | Preact in an iframe |
| Payments | Stripe Connect and Checkout |
| SMS | Twilio |
| Received email | Amazon SES, passed on by S3 and SNS |
| Position of addresses | Amazon Location Service |
| Reading documents | unpdf for PDF, mammoth for Word |
| Import | Papa Parse |
| Errors, speed, cost of AI | Amazon CloudWatch, with the company on every entry |

## v1.0 adds

| Area | Choice |
|---|---|
| Subscriptions | Stripe Billing |
| Charts | Recharts |
| Workflow editor | React Flow; conditions in CEL |
| Integrations | QuickBooks Online, Slack |
| Second factor | Authenticator apps, SimpleWebAuthn |
| Google sign-in | OpenID Connect, without a sign-in library |
| Encryption of these secrets | AWS KMS |
| Secrets of integrations | AWS Secrets Manager |
| Signing of outgoing webhooks | Standard Webhooks |
| Malware scan | Amazon GuardDuty Malware Protection for S3 |
| Load test | k6 |

## Hosting

| Phase | Setup |
|---|---|
| MVP, until MVP-I5 | Only the developer's machine, with Docker Compose |
| MVP, from MVP-I5 | AWS: one container for the application, one for the worker (ECS Fargate), one small PostgreSQL (RDS) with daily backups, S3, SES |
| Pilot | The same, plus staging with invented data and error monitoring |
| v1.0 | Second copy of application, worker and embeddings, standby database in another zone, CloudFront and WAF in front, malware scan, alarms |

Where data is stored, and which providers receive it, is in [data location](data-location.md).

The [local stack](architecture.md#local-stack) replaces all AWS services on the developer's machine. The setup is written as code with AWS CDK from MVP-I5 on.

## Not now

Added only when its sign appears, not because of a phase.

| Instead of | Add | Sign |
|---|---|---|
| Events in PostgreSQL | NATS or SQS | Jobs wait longer than a minute although workers are added |
| PostgreSQL for live updates and limits | NATS or Valkey | These queries take a noticeable part of the database's time |
| Reports from the main database | Read replica, later a warehouse | Reports slow down daily work |
| One application | A separate service | One part must scale or be released alone; phone calls will be the first |
| ECS rolling release | Gradual release by share of traffic | A bad release has hurt many companies |
| ECS | Kubernetes | A customer contract asks for it |

## Code structure

```text
src/
  app/        pages and API routes
  modules/    crm, orders, schedule, conversations, ai, ... each with commands, queries, graphql, jobs
  platform/   tenancy, transitions, permissions, files, email
  ui/         components
  worker.ts   background work
widget/       website chat, from the pilot
infra/        AWS CDK, from MVP-I5
```

- A command is the only way to change data. Pages, API, AI tools, workflows and jobs call the same commands.
- A module is used only through its `index.ts`.
- Every outside part is behind an [interface](architecture.md#interfaces) with a fake for tests.

## The prototype

`src/` holds an early prototype. Its look is the starting point for the UI. Its database schema, sign-in and simulated AI are replaced. Story MVP-B1 tags the last prototype version as `prototype` and removes its pages, server actions and Prisma schema. The marketing page, privacy and terms stay. There is no data to move.
