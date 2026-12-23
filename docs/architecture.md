# Architecture

References: [tech stack](tech-stack.md), [multi-tenancy](multi-tenancy.md), [state machines](state-machines.md), [roadmap](roadmap.md).

## Overview

```mermaid
flowchart LR
  browser[Browser] --> app
  subgraph code[One codebase]
    app[Application: pages, GraphQL, REST]
    worker[Worker: events, timers, AI]
    modules[Modules: crm, orders, schedule, finance, ai]
    ports[Interfaces]
    app --> modules
    worker --> modules
    modules --> ports
  end
  app --> db[(PostgreSQL)]
  worker --> db
  ports --> outside[Adapters: files, email, events, live updates, AI, payments, SMS]
```

- One application and one worker share all code. They are started with different commands.
- Modules contain the business rules. They know interfaces, not products: no module imports an SDK of AWS, Stripe, Twilio or a message system.
- PostgreSQL holds all data. Files are the only data outside it.

## Interfaces

Each outside part has an interface in `src/platform/<name>/index.ts` and its adapters next to it. A setting selects the adapter at the start. Adding or changing an adapter never changes a module.

| Interface | Does | Setting | First adapter | Can be replaced by | From |
|---|---|---|---|---|---|
| `FileStore` | Upload links for one type and size, download links, size, read of all or the first bytes, copy inside the store, delete of one file or a folder | `FILES_ADAPTER` | `s3` | Another S3 service by address alone | MVP |
| `EmailSender` | Send one email, report bounces | `EMAIL_ADAPTER` | `smtp`, used with Amazon SES | Any SMTP service; `ses-api` | MVP |
| `EventBus` | Publish events, handle them at least once in groups of jobs, repeat after errors | `EVENTS_ADAPTER` | `postgres` | `nats` (JetStream), `sqs` | MVP |
| `LiveUpdates` | Tell open pages that something changed | `LIVE_ADAPTER` | `postgres` (`LISTEN` and `NOTIFY`) | `nats`, `valkey` | MVP |
| `ErrorReporter` | Report errors with company and version | `ERRORS_ADAPTER` | `log` | Any monitoring service | MVP |
| `LanguageModel` | One answer with tools. It is in `src/modules/ai/model`, because only the module `ai` uses it | `AI_MODEL`, `AI_FALLBACK_MODEL` | `openrouter`, `bedrock`, and `fake` for tests and local work | Any provider with tool use | Pilot |
| `Embedder` | Text to vector | `EMBEDDINGS_ADAPTER` | `tei` | `bedrock`, with all vectors computed again | Pilot |
| `PaymentProvider` | Payment page, refund, messages from the provider | `PAYMENTS_ADAPTER` | `stripe` | Another provider | Pilot |
| `EmailReceiver` | Receive emails, returned emails and complaints | `EMAIL_RECEIVER_ADAPTER` | `ses`, and `mailpit` for local work | Any service with a signed call | Pilot |
| `Geocoder` | Address to position | `GEOCODER_ADAPTER` | `amazon-location`, and `simulated` for local work | Another service | Pilot |
| `SmsSender` | Send, receive, report delivery | `SMS_ADAPTER` | `twilio` | Another provider | Pilot |
| `BillingProvider` | Purchase, change and end of our plans, messages from the provider | `BILLING_ADAPTER` | `stripe` | Another provider | v1.0 |
| `Encryptor` | Encrypt and decrypt a short value with a key outside the database | `ENCRYPTION_ADAPTER` | `kms`, and `local` for local work | `vault` | v1.0 |
| `FileScanner` | Check a file for malware | `SCANNER_ADAPTER` | `guardduty`, and `simulated` for local work | `clamav` | v1.0 |
| `SecretStore` | Keys of companies for their integrations | `SECRETS_ADAPTER` | `aws`, and `file` for local work | `vault` | v1.0 |
| `Integration` | Connect, push, pull, for one outside system | By connection | `quickbooks`, `slack` | More systems | v1.0 |

