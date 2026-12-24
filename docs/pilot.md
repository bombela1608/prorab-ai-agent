# Pilot

How we bring a pilot company onto the service, and how we measure its first weeks. The story is [PILOT-I5](milestones/pilot/integration.md#pilot-i5-first-companies). The owner started the pilot on 2026-12-20.

## Adding a company

We add companies one at a time, a week apart. The second company starts only if the first had no double booking, wrong balance or leak in its first week.

Do the steps with the owner of the company, on a call.

1. Send the owner the address of sign-up. The owner creates the company in "Get started".
2. Check the name, country and currency together. Support changes them later only through [Changing a company](operations.md#changing-a-company).
3. Add the locations with their opening hours in **Settings > Locations**.
4. Add the services with their prices in **Services**.
5. Import the customers from a CSV file in **Customers > Import**. Check the rows that the import refused.
6. Invite the team in **Team > Members**. Each person gets the role of their work.
7. Add the chat to the website of the company from **Settings > Website chat**.
8. Upload the documents for customers in **Settings > Knowledge**.
9. Leave AI switched off. The owner tries it in the test chat first, and then switches it on. The test chat and the switch come with F3 (#406, #410); until they are on `main`, AI stays off.
10. Ask for the written agreement about reading conversations (see [the draft](#agreement-about-reading-conversations-draft)). Without it, we read no conversation of the company.
11. Agree on the day and time of the weekly call.

Card payments (Stripe) and the phone number (SMS) wait for the accounts of the owner, listed in [readiness](milestones/pilot/readiness.md#outside-items). Until then, the company records payments by hand and talks to customers by email and chat.

## Problems of a company

We answer every problem of a pilot company within one working day.

1. Write each problem down with the time it came and the time of our first answer.
2. Do not copy names, phones or emails of customers into the note. Use the number of the order or the id of the conversation.
3. Go through the open problems at the weekly call.

## Weekly call

Ask the owner of the company these questions. Write the answers down after the call.

1. Which work did you do outside the service this week, and why?
2. Did a customer get a wrong time, a wrong price or a wrong balance?
3. Did two visits land on one person at the same time?
4. Which answers of AI were wrong, or came too late? Which conversation was it?
5. Did a customer wait too long for a person after AI handed over?
6. Did a message or email not reach a customer?
7. Which step took you the most time?
8. What is missing before you would pay for the service?

Then go through the [report](#report-of-a-company) and the [check of AI answers](#check-of-ai-answers) of the week.

## Report of a company

`npm run pilot:report` prints the numbers of one company for a period. It only reads.

```bash
npm run pilot:report -- <slug> --from 2026-12-14 --to 2026-12-20
```

`--from` and `--to` are calendar days in UTC, both counted. Without them, the report covers the last 7 days up to now. In production the owner runs it with the release task, as `company:change` in [Changing a company](operations.md#changing-a-company).

| Line | What it counts |
|---|---|
| Orders | Orders created in the period, by status |
| Visits | Visits that start in the period, by status. A held time is not a visit yet |
| Conversations | Customer conversations started in the period, without spam |
| Solved alone by AI | Of them, those with an answer of AI and no handover: no handoff, no status that a person holds, no answer of a member. As `aiResults` counts it (#411) |
| Bookings by AI | Visits created in the period in a chat, without the times that are still held |
| Cost of AI | The cost of the runs of AI in conversations, per conversation with a run. The test chat is shown apart |
| Messages not reached | Answers to customers whose sending failed or was dropped, and notifications that failed, by recipient |
| Handovers to a person | Handoffs in the period, and the minutes to the first answer of a member to the customer. A note does not count as an answer |
| Waited more than 60 min | The handovers that waited longer than `SLOW_ANSWER_MINUTES`, the slowest 10 listed. One without an answer counts up to the end of the period |

Cost: one transaction of the company with 11 reads over its rows of the period. No other service is called.

## Check of AI answers

The owner of the company and one of us check AI answers every week. An answer is correct if its facts are right and it did what the customer asked, or called a person in time.

> **Run `pilot:sample` only after the company agreed in writing.** It prints conversations of real customers with their names and words. Without the written agreement, reading them breaks our promise to the company.

`npm run pilot:sample` prints 50 random answers of AI to customers in the period, each with the message of the customer before it. It leaves out spam, notes and the test chat.

```bash
npm run pilot:sample -- <slug> --agreed 2026-12-18 --from 2026-12-14 --to 2026-12-20
```

`--agreed` is the date of the written agreement. Without it, the script stops before it reads anything.

1. Run the sample on the call, with the owner of the company.
2. Mark each answer as correct or wrong, with the reason.
3. Write down the share of correct answers. The goal is 95%.
4. Turn each wrong answer into a test conversation for `tests/conversations`. Remove names, phones, emails and addresses first.
5. Delete the printed sample after the call. Do not save it in a ticket, a chat or the repository.

Cost: one transaction of the company with one read. It sorts the AI answers of the period at random.

## Agreement about reading conversations (draft)

> **Draft for the owner. This is not a legal text.** A lawyer writes the agreement that the company signs.

The points the agreement covers:

1. ProRab may read conversations of the company with its customers during the pilot, to check the answers of AI.
2. The owner of the company and one person of ProRab read them together, once a week.
3. ProRab reads a random sample of at most 50 answers each week. It reads more only to answer a problem that the company reports.
4. Wrong answers become test conversations. ProRab removes names, phones, emails and addresses before it keeps them.
5. ProRab keeps no other copy of a conversation outside the service.
6. The company chooses which conversations may become test conversations, and may refuse any.
7. The company may end the agreement at any time, by email. ProRab then reads no more conversations.
8. The agreement ends with the pilot, unless both sign a new one.

## Website claims that are not true

A list for the owner. The website is not changed here. Checked on 2026-12-22 against `bombela1608/prorab-site` at `458624d` and `main` of this repository.

| Page | Claim | What is true on `main` |
|---|---|---|
| `ai-agents.html` | "Answer new requests" is marked Built: "Replies immediately ... any hour of the day" | AI does not answer customers yet. The run of an answer is in a pull request (#614), and the models wait for the keys of the owner |
| `ai-agents.html`, `product.html` | "Create and qualify leads" and "AI Agents" are marked Built: AI "extracts name, address, service and urgency" | A conversation becomes a lead when the visitor leaves a phone or email. Nothing extracts the service or urgency |
| `ai-agents.html`, `security.html`, `why-prorab.html` | "Escalate to a person" and "Human in the loop" are marked Built: AI hands off when its confidence is low | A member can take over a conversation. A handover by AI on low confidence comes with B3.4 and B3.5 (#440, #441) |
| `faq.html`, `help-center.html`, `index.html` | "The current assistant is rule-based", and it "sorts requests" and "identifies the service" | There is no rule-based assistant in the product |
| `roadmap.html` | Built: "AI agent: intent classification, entity extraction, confidence-based escalation, automatic lead creation" | Only the lead from a conversation with a contact is built |
| `ai-agents.html`, `compare.html` | The sample chat ends with "Job booked for tomorrow · Owner notified" | Booking by AI comes with B3.6 (#442). The sample is marked as a demo, but not as planned |
| `index.html`, `pricing.html`, `faq.html`, `help-center.html` | "Early access includes a 14-day Professional trial without a credit card" | The product has no trial and no plans. Sign-up is open and free with no end date. The terms of the product (`src/app/terms/page.tsx`) say the same, so they need the same fix |
| `faq.html`, `pricing.html` | Plans Basic (1 to 5 users), Professional (up to 15) and Enterprise; "up to 50 active job requests a month"; "You can move up or down" | The product has no plans and no limits of users or requests. `index.html` calls the plans "proposed"; the other pages do not |
| `pricing.html` | "SMS and voice minutes beyond a generous included amount" | The product sends no SMS and has no voice. SMS waits for Twilio (B8) |

Pages that say less than what is built: the chat widget is built (F1), but `roadmap.html` lists it as in development. Uploading documents for AI is built (B2), but `ai-agents.html` marks it as in development.
