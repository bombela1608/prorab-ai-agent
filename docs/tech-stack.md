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
| AI | DeepSeek V4.1 Flash through OpenRouter. Claude Haiku 5.5 on Amazon Bedrock answers when it fails. See [AI through OpenRouter](#ai-through-openrouter) |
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

## AI through OpenRouter

The chat of the pilot uses the cheapest DeepSeek model that calls tools, through [OpenRouter](https://openrouter.ai). The binding settings are in [PILOT-B3](milestones/pilot/backend.md#pilot-b3-ai-assistant).

| Setting | Value |
|---|---|
| `AI_MODEL` | `openrouter:deepseek/deepseek-v4.1-flash-1214` |
| `AI_FALLBACK_MODEL` | `bedrock:us.anthropic.claude-haiku-5-5` |
| `AI_DAILY_COST_LIMIT` | `1`, in US dollars per company and day; the default when it is not set |
| `OPENROUTER_API_KEY` | Key of our OpenRouter account, with a monthly spend limit. In AWS Secrets Manager online, in `.env.local` for local work |
| Providers | `anyscale`, `deepinfra`, `fireworks`, sorted by price |

**Why this model.** Prices from the OpenRouter catalog of December 17, 2026, in US dollars for 1 million tokens. A step is one call of the model in an answer: about 5,000 cached tokens of instructions and tools, 1,500 new tokens and 250 tokens of output.

| Model | Provider | Input | Cached input | Output | Cost of a step |
|---|---|---|---|---|---|
| `deepseek/deepseek-v4.1-flash-1214` | `anyscale` | 0.054 | 0.001 | 0.216 | $0.00014 |
| `deepseek/deepseek-v4.1-flash-1214` | `deepinfra`, fp8 | 0.098 | 0.003 | 0.294 | $0.00024 |
| `deepseek/deepseek-v4.1-flash-1214` | `fireworks` | 0.15 | 0.003 | 0.60 | $0.00039 |
| `deepseek/deepseek-v4-flash-0731` | `deepinfra`, fp8 | 0.06 | 0.015 | 0.18 | $0.00021 |
| `deepseek/deepseek-v4.1-flash-1017` | `deepinfra`, fp8 | 0.098 | 0.003 | 0.294 | $0.00024 |

- An answer has at most 6 steps, so it costs less than $0.001. The daily limit of 1 US dollar covers more than 1,000 answers.
- Only providers with zero data retention are listed. Endpoints with fp4 quantization are left out, because they can call tools less exactly. The 50 test conversations decide whether a model may be used.
- `:batch`, `spot` and `flex` endpoints are cheaper but can wait or stop. The chat cannot wait, so they are not used.
- Names that move, such as `~deepseek/deepseek-flash-latest`, are not used. A new version is a new model and runs the 50 conversations first.

**Checking prices again.** Prices change every month. Read them before a change of the model:

```bash
curl -s https://openrouter.ai/api/v1/models/deepseek/deepseek-v4.1-flash-1214/endpoints
curl -s https://openrouter.ai/api/v1/endpoints/zdr
```

The first lists the providers of the model with price, quantization and uptime. The second lists the endpoints with zero data retention. Both need no key.

**Account settings.** In the [privacy settings](https://openrouter.ai/settings/privacy) of our account, switch on zero data retention for all requests, and deny providers that train on inputs. Requests repeat both, so a changed setting does not open a gap.

## OpenRouter for coding agents

OpenRouter runs an [MCP server](https://openrouter.ai/docs/guides/overview/mcp-server). A coding agent uses it to read models, prices, providers and the OpenRouter documentation while it works on PILOT-B3. The application does not use it.

Add it to Claude Code once per person:

```bash
claude mcp add --transport http openrouter https://mcp.openrouter.ai/mcp
claude mcp login openrouter
```

The second command opens the browser. Inside a session, `/mcp`, then **openrouter** and **Authenticate** does the same.

- Sign-in makes a separate key named `OpenRouter MCP: <app name>`. It ends after 7 days at the latest, and has a spend limit of $10 that can be changed on the approval page. After 7 days, sign in again.
- `send-message`, `send-batch` and the tools that make images, speech or video spend money of the account. The other tools only read.
- The key of the application is never used for the MCP server. Customer data is never sent through it.
- For all people of the project at once, add `--scope project` to the first command. This writes `.mcp.json` into the repository. Each person still signs in alone.
- Codex: `codex mcp add openrouter --url https://mcp.openrouter.ai/mcp`, then `codex mcp login openrouter`.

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