**Rules**
- An interface speaks the language of the product: `send({ to, template, data })`, not the fields of a provider. It returns our errors, not those of the SDK.
- It offers only what we use. A special ability of one product is not added.
- Every interface has a `fake` adapter for tests, which keeps everything in memory.
- One set of contract tests per interface runs against each adapter, the fake included. An adapter that fails them cannot be selected.
- A company with `is_demo` always uses the fakes of the interfaces that reach people or paid services. The list is in [PILOT-B11](milestones/pilot/backend.md#pilot-b11-public-demo).
- We write an adapter when we need it. Until then the interface and the contract tests are enough to keep the way open.

**Events.** Writing an event is always part of the database transaction, in `outbox_event`. The adapter only decides how it gets from there to its handlers: `postgres` lets the worker read the table; `nats` or `sqs` would send it on. So an event cannot be lost when the adapter changes, and handlers stay the same. Handlers must accept an event twice and in another order.

**Live updates and rights.** Each listener of `LiveUpdates` runs in the async context of its own `listen` call, so it reads with the rights of the request that subscribed. Otherwise every message would run in the context that opened the shared listening connection; when that was a demo session, every company read as `app_demo` and saw nothing (#734). A contract test holds this for each adapter.

**Jobs of the worker.** The worker runs all handlers of one event as one job. A handler names its group when it is added: `ai`, `knowledge`, `send` or the default group. Each group takes its own events up to its limit, so a slow group never delays another group or a timer. The limit of `knowledge` holds across all workers together, so documents are read one at a time against the embeddings container. A job holds its event and renews the hold while it runs, without a transaction. If the worker dies, another worker takes the event when the hold ends. A job that runs longer than the time limit of its group ends with an error, frees its place and is tried again later. A new event wakes the worker through the `LiveUpdates` adapter in its transaction (`notifyOnCommit`), and reading the table stays as the safety net. Limits and times are in [PILOT-B1](milestones/pilot/backend.md#pilot-b1-conversations).

**Email over SMTP.** The connection is encrypted from the start (port 465, as online) or with STARTTLS, which is then required: a service that does not offer it gets no email, so a sign-in or an invoice never goes over the network in plain text. Only a service on this machine, such as Mailpit, gets plain text. Connections stay open between emails.

**PostgreSQL is not behind an interface.** Row-level security, exclusion constraints, transactions and vector search are part of our rules, and another database would not have them. Every PostgreSQL of version 17 or later with `pgvector` can be used, from AWS or elsewhere.

## Local stack

`npm run dev` starts everything on one machine, without a cloud account or internet access after the first download.

| Online | Local container | Address | Phase |
|---|---|---|---|
| RDS PostgreSQL | `pgvector/pgvector`, PostgreSQL 17 | `localhost:5432` | MVP |
| S3 | RustFS | `localhost:9000` | MVP |
| SES | Mailpit; received mail is shown at `localhost:8025` | `localhost:1025` | MVP |
| ECS | Application and worker, started by Node.js | `localhost:3000` | MVP |
| Embedding service | The same image and model as online. It needs about 2 GB of memory, so it starts only with `docker compose --profile embeddings up --detach` | `localhost:8081` | Pilot |
| Bedrock, OpenRouter | `fake` with written answers. With a key in `.env.local` the real model | — | Pilot |
| Stripe | `stripe-mock`; messages are sent by a test tool. With a key, Stripe's test mode | `localhost:12111` | Pilot |
| Twilio | `fake`, which shows messages in Mailpit | — | Pilot |
| Email received through SES | Mailpit, which calls `/hooks/email` for each message | — | Pilot |
| Amazon Location Service | Adapter `simulated`, which makes a random position from the address | — | Pilot |
| Hostnames of widget, hooks and companies | `widget.localhost:3000`, `hooks.localhost:3000`, `alpha.localhost:3000` | — | Pilot |
| Secrets Manager | Adapter `file`, which keeps keys in a local file outside Git | — | v1.0 |
| KMS | Adapter `local`, with a key from `.env.local` | — | v1.0 |
| GuardDuty | Adapter `simulated`, which refuses the standard test file for virus scanners | — | v1.0 |
| Stripe Billing | `stripe-mock` and the test tool of the pilot. With a key, Stripe's test mode | `localhost:12111` | v1.0 |
| QuickBooks, Slack | `fake`, which keeps records in memory and shows them at `localhost:3000/dev/outbox` | — | v1.0 |
| Hostnames of API and console | `api.localhost:3000`, `ops.localhost:3000` | — | v1.0 |

- The adapters `s3` and `smtp` are the same locally and online. Only address and keys differ.
- The same application answers on all hostnames. The hostname decides which routes exist: staff pages are never on the hostname of a company.
- Each online service is replaced by a small container or a simple adapter. There is no emulator of AWS.
- The local stack proves that our code works. Rights, networks, limits and delivery of real email are tested online.
- Container images have a fixed version.

## Online

| Part | MVP | v1.0 |
|---|---|---|
| Application, worker | One container each on ECS Fargate | Two of each, in two zones |
| PostgreSQL | One small RDS instance, daily backup | Standby in a second zone |
| In front | Load balancer with HTTPS | CloudFront and WAF |
| Files, email | S3, SES | The same |

From the pilot on there is a third container for embeddings, reachable only from the application and the worker. The hostnames `widget.`, `hooks.` and `*.<platform>` lead to the same application. `api.` and `ops.` follow in v1.0. What can be added later, and the sign for it, is in [not now](tech-stack.md#not-now).
