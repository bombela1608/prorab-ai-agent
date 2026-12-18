# Roadmap

Start of the work: [milestones](milestones/README.md). References: [state machines](state-machines.md), [tech stack](tech-stack.md), [multi-tenancy](multi-tenancy.md), [data model](data-model.md), [API](api/README.md), [UI](ui/README.md), [wireframes](wireframes/README.md).

## Phases

| Phase | Question it answers | Result | Who uses it |
|---|---|---|---|
| **MVP** | Can a team run a job on it? | Companies sign up, invite their team and take a request to a paid invoice | We and a few invited companies |
| **Pilot** | Does AI bring in and book work? | AI answers and books on the website. Quotes, card payments, reminders, customer portal, real planning of people. A public demo with a guided tour | 3 to 5 real companies |
| **v1.0** | Can we sell it without our help? | Plans, billing, automation, QuickBooks and Slack, public API, reports, security, data export | Anyone who signs up |

Each phase adds only what its question needs.

## Milestones

| | Frontend | Backend | Integration |
|---|---|---|---|
| **MVP** | [Team, calendar, invoices](milestones/mvp/frontend.md) | [Tenancy, roles, orders, invoices](milestones/mvp/backend.md) | [Connect, test, deploy](milestones/mvp/integration.md) |
| **Pilot** | [Chat, inbox, portal](milestones/pilot/frontend.md) | [AI, quotes, card payments, messages](milestones/pilot/backend.md) | [Connect AI, Stripe, Twilio; staging](milestones/pilot/integration.md) |
| **v1.0** | [Billing, automation, reports, security](milestones/v1.0/frontend.md) | [Plans, workflows, QuickBooks, API, export](milestones/v1.0/backend.md) | [Connect, harden, launch](milestones/v1.0/integration.md) |

```mermaid
flowchart LR
  subgraph MVP
    mf[Frontend] --> mi[Integration]
    mb[Backend] --> mi
  end
  subgraph Pilot
    pf[Frontend] --> pi[Integration]
    pb[Backend] --> pi
  end
  subgraph v1[v1.0]
    vf[Frontend] --> vi[Integration]
    vb[Backend] --> vi
  end
  mi --> pf & pb
  pi --> vf & vb
```

## How the three milestones work together

- The [GraphQL schema](api/README.md) is the contract. It is agreed first and changed only together.
- **Frontend** builds screens against a mock server made from the schema.
- **Backend** implements the schema and proves it with tests that need no screen.
- **Integration** replaces the mock with the real server, one story at a time, and tests the whole path.
- Frontend and backend run in parallel. An integration story starts as soon as both sides of it are ready.
- Deployment is the last story of the MVP.

## Moving to the next phase

| From | When |
|---|---|
| MVP to pilot | The path from request to paid invoice works online, and three companies that tried it agree to join the pilot |
| Pilot to v1.0 | Three companies ran all their orders on it for four weeks, without a double booking, a wrong balance or a leak between companies |
| v1.0 to later | Ten paying companies, set up without our help |

## After v1.0

The rest of the product stays planned and already has data model, API and wireframes: mobile apps, routes and phone agent; analytics and forecasts; stock, purchasing and production; marketing and HR; white label, single sign-on and ERP. The order is decided by what paying companies ask for.

## Story format

Each story has an id such as `MVP-B3` (phase, side, number). Its parts are explained on the [milestones page](milestones/README.md#a-story).
