# Pilot: Integration

AI joins the working system first. The last story brings in real companies.

Start with the [milestones page](../README.md): order, decisions for all stories, commands, terms.

**Needed from the owner**

| Item | Needed for | Note |
|---|---|---|
| OpenRouter account with credit, and a key with a monthly spend limit | B3 | For the model of the chat. The account settings are in the [tech stack](../../tech-stack.md#ai-through-openrouter) |
| Access to Claude Haiku 5.5 in Amazon Bedrock, region `us-east-1` | B3 | For the fallback. Asked for once in the AWS account |
| Stripe platform account with Connect | B5 | Stripe checks our company. Start at step 1 |
| Twilio account, with our company registered | B8 | Start at step 1. The carriers decide, and the time is not certain |
| Texts for customers: terms, privacy, the sentence about SMS | B7, B8 | Text with legal meaning |
| Names of 3 companies, and their registration data for SMS | I5 | Legal name, tax number, address, website |

## PILOT-I1 A visit through the chat

As a visitor, I book in the chat, and the team sees it.

**Status:** Closed on 2026-12-23 at the end of development, partly built. Built: the e2e of a booking in the chat and of a person taking over, against the fake model (#701, #458). Not built: the run against a real model on a website that is not ours (done when 1), which needs the paid AI of #743, on hold · **Needs:** F1, F2, F3, F9, B1, B2, B3, B10

**Build:** real operations of these stories; a website for tests on another domain; `e2e/chat-booking.spec.ts`, `e2e/chat-person.spec.ts`

**Behaviour**
- Question, answer, choice of time, confirmation, order, calendar: one path without reloading.
- The first words of an answer appear within three seconds for most messages. Most means 80% of the messages in the 50 test conversations.
- A handover appears in the inbox at once. The person's answer appears in the widget. "At once" means within 2 seconds.
- If the AI service is down, the visitor is told, and the conversation waits for a person.
- The order shows that it comes from the chat, and links to the conversation.

**Decided**
- In the browser tests the model is the fake with written answers. The 50 conversations run against the real model, before each release that changes the model, the instructions or the tools.

**Done when**
1. The path works on a website that is not ours, in English and Spanish, and the 50 test conversations pass against the real server.
2. `e2e/chat-person.spec.ts` covers: asked for a person, taken over while an answer is written, returned to AI, taken over from a colleague, resolved, written again after that, spam.
3. The visitor and the office choose the same time at the same moment. One gets it, and the other sees other times.
4. The daily cost limit is reached in a test. The next conversation goes to a person, and no request reaches the model.

## PILOT-I2 From quote to card payment

As an owner, I send a quote and get paid by card.

**Status:** Closed on 2026-12-23 at the end of development, partly built. Built: the e2e from a quote to a card payment against the fakes (#693, #459). Not built: the run in Stripe test mode and one payment with real money, which need the Stripe account of the owner · **Needs:** F4, F5, B4, B5

**Build:** real operations of these stories; `e2e/quote-to-payment.spec.ts`

**Behaviour**
- Quote, acceptance, order, visit, invoice, card payment, receipt: one path, with every status visible on both sides.
- The customer pays, and the page waits for Stripe's confirmation instead of trusting the browser.
- A failed, repeated and disputed payment each end in the right state on the screen.
- Customer, order, invoice and list of payments show the same numbers at each step.

**Done when**
1. The path runs automatically in Stripe's test mode, and once with real money.
2. `e2e/quote-to-payment.spec.ts` also covers: a quote with approval, a revision opened through the old link, a deposit, cash and card on one invoice, a refund with and without a credit note, a lost dispute.
3. The messages of Stripe are held back for 10 minutes. The customer sees that the payment is being confirmed, cannot pay twice, and gets the receipt later.

## PILOT-I3 Customer side

As a customer, I use portal, email and SMS, and everything fits together.

**Status:** Closed on 2026-12-23 at the end of development, partly built (#460). Built: a customer imported by the office signs in to the portal with the link of the email from Mailpit and becomes that customer (`e2e/portal.spec.ts`, on the production build); a change of the customer in the portal is seen by the office, and a change of the office by the customer (`src/modules/portal/portal.test.ts`, until the portal pages of F6 store their operations). Open: the first booking, late cancelling under each rule and an address outside the area (B6), the SMS answer and `e2e/messages.spec.ts` (B8), and Done when 3 by hand · **Needs:** F6, F7, F8, B6, B7, B8, B9

**Build:** real operations of these stories; `e2e/portal.spec.ts`, `e2e/messages.spec.ts`

**Behaviour**
- A link in a message opens exactly the visit, quote or invoice it is about.
- Moving a visit in the portal and by staff has the same result and the same messages.
- An SMS answer appears in the inbox next to the chat.
- A visit that the customer moves appears in the open calendar, and on the phone of the specialist.
- The free times in the chat, the portal and the office are the same for the same service, place and limits.

**Decided**
- Email is read from Mailpit and SMS from the fake. Real delivery is tested by hand on staging.

**Done when**
1. The same change made in the portal, by staff and after an SMS answer leads to the same record and the same messages.
2. `e2e/portal.spec.ts` covers: first booking of a new customer, sign-in of an imported customer, late cancelling under each of the three rules, an address outside the area.
3. A real SMS and a real email reach phones of two carriers, Gmail and Outlook, and the answers come back into the inbox. Done by hand.

## PILOT-I4 Safe changes

As a developer, I change the system while companies work on it.

**Status:** Closed on 2026-12-23 at the end of development, partly built. Built: `npm run release -- staging|production` with the rule that production refuses a version that did not pass on staging, off until staging exists (`RELEASE_REQUIRE_STAGING`); the check that new migrations work with the old code; the test that the log holds no message text, names, phones, emails or tokens; `docs/operations.md` on the alarms of the pilot, changing the model, a stopped Stripe account, a stuck job and changing each key (#461). Open: staging, the hostnames, the embeddings container, dashboards and alarms in `infra/`, and secrets in Secrets Manager wait for the owner · **Needs:** MVP-I5; done before the first company starts

**Read first:** [hosting](../../tech-stack.md#hosting), [MVP-I5](../mvp/integration.md#mvp-i5-going-online)

**Build**
- `infra/`: staging, the hostnames `widget.`, `hooks.` and `*.<platform>` with their certificate and mail records, the container for embeddings, dashboards and alarms.
- `npm run release -- staging` and `npm run release -- production`.
- `docs/operations.md`: the alarms of the pilot, changing the model, a stopped Stripe account, a stuck job, changing each of our keys and passwords.

**Behaviour**
- A staging copy with invented data gets every version first.
- Database changes work with the old and the new version of the code.
- We see errors, slow pages, AI cost per company and stuck jobs.
- An alarm is sent in these cases:

| Case | Limit |
|---|---|
| Answers with an error of ours | More than 1% in 5 minutes |
| Slow answers | 95% take longer than 1 second, for 10 minutes |
| A conversation without an answer of AI or a handover | 2 minutes |
| A message of Stripe or Twilio not handled | 10 minutes |
| The nightly build of the demo, or the deletion of its old copies, failed | Any |
| Cost of AI | 80% of the daily limit of one company |
| Difference in the nightly comparison with Stripe | Any |

**Decided**
- Staging is a smaller copy made from the same code. It never holds real data.
- The gate for a release: the tests of all phases pass on staging.
- `npm run release -- production` refuses a version that has not passed on staging.
- Staging uses the test modes of Stripe and Twilio, and sends email only to addresses on a list.
- Logs, numbers and alarms are in Amazon CloudWatch, in the same AWS account. The second adapter of `ErrorReporter` is `cloudwatch`. No new provider is added.
- The streams stay open behind the load balancer. Its limit for idle connections is above the 15 seconds of the sign of life.
- Our keys and passwords are in AWS Secrets Manager: `LINK_SIGNING_KEYS`, `WIDGET_TOKEN_KEYS`, the keys of providers and the database passwords. ECS gives them to the containers. They never pass through CDK context, parameters of the stack, the image or Git.
- Each signing key has an id, and each token names the id of its key. A key change adds the new key, signs with it, and removes the old key after the longest life of its tokens: 30 days for visitor tokens, 1 year for links.

**Not here:** Second zone, firewall, gradual release (v1.0 and later).

**Done when**
1. A faulty version is stopped on staging, and a version online is taken back in less than 10 minutes.
2. A migration that breaks the old version of the code makes the tests fail. The tests of the old version run against the new database.
3. Each alarm was caused once on purpose, and it came.
4. A test searches the logs of a complete run on staging and finds no message text, name, phone, email or token.
5. Each signing key, a key of a provider and the database password are changed on staging, as `docs/operations.md` says. No visitor session ends, and no link stops working.

## PILOT-I5 First companies

As a pilot company, I move my work over and get help quickly.

**Status:** Closed on 2026-12-23 at the end of development, partly built. Built (#463): [docs/pilot.md](../../pilot.md) with the steps for a new company, the questions for the weekly call, the draft of the agreement for the owner and the website claims that are not true; `npm run pilot:report`, whose problems with the time to an answer are handovers that waited more than 60 minutes for a person; `npm run pilot:sample`, which runs only with the date of the written agreement. Open: three real companies, the agreement written by a lawyer, the accounts, the four weeks (Done when 1, 3, 4), and the fixes of the website by the owner · **Needs:** I1, I2, I3, I4

**Build**
- `docs/pilot.md`: the steps for a new company, the questions for the weekly call, the agreement about reading conversations.
- `npm run pilot:report -- <slug>`: the numbers of one company for a period.
- `npm run pilot:sample -- <slug>`: 50 random answers of AI for the check by hand.
- The public website, without claims that are not true.

**Behaviour**
- Customers are imported, the team is invited, Stripe and the phone number are connected, with us on a call.
- Every problem is answered within one working day.
- The website shows only what works. Invented quotes from customers are gone.
- AI starts switched off. The owner tries it in the test chat, and then switches it on.
- The check of answers is done every week by the owner of the company and one of us. Each wrong answer becomes a test conversation, without names and contacts.

**Decided**
- Companies are added one by one, a week apart.
- The second company starts only if the first had no double booking, wrong balance or leak in its first week.
- "Solved alone" is a conversation with at least one answer of AI and without a handover. Spam does not count.
- An answer is correct if its facts are right and it did what the customer asked, or called a person in time.
- We read conversations of a company only if its owner has agreed in writing.

**Done when**
1. Three companies run all orders on it for four weeks. Goal for AI: 40% of conversations solved alone, 95% of a checked sample correct.
2. The report shows for each company: orders, visits, conversations, share solved alone, bookings by AI, cost of AI per conversation, messages not reached, and problems with their time to an answer.
3. The measured cost of AI leads to a decision about the daily limit and the [plans of v1.0](../../OPEN_QUESTIONS.md#prices-of-the-plans).
4. The companies have agreed in writing which conversations can become test conversations. At least 250 are ready for [V1-B8](../v1.0/backend.md#v1-b8-ai-second-step).

## PILOT-I6 Demo online

As a visitor of our website, I take the tour of the demo on the real service.

**Status:** Closed on 2026-12-23 at the end of development, partly built. Slice I6.1 (#588) adds `e2e/demo.spec.ts` on a local production build: both starts from sign-in, a refused change on the dashboard, an order, the calendar, an invoice and `/work`, a start with a real session, the end of a session, the nightly switch with an open page, and every stored mutation through HTTP. Both tours now run through every step on the build. Every other page of the office tour (conversation, leads, quote, payments, customer) has a refused change, so done when 1 is covered; on the quote, the server refuses the withdrawal, but its button is not switched off yet (#691). Open: the run against staging (I4), Done when 2, 3 and 4. · **Needs:** B11, F10, F11, I4

**Read first:** [PILOT-B11](backend.md#pilot-b11-public-demo), [PILOT-F10](frontend.md#pilot-f10-demo), [PILOT-F11](frontend.md#pilot-f11-guided-tour), [PILOT-I4](#pilot-i4-safe-changes)

**Build:** real operations of these stories; `e2e/demo.spec.ts`; the build of the demo in each release on staging and production; the nightly task of `npm run demo:purge`, with the database login of the purge job; `docs/operations.md`: building the demo by hand, and switching it off

**Behaviour**
- From the marketing page to the end of both tours on the real server, in one path.
- The nightly copy replaces the old one while visitors use the demo. An open page notices only that its data is loaded again.
- If the nightly build fails, the alarm of PILOT-I4 is sent, and the old copy stays online.
- Visitors of the demo do not slow down real companies.

**Decided**
- The demo goes online when this story is done. It does not wait for the first companies of PILOT-I5.
- `DEMO_ENABLED` switches the demo off without a release, for example during an attack.

**Done when**
1. `e2e/demo.spec.ts` covers: the start as owner and as specialist, both tours, a refused change on each page of the tours, a start with a real session in the browser, the end of a session, and the nightly switch with an open page.
2. The test of all mutations of PILOT-B11 runs again against staging, through HTTP.
3. With 100 visitors who use the demo at the same time, the answers for a real company on staging stay inside the limits of PILOT-I4.
4. The demo is online for 7 days, with a new copy every night and no failed build.
