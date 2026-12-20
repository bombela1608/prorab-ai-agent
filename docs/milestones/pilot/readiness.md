# Pilot: Readiness

What each pilot story has on `main`, what it waits for outside the team, and how 4 helpers start when the gate opens. The gate is MVP-I5: items 1 (a colleague invited by hand) and 4 (SES production access) are open. Checked against `main` on 2026-12-20.

The stories, their "Needs" and their rules are in [backend](backend.md), [frontend](frontend.md) and [integration](integration.md). This page changes none of them. The order of the [milestones page](../README.md#order-of-the-pilot) stays the plan of record; the order below is a way to staff it.

## Summary

| Group | Stories | Count |
|---|---|---|
| Can be built and finished with fakes and mocks only | B4, B6, B7, B9, B10, B11, F1, F2, F3, F4, F5, F6, F7, F8, F9, F10, F11 | 17 |
| Can be built with fakes; some "Done when" checks or the switch online wait for an outside item | B1, B2, B3, B5, B8 | 5 |
| Cannot finish without outside items | I1, I2, I3, I4, I5, I6 | 6 |

So 22 of the 28 stories can start the minute the gate opens, with no outside service. 17 of them can also be finished that way.

"Fakes" are the fake adapters that each story names, such as `LanguageModel`, `PaymentProvider`, `SmsSender` and `Geocoder`, and the mock API under `src/mocks`. No story needs a real provider to write its code.

## Outside items

They come from the owner. Ask for the slow ones on the day the gate opens.

| Item | Stories | Wait | Note |
|---|---|---|---|
| Twilio account, with our company registered for SMS | B8, I3, I5 | Weeks; the carriers decide | Start first |
| Stripe platform account with Connect | B5, I2, I5 | Days; Stripe checks our company | Test mode is enough for B5 and the automatic part of I2 |
| Texts for customers: terms, privacy, the sentence about SMS | B7, B8, F1, F6 | Owner and lawyer | Code can use placeholder texts until then |
| OpenRouter account with credit, and a key with a monthly spend limit | B3, I1 | 1 day | Spends money |
| Claude Haiku 5.5 in Amazon Bedrock, `us-east-1` | B3, I1 | 1 day | AWS access change |
| AWS: staging, `widget.`, `hooks.`, `*.<platform>`, the embeddings container | B1, B2, I4, I6 | Owner decision | Paid resources and AWS changes |
| AWS: Amazon Location Service for positions | B6 | Owner decision | Access change. B6 works with the fake `Geocoder` until then |
| AWS: SES receiving for email answers | B8, I3 | Owner decision | Locally Mailpit passes emails to `/hooks/email` |
| SES production access | B7, B8, I3, I5 | AWS | The same request as MVP-I5 item 4 |
| Set of 40 questions for the knowledge check | B2 | Owner | "Done when" 1 of B2 |
| Names of 3 companies, and their registration data for SMS | I5 | Owner | Real company data |

## Per story

### Backend

| Story | On `main` | Outside blockers | Start without outside services |
|---|---|---|---|
| B1 Conversations | Schema, worker, conversations with staff operations, widget endpoints with tokens, limits and the stream | `widget.<platform>` online (I4, AWS) | Yes. Left: Firefox and Safari by hand |
| B2 Knowledge | Built and tested with the fake embedder; jobs limited to 1 across workers (#107) | Embeddings container online (AWS, cost); 40 questions and the real model for "Done when" 1 | Yes. Only the online part is left |
| B3 AI assistant | Nothing yet (`ai_run` and its tables are not in the schema) | OpenRouter and Bedrock for "Done when" 1, 2 and 4 | Yes, with the fake `LanguageModel`. "Done when" 3 and 5 to 9 can pass with fakes |
| B4 Quotes | Nothing yet | None | Yes |
| B5 Card payments | Payments and allocations of MVP-B8 | Stripe test mode for "Done when" 1, 3, 4, 5 and 8 | Yes, with the fake `PaymentProvider`. "Done when" 2, 6, 7 and 9 can pass with fakes |
| B6 Scheduling in real life | Visits, holds, time off of MVP | Amazon Location only online | Yes. "Done when" 5 asks for the service switched off, which the fake gives |
| B7 Customer access | Nothing yet | Legal texts before going live; SES production access for real codes | Yes. Codes go to Mailpit locally |
| B8 SMS and email | Email sender of the worker (MVP) | Twilio; SES receiving; real Gmail and Outlook answers ("Done when" 4) | Yes, with the fake `SmsSender` and Mailpit. "Done when" 2, 3, 5 to 9 can pass with fakes |
| B9 Import and clean records | Nothing yet | None | Yes |
| B10 Tasks, notifications and search | Search, notifications with email, tasks, chat topics, `notificationReceived` | None | Yes. Left: the `notify` calls and tasks of the system that later stories add |
| B11 Public demo | Nothing yet | None; it uses only fakes. The role `app_demo` is a new database role: have the code reviewer check it | Yes, after B1 to B10 |

### Frontend

| Story | On `main` | Outside blockers | Start without outside services |
|---|---|---|---|
| F1 Chat widget | `/widget.js`, `/frame`, MessageList, Composer, AiBadge, the booking card, the step for a person, Spanish texts, the mock | None. The booking card needs B3 for real proposals | Yes. Left: screen reader, a WordPress site, Lighthouse, Firefox and Safari by hand |
| F2 Inbox | `/inbox` and `/inbox/[id]` with all views, reply, note, take over, resolve, spam, links, keys | None. Sources behind the AI badge need B3 | Yes |
| F3 AI settings and knowledge | Nothing yet | None | Yes, with the mock |
| F4 Quotes | Nothing yet | None | Yes, with the mock |
| F5 Online payments | Payments pages of MVP | None. Stripe's own pages are not ours | Yes, with the mock of `stripeConnect` and checkout |
| F6 Customer portal | Nothing yet | Legal texts before going live | Yes, with the mock; after F4 and F5 |
| F7 Dashboard, import and messages | Nothing yet | None | Yes, with the mock |
| F8 Planning in the office | Calendar of MVP | None | Yes, with the mock |
| F9 Tasks, notifications and search | Search, bell, `/me/notifications`, `/tasks`, tasks on records | None | Yes. Left: tasks of quotes (with F4), ActivityFeed, the live bell (B10) |
| F10 Demo | Nothing yet | None | Yes, with the mock's demo session |
| F11 Guided tour | Nothing yet | None | Yes, after F10, F2, F4, F5, F7, F8 and F9 |

### Integration

| Story | On `main` | Outside blockers | Start without outside services |
|---|---|---|---|
| I1 A visit through the chat | E2E of the widget in Chrome | OpenRouter and Bedrock; a test website on another domain | No. The e2e files can be written against the fakes first |
| I2 From quote to card payment | Nothing yet | Stripe test mode; one payment with real money | No |
| I3 Customer side | Nothing yet | Twilio; SES receiving; real phones and mailboxes by hand | No. The automatic part runs with Mailpit and the SMS fake |
| I4 Safe changes | Production of MVP-I5 | Staging and hostnames in AWS: paid resources | No |
| I5 First companies | Nothing yet | All accounts above; 3 real companies | No |
| I6 Demo online | Nothing yet | Staging (I4) | No |

## Fastest path for 4 helpers

The longest chain is B4, then B5, then B7, then B8, then I3, then I5. B7 also needs B3 and B6, so those run beside B4. Frontend stories run on the mock beside them. Each row starts when its helper is free and the "Needs" of the story are merged.

| Round | Helper 1 | Helper 2 | Helper 3 | Helper 4 |
|---|---|---|---|---|
| 1 | B4 Quotes | B3 AI, with the fake model | B6 Scheduling, with the fake geocoder | F4 Quotes |
| 2 | B5 Card payments, with the fake provider | B9 Import | F3 AI settings, then the rest of F9 | F7 Dashboard, import |
| 3 | B7 Customer access | F5 Online payments | F8 Planning | F10 Demo |
| 4 | B8 SMS and email, with the SMS fake | F6 Portal | B10 rest, then B11 Demo | F11 Tour |
| 5 | I1, I2, I3 as their outside items arrive | | I4 when the owner approves staging | I6 after I4 and B11 |

I5 comes last. It needs I1 to I4 and real companies.

Rules for every round, as in the brief of the pilot: one story per pull request, each "Done when" check a test seen to fail once, fakes for services without an account, and no paid resource or AWS change without the owner.
