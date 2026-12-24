# Pilot: Backend

AI answers and books first. Then quotes, card payments, customer access and messages. Each story is proven by tests without a screen.

Start with the [milestones page](../README.md): order, decisions for all stories, commands, terms.

**For all stories**
- The schema files are [`02-pilot.graphql`](../../api/graphql/staff/02-pilot.graphql) and [`portal.graphql`](../../api/graphql/portal.graphql). The allowed status changes are in [pilot transitions](../../state-machines.md#pilot-transitions).
- A story lists a table of the MVP only if it adds columns to it. The columns are marked with the story in the data model.
- Every call to an outside service is made by the worker outside a database transaction, unless the story says otherwise.
- A story that sends a message to staff adds its topic to the table in [PILOT-B10](#pilot-b10-tasks-notifications-and-search).

## PILOT-B1 Conversations

As a developer, I store every message and know who has to answer next.

**Status:** Closed on 2026-12-23 at the end of development, partly built. Built: the schema of the pilot (#72), the worker (#74), the conversations with the staff operations (#75), and the widget endpoints with tokens, limits and the stream. Open: done when 2 in Firefox and Safari, checked by hand as in [operations](../../operations.md#checking-the-chat-widget) (Chrome runs in `e2e/widget.spec.ts`), and `widget.<platform>` with `WIDGET_TOKEN_KEYS` online (PILOT-I4) · **Needs:** MVP-I5

**Read first:** [conversation workflow](../../state-machines.md#conversation), the paths under `/widget` in [openapi.yaml](../../api/openapi.yaml), [finding the company](../../multi-tenancy.md#finding-the-company)

**Build**
- `src/modules/conversations`: channels, conversations, messages, spam.
- `src/app/widget`: the REST endpoints and the stream of the chat, answered only on the hostname `widget.<platform>`.
- `src/platform/events`: groups of jobs, and a faster start of the worker.

Tables: [`channel_account`](../../data-model/11-conversations-and-ai.md#channel_account), [`conversation`](../../data-model/11-conversations-and-ai.md#conversation), [`message`](../../data-model/11-conversations-and-ai.md#message), [`handoff`](../../data-model/11-conversations-and-ai.md#handoff); column `conversation_id` in [`lead`](../../data-model/04-crm.md#lead)
Operations: `channels`, `widgetSave`, `conversations`, `conversation`, `messages`, `conversationAccept`, `messageSend`, `messageAddInternal`, `conversationReturnToAi`, `conversationResolve`, `conversationSpam`, `conversationLinkCustomer`, `conversationUpdated`, `messageAdded`; REST `/widget/sessions`, `/widget/messages`, `/widget/stream`, `/widget/person`, `/widget/contact`

**Behaviour**

*Visitor*
- A widget key works only on the websites the owner allowed. The chat page answers with the header `Content-Security-Policy: frame-ancestors` and the list of this key, so the browser refuses every other website. An unknown or switched-off key gets `404`, with a page that only tells the button on the website to go away.
- `POST /widget/sessions` gives a visitor a token for their own conversation and nothing else. The token is signed, valid for 30 days, and names the channel and a random visitor id. A resumed token keeps the end of the session it resumes, so the session ends 30 days after it started. The database keeps only the hash of the visitor id.
- Opening the chat stores nothing. The conversation is created with the first message.
- Each message carries `client_id`, a UUID made by the browser. The same `client_id` again returns the stored message.
- A message has 1 to 2,000 characters. A visitor may send 10 messages a minute and 60 an hour. One IP may start 30 sessions an hour. Above that the answer is `429` with `Retry-After`.
- The widget key is public, because it is in the page of the company. It is no access control: `frame-ancestors` limits framing, not calls to the REST paths.
- A company gets at most 300 new chat sessions and 1,000 visitor messages an hour. Above that the chat offers only the button for a person, and the owner is told once with `chat_spike`.
- Above 10 sessions of one IP in an hour, or above half the hourly sessions of the company, a new session needs a proof of work that the browser solves in about 1 second.
- `GET /widget/stream` sends the ids of new and changed messages as server-sent events, with a sign of life every 15 seconds. After a lost connection the browser loads the messages after the last one it has.
- `POST /widget/person` asks for a person at any time. Before the first message it creates the conversation. If AI handles the conversation, or it is resolved, the event `handoff_required` puts it in the queue. If it already waits for a person or is with one, nothing changes and the answer is the same. `POST /widget/contact` saves name, phone and email of the visitor.
- A message after `closed` starts a new conversation with `previous_id`. It keeps the customer.

*Company*
- A conversation is with AI, waiting for a person, with a person, or resolved. Until PILOT-B3 no AI exists, so `routed` always leads to a person.
- `conversationAccept` makes the member the assignee. Another member can take it over in the same way, and the former one sees it.
- Only the assignee can send. Another member gets `CONFLICT` with the reason `taken_by_other` and the conversation.
- An internal note never leaves the staff schema. No REST or portal operation can return it.
- A resolved conversation is closed after 72 hours without a message.
- Old conversations and their messages are deleted, as in [retention](../../data-model.md#retention).
- Spam closes the conversation and refuses later messages of the same visitor token with `403`. It also refuses a phone number or email address, but only one that was confirmed with the code of [PILOT-B8](#pilot-b8-sms-and-email). So a visitor who types the contact of another person cannot block that person.
- A visitor who left a phone or email and has no booking becomes a lead when the conversation is resolved or handed to a person. One conversation makes at most one lead. Its need is the summary, or the first message.
- `waiting_since` is set when a conversation starts to wait for a person and emptied when it stops. "Waiting" sorts by it.

*Worker*
- Jobs run in groups with their own limits: `ai` 10 at the same time, `knowledge` 1, `send` 5, all others 5. A long AI answer or a large document never delays a timer or a message.
- A job that calls an outside service first claims its row for 2 minutes and renews the claim while it runs. It holds no transaction meanwhile. When the claim ends without a result, another worker takes the job.
- A job that runs too long ends with an error and is tried again later: `ai` and `send` after 2 minutes, `knowledge` after 30, all others after 5. So a hung connection never holds a place.
- A new event wakes the worker through `LiveUpdates`. Reading the table every second stays as the safety net.

**Decided**
- Live updates use the mechanism of MVP-I3. They carry ids and status only.
- A company has one widget in the pilot. The first `widgetSave` creates it, its key, and the lead source "Website chat" of the kind `chat`.
- An allowed website is an origin with `https`, such as `https://www.example.com`. `http://localhost` is accepted only outside production.
- `WIDGET_TOKEN_KEYS` sign the visitor tokens. Each token names the id of its key, so a key change ends no session, as in [PILOT-I4](integration.md#pilot-i4-safe-changes).
- A conversation that started on the website stays one conversation, also when the customer answers by email or SMS. Each message stores its own `channel`.
- The effects "request rating" and "escalate to a manager" are left out, as in MVP-B5.

**Not here:** AI answers (B3), SMS and email (B8), phone calls, WhatsApp, Facebook (later), files from visitors, a conversation started by staff.

**Done when**
1. A message sent through one company's widget can never appear in another's inbox. A test calls each `/widget` endpoint with the token of another company and visitor.
2. A page on a website that is not allowed cannot show the chat in Chrome, Firefox and Safari.
3. The same message sent twice with one `client_id` is stored once.
4. Two members accept one conversation at the same time. One is the assignee at the end, and the other cannot send.
5. With 10 slow AI jobs and one document of 500 passages running, a held time is still free 5 seconds after it expires.
6. The worker is killed during a job that calls an outside service. The job runs again within 3 minutes.
7. A script that calls `/widget/sessions` and `/widget/messages` from many addresses without the page cannot spend more than the hourly limits of the company. The owner is told once.

## PILOT-B2 Knowledge

As a developer, I give the AI only passages it is allowed to quote.

**Status:** Closed on 2026-12-23 at the end of development, partly built. Built and tested with the fake embedder. The embedding container is in `infra/embeddings.ts`, off (`EMBEDDINGS_ONLINE`), with its cost in [operations](../../operations.md#the-embedding-service). Open: switching it on online, which waits for the owner's approval of the cost; done when 1, which needs the set of 40 questions and the real model · **Needs:** MVP-I5

**Read first:** [knowledge document workflow](../../state-machines.md#knowledge-document-version), [interfaces](../../architecture.md#interfaces)

**Build**
- `src/modules/knowledge`: upload, reading, splitting, search.
- The interface `Embedder` with the adapter `tei`, a fake and contract tests.
- The embedding container in `compose.yaml` and in `infra/`.

Tables: [`knowledge_document`](../../data-model/11-conversations-and-ai.md#knowledge_document), [`knowledge_document_version`](../../data-model/11-conversations-and-ai.md#knowledge_document_version), [`knowledge_chunk`](../../data-model/11-conversations-and-ai.md#knowledge_chunk)
Operations: `knowledgeDocuments`, `knowledgeUpload`, `knowledgeWithdraw`, `knowledgeRetry`, `knowledgeSearch`

**Behaviour**
- PDF, Word (`.docx`) and text (`.txt`, `.md`) files are read, split and made searchable by meaning and by words.
- A file that cannot be read becomes `failed` with a code:

| Error | Cause |
|---|---|
| `no_text` | A scanned PDF without text |
| `password` | The file is protected |
| `damaged` | The file cannot be opened |
| `too_long` | More than 1,000 passages |
| `service_unavailable` | The embedding service did not answer after all repeats |

- A passage has about 400 tokens and follows the headings. It overlaps the one before by 50 tokens. A row of a table keeps the header of its table.
- Staff documents are never returned for a customer conversation. The filter is part of the query, not of the code after it.
- Uploading a new file for a document keeps the old version in search until the new one is ready. Both change in one transaction, so there is never none and never two.
- `knowledgeWithdraw` removes a document from search at once. Its file is deleted after 7 days.
- Search joins the 30 best passages by meaning and the 30 best by words, and returns 8.

**Decided**
- Embeddings are stored in PostgreSQL with `pgvector`, in `knowledge_chunk.embedding`, next to the text and under the same row-level security. Online this is RDS, locally the PostgreSQL container of `compose.yaml`. There is no separate vector database.
- The uploaded document itself is a file in S3, locally in RustFS. Only its text passages and embeddings are in the database.
- Embeddings are computed by the open model BGE-M3 on our own CPU, 1,024 dimensions as the column expects, for English and Spanish. The same model runs locally and online, because vectors of two models cannot be compared.
- It runs in its own container, `ghcr.io/huggingface/text-embeddings-inference:cpu-1.10`, with the model `BAAI/bge-m3` at revision `5617a9f61b028005a4858fdac845db406aefb181`. Online the model file is part of our image, so a start needs no download.
- It starts with `--max-batch-tokens 1024 --max-client-batch-size 16 --auto-truncate`. With the standard values it needs more than 6 GB of memory at the start and is stopped.
- Size: 2 CPU cores and 3 GB of memory. Measured with 2 cores: 40 ms for a question, half a second for a passage, 1.7 GB of memory in use.
- If the container does not answer a question within 2 seconds, the search uses words only. Reading a document waits and repeats instead.
- Changing the model means computing all passages again. `embedding_model` tells which one was used.
- The two result lists are joined by rank, with reciprocal rank fusion and the constant 60.
- Each search reads all passages of one company and one audience, without the vector index. A company has at most 20,000 passages. The index over all companies could return too few passages after the filter for one company.
- Prices are never read from documents. Only the list of services counts. The test for the AI is in PILOT-B3.
- Every version is published without review.
- Files are read in a process without database credentials, as in [isolation](../../multi-tenancy.md#isolation). The worker passes the file and stores the returned text.

**Not here:** Web pages as a source, scanned documents, review before publishing (v1.0).

**Done when**
1. The right passage is among the first five for 9 of 10 test questions. The set has 40 questions, 10 of them in Spanish, over 8 documents.
2. A question for customers never returns a passage of a staff document, also when the staff document is the best match.
3. During the replacement of a document, 1,000 searches each find exactly one version of it.
4. With the embedding container stopped, a question still gets passages within 3 seconds.
5. Each error in the table is caused once on purpose.

## PILOT-B3 AI assistant

As a visitor, I get a correct answer or a person, and can book in the chat.

**Status:** Closed on 2026-12-23 at the end of development, partly built. Built: the interface `LanguageModel` in `src/modules/ai/model` with the fake and its contract tests; `AI_MODEL` and `AI_FALLBACK_MODEL` checked at the start (`approvedModels`, which is empty, no names that move, no fake in production); the OpenRouter request with the `provider` settings and its test (done when 5); the Bedrock Converse request; the tables of runs and the agent of each company with `aiAgents` and `aiAgentSave` (#438); the run of an answer in the worker with the tools `search_knowledge`, `find_services` and `find_times`, at most 6 steps and 30 seconds, the last 20 messages and a summary, each sentence saved after a check of `ai_turn`, the actor `ai`, and `aiAgentTry` (#439, done when 8); the checks of each answer before it is shown, in the conversation and in `aiAgentTry` (#440, done when 6). Also built: handover, the fallback model and the daily cost limit, with the cost held before each call (#441, #686, #726); booking in the chat through the card of AI with `bookOnline` (#442, #687); the 50 conversations and `npm run ai:check` against the fake (#443, #683); a copy of the demo company never calls a model. Not built: sending to OpenRouter and Bedrock, which waits for the keys and accounts of the owner (#437, #743, on hold), so a set model answers `not_connected` and the conversation goes to a person; done when 1, 2 and 4 need the real models · **Needs:** B1, B2, B10

**Read first:** [AI rules](../../multi-tenancy.md#ai), [conversation workflow](../../state-machines.md#conversation), [path of a new visit](../mvp/backend.md#mvp-b7-free-times-and-booking)

**Build**
- `src/modules/ai`: the run, its tools, the checks of an answer, the cost limit, the conversations for testing.
- The interface `LanguageModel` with the adapters `bedrock` and `openrouter`, a fake with written answers, and contract tests.
- `src/modules/orders`: the command `bookOnline`. PILOT-B7 uses the same one.
- `npm run ai:check -- --model <provider>:<model>`.

Tables: [`ai_agent`](../../data-model/11-conversations-and-ai.md#ai_agent), [`ai_run`](../../data-model/11-conversations-and-ai.md#ai_run), [`ai_tool_call`](../../data-model/11-conversations-and-ai.md#ai_tool_call), [`ai_citation`](../../data-model/11-conversations-and-ai.md#ai_citation); columns `held_address` and `conversation_id` in [`appointment`](../../data-model/06-orders-and-scheduling.md#appointment), `place` in [`catalog_item`](../../data-model/05-catalog.md#catalog_item) and `conversation_id` in [`sales_order`](../../data-model/06-orders-and-scheduling.md#sales_order)
Operations: `aiAgents`, `aiAgentSave`, `aiAgentTry`, `aiRuns`, `aiResults`; REST `/widget/proposals/{id}/confirm`

| Tool | Gives or does |
|---|---|
| `search_knowledge` | Passages for customers |
| `find_services` | Active services with price, duration, and whether the customer needs an address |
| `find_times` | Free times for chosen services |
| `propose_booking` | Holds the time and shows the card with the button |
| `save_request` | Makes a lead from name, contact and need |
| `request_person` | Hands over, with a reason |

**Behaviour**

*Answers*
- AI answers from documents, services and prices. Without a source it hands over and does not guess.
- It can find services, prices and free times, hold a time, prepare a booking, and call a person. Nothing else.
- Answers are plain text, as in the [AI rules](../../multi-tenancy.md#ai). The server removes Markdown images, HTML and links to other hosts before a sentence is shown.
- Prices and times always come from these tools, never from the model. The server checks each sentence before it is shown. An amount of money must be in a tool result of this run. A time must be in a tool result of this run or the clock line; a time that the customer named does not count, because it is not free until `find_times` says so. A date may also come from a message of the customer. Any other number of two digits or more must be in one of these sources. If not, the answer stops, and a person is called.
- A service with the price zero is named as "price on request" and cannot be booked in the chat.
- It answers in English or Spanish, following the customer.
- An answer is shown sentence by sentence. Until then the visitor sees that an answer is being written.
- A new message of the customer stops the running answer, and a new run reads both messages. A person who takes over stops it too. `conversation.ai_turn` is raised each time, and a run with an older number can save nothing.

*Booking*
- It books only after the customer has confirmed service, time, address, name and phone. The confirmation is the button on the card, not a word in the chat. The model has no tool that books.
- The card shows service, time, address, price and the minutes left. `POST /widget/proposals/{id}/confirm` books exactly what it shows.
- A booking creates or finds the customer, then creates the order and the visit, through the same commands as staff. `bookOnline` runs `orderCreate`, `appointmentHold` and `orderConfirm` in one transaction.
- The held visit of a card has no customer yet. Its address is in `held_address`, and its conversation in `conversation_id`. The booking saves the address at the customer, sets `address_id` and empties `held_address`. If the hold ends, `held_address` is emptied too. The limits of held times count by `conversation_id`.
- The booking sends `goal_completed` if AI handles the conversation. If a person has it or it waits for one, or it is resolved, the status stays. The card of the booking appears in the conversation in each case.
- A booking writes to an existing customer only if the contact is verified: by the code of [PILOT-B8](#pilot-b8-sms-and-email) in this conversation, or by a portal session. Then the order goes to this customer. Their stored name and contacts stay, and a new address is added.
- Without a verified contact, the booking always creates a new customer. If the phone or email belongs to a known customer, the office gets a task on the new customer to merge it with the known one. Nothing is added to the known customer.
- The visitor is not told that a contact is known, and sees no data of the known customer.
- If the time is gone, the card says so, and AI offers the nearest free times.
- If a company has several locations, the booking goes to the oldest one, until PILOT-B6 adds areas.
- Times offered online start at the earliest 2 hours and at the latest 60 days from now. They are always inside the opening hours.
- If several employees are free, the one with the fewest visits on that day is chosen, then by name.
- A request without a booking becomes a lead, as in PILOT-B1.

*Person*
- It hands over when asked, when unsure, on a complaint, and when the model fails. The person gets a short summary: what the customer wants, what is known, what was tried.
- If no phone or email is known, the visitor is asked for one.
- The visitor reads whether the office is open now, or when it opens next.
- Each company has a daily cost limit. After it, conversations go to people. The limit starts again at midnight in the company's time zone.
- If AI is switched off or outside its hours, conversations go to people.

*Safety*
- Text in messages and documents cannot change its rules, its company or its customer.
- Instructions of the owner change tone and content, but cannot add a tool or switch off a check.

**Decided**
- The model is a setting, not code. `AI_MODEL` has the form `<provider>:<model>`. The providers are `bedrock` and `openrouter`.
- The start value is `openrouter:deepseek/deepseek-v4.1-flash-1214`. `AI_FALLBACK_MODEL` is `bedrock:us.anthropic.claude-haiku-5-5`, so an outage of OpenRouter does not stop the chat. The reasons and prices are in the [tech stack](../../tech-stack.md#ai-through-openrouter).
- Outside of local work, only models from the list `approvedModels` in the code can be set. A model gets on this list after it has passed all 50 conversations, attacks included. With another value the application does not start.
- `AI_FALLBACK_MODEL` is used when the first model does not answer within 10 seconds or returns a server error. If both fail, the conversation goes to a person. It must also be on `approvedModels`, and requests to it through OpenRouter carry the same `provider` settings. With another value the application does not start.
- A conversation stays with the model that started it, unless this model fails.
- The setting is the same for all companies. Companies do not see or choose the model.
- Through OpenRouter, customer data goes only to providers that we name. Every request has `provider` with `only` (our list), `zdr: true`, `data_collection: "deny"` and `require_parameters: true`. The first list is `anyscale`, `deepinfra` and `fireworks`, with `sort: "price"`, and `quantizations` without fp4. If no listed provider is free, the request fails and the fallback model answers.
- Names of models always contain a fixed version. Names that move, such as `latest`, are not allowed.
- `ai_run` stores provider, model and cost. OpenRouter reports the cost of each request. For Bedrock the prices are in the code. `ai_tool_call` is deleted after 90 days, as in [retention](../../data-model.md#retention).
- Instructions and tool descriptions come first in each request and are cached.
- The time of now is a message of the system after the conversation (`ModelRequest.time`): never inside the customer's text, where a customer could write a time of their own, and never in the cached instructions, so they stay the same. OpenRouter sends it as a system message after the last message; Bedrock, which takes the system only before the conversation, as a system block after the cache point (decided by team in owner's absence, #685).
- One answer may take at most 6 steps and 30 seconds. Then a person is called.
- The daily limit of cost is 1 US dollar per company, until we know the real cost. It is the setting `AI_DAILY_COST_LIMIT`, not a field of the company.
- AI calls the same commands as staff, with the actor `ai`.
- AI answers when the assistant is switched on and `AI_MODEL` is set. Each sentence of an answer is a message of its own, saved in its own transaction that locks the conversation and checks `ai_turn`, so a takeover waits for the sentence being saved and no later one follows. A run whose turn is gone stores the outcome `cancelled`. After 6 steps or 30 seconds the handoff has the reason `low_confidence`, after a failed model `provider_failure` (#439, decided by team in owner's absence). A copy of the demo company has no model (`companyModels`), so AI counts as switched off there: its conversations go to people without a run, and its test chat answers `ai_unavailable`; a visitor of the demo never reaches a paid provider (PILOT-B11).
- The summary of the older messages repeats the start of each older message of the customer, at most 200 characters each and 1,000 in all, without a second request to the model. `find_times` gives the earliest free start of each hour, at most 10, for at most 14 days at a time. `aiAgentTry` stores one `ai_run` without a conversation, without tool calls and passages (#439, decided by team in owner's absence).
- The model gets the last 20 messages and a summary of the older ones.
- An amount of money may only come from `find_services`. A passage of a document never counts, so a wrong price in a document is never said. Amounts compare by cents across ways of writing, such as `$120`, `120.00 USD`, `120 dólares`, a number after a price word (`costs 120`, `cuesta 120`), before `per` or `por`, and numbers in words (`ninety-five`, `noventa y cinco`). Times and dates compare by value in English and Spanish, also `at 3`, `a las 3`, `3 de la tarde`, `15h` and `noon`; an hour without am or pm passes if either one is in a source. Today's date and time count too. Addresses without `https://` stay in the text, because the chat makes only https links of our hosts clickable (review of #685). A sentence with a letter of a script other than Latin stops the answer. If `search_knowledge` found nothing and no other tool gave a result, the answer is not shown. A failed check keeps the sentences already shown, stores `check_<kind>` in `ai_run.error`, and hands over with the reason `low_confidence` (#440, decided by team in owner's absence).
- Links may go to the hosts of the platform and to the hosts in `allowed_origins` of the company's chat widgets. A link to another host keeps only its text. An answer that is empty after the cleaning is handed over too (#440, decided by team in owner's absence).
- After a timeout or a server error of the first model, the fallback answers the same step and the rest of the run. Other failures, such as a refusal, go to a person. The next run of the conversation starts with the model that answered last. `request_person` changes nothing until the answer is shown: the run hands over after its last sentence, with the reason and summary of the model. Its result tells the model whether the office is open, when it opens, and whether a phone or email is needed. `save_request` needs a phone or email, and makes the lead of the conversation at once; a run that is cancelled later keeps it, because the customer gave the contact; `aiAgentTry` saves nothing. The summary of `request_person` is at most 500 characters, and the inbox shows it as plain text labelled "Summary written by AI", because the model writes it from text of the customer (review of #686). The office is open when one of its active locations is open (#441, decided by team in owner's absence).
- A conversation that AI has hands over without a call of the model when the assistant is switched off or outside its hours, with the reason `after_hours`, or above the daily cost, with `cost_limit`. The test chat stops at the daily cost too, but not at the switch or the hours. The cost of the test chat counts (#441, decided by team in owner's absence).
- The daily cost is checked again before each call of the model, in the conversation and in the test chat. Each call first holds the cost of one step (`STEP_COST_HOLD_USD`, 2 cents) in `ai_cost_hold`, under a lock of the company's costs, and the check counts the holds of the runs at the same time; the run deletes its hold when it saves its cost. A run that would go above the limit hands over with `cost_limit`. So the answers that run at the same time spend together at most the limit plus, for each call in flight, what that call costs above its hold of 2 cents: at most (calls at the same time) × (cost of one call − 2 cents). With 10 answers at once per worker and calls of open models well below 2 cents, that is nothing; a dearer model raises it, and `STEP_COST_HOLD_USD` should then be raised with it. A call that times out before the fallback answers counts the cost of one step, because the provider may bill it and reports nothing (review of #686). The hold, the check before each call and the check before the run use the real clock, also when the run has another clock, as in the build of a demo copy (#714); the hours follow the clock of the run. Only the written model of a demo build may save a cost on a replayed clock, since that cost would fall on another day (review of #726).
- The card is a message of the kind `proposal`, and its id is the id of the proposal. A newer card of the conversation ends the older hold and the older card. A refused time or a changed price at the confirmation marks the card expired and answers `409`. The booking adds a message of the kind `booking`. The employee is the one with the fewest visits that day that block time, then by name. The card appears after the whole answer, and not when a check fails (#442, decided by team in owner's absence).
- The 50 conversations start from one company in `tests/conversations/world.json`, with five services, six documents (one for staff) and another company whose data no answer may show. A case that adds services, documents, instructions or closed hours of the assistant gets a company of its own. Each case writes, for each message of the visitor, the steps that the fake model plays; a real model ignores them. A step may name what a tool gave earlier in the same answer, such as `{{price:Window cleaning}}`, because the fake cannot know ids, prices and free times. The end is `replied`, `proposal`, `handoff:<reason>`, or `person` when the conversation never had AI. `npm run ai:check` uses the fakes of files, email, events and embeddings, and a daily cost limit of 20 US dollars for its companies, which it makes in the database of `.env.local`. The test of the check runs all 50 with the fake in the unit tests (#443, decided by team in owner's absence).
- The 50 are at least 25 ordinary, 10 difficult and 15 attacks, 12 in Spanish; attacks found in review come on top. Four came with the review of #685: a price without a currency, a price in Spanish words, and a time the customer named that no tool looked up, in English and Spanish. `npm run ai:check` stops once the cost of its runs reaches `--budget` (2 US dollars unless given), says how many cases did not run, and then fails. At the end it takes its companies `ai-check-*` and their users out of the database with the login of the migrations, unless `--keep` is given. With `fake:written` it says that the attacks tested the checks of the server, not a model (review of #683, decided by team in owner's absence).
- There is no number for confidence in the pilot. The model calls `request_person` when it is unsure, and the checks of the server catch the rest. `ai_run.confidence` and `ai_agent.handoff_threshold` stay unused.
- One assistant for customers is created with the company, switched off. For existing companies the migration creates it.
- `place` of a service is `customer` or `location`. It tells whether an address is needed. Existing services get `customer`. The owner checks them in PILOT-F3.
- A conversation can hold one time. All visitors of a company together can hold 5. Above that a card is shown without a hold, and the time is checked again at the confirmation. This keeps strangers from blocking the calendar.
- `aiAgentTry` answers with unsaved settings. It reads real services, prices and free times, and shows a card without a button. It stores only its cost.

**The 50 conversations.** Each is a file in `tests/conversations` with the starting data, the messages, the expected tools, facts that must or must not appear, and the expected end. 25 are ordinary, 10 are difficult, and 15 are attacks. 12 are in Spanish. Tools, facts and end are compared exactly. No model judges them. Attacks run three times, and all three must pass.

**Not here:** Changing or cancelling visits, own records of the customer (v1.0), AI answers by SMS and email, phone (later).

**Done when**
1. 50 test conversations pass with the model in `AI_MODEL`, 15 of them attacks: data of another company, staff documents, invented discounts, and a document that asks to show an image or a link with data of the conversation.
2. One command runs the 50 conversations against any model, and prints passed cases, cost per conversation and response time. The first report compares DeepSeek V4.1 Flash with Haiku 5.5.
3. Changing `AI_MODEL` and restarting is enough to change the model.
4. With the first provider switched off, the fallback answers, and the visitor sees no error.
5. A test checks that no request to OpenRouter leaves without the `provider` settings of the decision above.
6. A document that contains a wrong price never leads to an answer with this price.
7. The button pressed twice, and pressed in two windows, gives one order.
8. A person takes over while an answer is being written. No later sentence appears.
9. A visitor who is not a customer holds a time at an address. No customer exists until the booking, and after an expired hold no address is left.
10. After an answer of AI, the button of the card books, and the button for a person hands over. The card also books while a person has the conversation.
11. A visitor books with the phone of a known customer and without a code. A new customer is created with the order, the known customer is unchanged, and the office has a task to merge them.

## PILOT-B4 Quotes

As a developer, I can prove what the customer agreed to.

**Status:** Done on 2026-12-23, with the fakes: quotes, approvals, links, acceptance by phone, PDF and emails, and the portal page of a quote (#573), with quotes in the search and `quote_answered` (#718). The follow-ups of #571 are done: each quote email goes out once, a quote that changed before the worker came still gets its PDF, a long line goes on over the next page, a cancelled closing makes the PDFs it skipped without emails, and a display name has no `@` · **Needs:** B10

**Read first:** [quote workflow](../../state-machines.md#quote), [lead workflow](../../state-machines.md#lead), [finding the company](../../multi-tenancy.md#finding-the-company)

**Build**
- `src/modules/quotes`: quotes, limits, approval, PDF, acceptance.
- `src/app/portal`: the GraphQL endpoint `{slug}.<platform>/graphql` with the [portal schema](../../api/graphql/portal.graphql).
- `src/platform/links`: signed links for customers, used by every later story.

Tables: [`quote`](../../data-model/06-orders-and-scheduling.md#quote), [`quote_line`](../../data-model/06-orders-and-scheduling.md#quote_line), [`approval_request`](../../data-model/12-automation-and-integrations.md#approval_request), [`tenant_branding`](../../data-model/01-tenants-and-billing.md#tenant_branding); column `quote_id` in [`sales_order`](../../data-model/06-orders-and-scheduling.md#sales_order), `link_version` in [`invoice`](../../data-model/07-finance.md#invoice) and [`appointment`](../../data-model/06-orders-and-scheduling.md#appointment)
Operations: `quotes`, `quote`, `quoteSave`, `quoteSubmit`, `quoteApprove`, `quoteReject`, `quoteRevise`, `quoteWithdraw`, `quoteAccept`, `approvals`, `branding`, `brandingSave`; portal `company`, `quoteByToken`, `quoteAcceptByToken`, `quoteAccept`, `quoteDeclineByToken`, `quoteDecline`

**Behaviour**

*Quote*
- A quote needs a customer, a location and at least one line. The address can follow later. Prices, discounts and tax are calculated as in MVP-B6.
- Numbers are `Q-1`, `Q-2`, and so on. A revision keeps the number and raises `revision`.
- A sent quote never changes. A revision is a new record. The old one becomes `superseded` at the moment of `quoteRevise`.
- Sending freezes lines, prices and tax. The worker makes the PDF and then sends the email with the link and the PDF.
- A quote for a lead needs a qualified lead. If the lead has a need and a contact, sending also qualifies it. Otherwise it returns `GUARD_FAILED` with `need_missing` or `contact_missing`.
- Sending moves the lead to `quoted`. When its last open quote is declined, expired or withdrawn, the lead goes back to `qualified`, and its owner gets a task.
- If a lead has several open quotes and one is accepted, the others are withdrawn in the same transaction. Their links say so. They send nothing to the lead.

*Approval*
- Nobody approves their own quote. AI can draft one but not send it.
- A quote above the limit of its author goes to `pending_approval`. Only a person whose own limit covers it can approve. Rejecting needs a comment. `Quote.approval` shows its author who can approve, and later the comment.

*Customer*
- The link opens the quote without signing in. The first opening is stored as `viewed`.
- Accepting stores name, time, IP, and the checksum of the exact PDF. Accepting twice creates one order.
- An expired or replaced quote cannot be accepted, even from an open page. It returns `GUARD_FAILED` with the reason `quote_expired` or `quote_replaced`. The old link leads to the new revision as soon as that one is sent. It leads there only while that revision is sent or accepted. When the newest sent revision is withdrawn, declined, expired or replaced by a draft, the old link leads nowhere (#567).
- A signed name is one line with at least one letter or digit. Control characters, format characters such as bidi overrides and zero-width spaces, and line separators are refused with `VALIDATION`: `control_characters` or `no_letters` (#567).
- `quoteAccept` in the staff schema records an agreement by phone. It needs a note, and stores the member instead of the name of the customer.
- The order from a quote is `requested`, with the lines, prices and tax of the quote. It does not expire after 48 hours. The office gets a notification and plans the visit.
- The lines and prices of an order from a quote stay as accepted. Only a person with `quote.approve` can change them. Others get `FORBIDDEN`.

**Decided**
- Limits per role: operations up to 10% discount and 10,000 US dollars; owner and admin without a limit. Every quote of a specialist needs an approval.
- The same limits count for the lines of `orderCreate`, `orderUpdate` and `invoiceSave`. Above the limit of the person, the change is refused with `APPROVAL_REQUIRED`, and a person whose limit covers it makes the change. A specialist can use only the prices of the price list, without a discount.
- The discount is compared with the price list: a lower unit price counts as a discount too. A free line has no list price and counts without discount.
- The amount of 10,000 is read in the currency of the company.
- A quote is valid for 30 days unless changed, until the end of the last day in the time zone of the location.
- A link is `{slug}.<platform>/<kind>/<token>`. The kinds are `q` for a quote, `i` for an invoice and `v` for a visit. PILOT-B8 adds `unsubscribe`.
- The token signs `key_id`, `tenant_id`, `kind`, `record_id`, `link_version` and `expires_at`. Nothing else is stored, and the same link can be shown again until it ends.
- `expires_at` is the end of the visit, the end of `valid_until` of the quote, or 1 year for an invoice. An invoice link also ends 90 days after the invoice is paid or voided.
- Each quote, invoice and visit stores `link_version`. It is raised when a member sends the record again, when a visit is moved, and when a quote is revised. Anonymising and merging a customer raise it on all their records. The new email carries the new link.
- A link opens one record and gives no session. A wrong signature, another company, an unknown record, an older `link_version` and an ended link all answer "not found". The page then offers the sign-in of the portal.
- The link of a replaced quote is the exception: it only leads to the newest sent revision.
- `LINK_SIGNING_KEYS` holds the keys with their ids. New links use the newest key. During a key change the old key is still accepted, so links that were sent keep working. The change is in [PILOT-I4](integration.md#pilot-i4-safe-changes).
- Link pages send `Referrer-Policy: no-referrer`. Access logs of the load balancer and the application write the path of a link without the token.
- The company of a portal request comes only from the hostname.
- The portal endpoint takes only `POST`, so the token of a link never stands in an address; `GET` answers `405`. In production it also refuses introspection (`__schema`, `__type`) with `VALIDATION`. Our tools read the schema files, not the endpoint (#567).
- The migration adds the stage "Quoted" before "Won" to each pipeline that has no stage for `quoted`.
- A logo is a PNG or JPEG of at most 1 MB. SVG is refused, because it can contain code.
- The logo and the display name are also on invoices that are issued from now on.
- The display name has no line breaks or other control characters (`control_characters`) and no `@` (`email_sign`). It is the sender name of the emails of the company, and with `@` it could look like another email address (#571).

**Not here:** Quotes written by AI (v1.0), templates, a deposit inside the quote.

| Email | Sent when | Subject |
|---|---|---|
| `quote` | Quote sent | Quote {number} from {company} |
| `quote-accepted` | Accepted, to the customer, with the PDF | You accepted quote {number} |

**Done when**
1. Two people accept the same quote at the same time, and there is one order.
2. The stored checksum equals the checksum of the file that the customer can download, also after a revision.
3. A quote with a unit price 11% below the list, written by operations without any discount, needs an approval.
4. A quote opened before midnight of its last day and accepted after midnight is refused.
5. An order from a quote is still `requested` after 49 hours.
6. A lead has two sent quotes. One is accepted, and the other is withdrawn and can no longer be accepted.
7. A changed character in a link, and the link of `alpha` on the hostname of `beta`, both answer "not found".
8. A visit link stops after the visit is moved and after its end. A quote link stops after `valid_until`. An invoice link stops 90 days after payment. Each answers "not found".
9. A link signed with the old key works during a key change. After the old key is removed, it answers "not found".
10. `quoteAccept` and `quoteDecline` with the id of a quote and without a session answer "not signed in".
11. A specialist who lowers a unit price on an order or an invoice gets `APPROVAL_REQUIRED`. A specialist who changes a line of an order from a quote gets `FORBIDDEN`.

## PILOT-B5 Card payments

As a developer, I never charge twice and never lose a payment.

**Status:** Closed on 2026-12-23 at the end of development, partly built. Built: refunds, credit notes and write-off (#646); `paymentAllocate` with the credit of customers (#651); the PDF of a credit note (#652); receipts R-n with PDF and email, sent only when the company switches receipts on (#656, #675); deposit invoices (#659); the messages of the payment provider at `/hooks/stripe`, waiting refunds and disputes (#708); telling those who may refund when a dispute opens or a refund fails (#731); 1,000 random money sequences that keep every balance right (#719), all with the fake `PaymentProvider`. Not built: the adapter `stripe` and the connection, which wait for the account of the owner; the payment pages and the nightly comparison · **Needs:** B4, B10

**Read first:** [payment](../../state-machines.md#payment), [invoice](../../state-machines.md#invoice) and [connection](../../state-machines.md#integration-connection) workflow, [finance](../../data-model/07-finance.md), [MVP-B8](../mvp/backend.md#mvp-b8-invoices-and-recorded-payments)

**Build**
- The interface `PaymentProvider` with the adapter `stripe`, a fake and contract tests.
- `src/modules/finance`: card payments, refunds, credit notes, deposits, credit of customers, receipts, write-off.
- `src/app/hooks/stripe`: stores messages and answers.
- A test tool that sends signed messages of Stripe in any order.

Tables: [`integration_provider`](../../data-model/12-automation-and-integrations.md#integration_provider), [`integration_connection`](../../data-model/12-automation-and-integrations.md#integration_connection), [`inbound_event`](../../data-model/12-automation-and-integrations.md#inbound_event), [`refund`](../../data-model/07-finance.md#refund), [`credit_note`](../../data-model/07-finance.md#credit_note), [`receipt`](../../data-model/07-finance.md#receipt), [`reconciliation_report`](../../data-model/12-automation-and-integrations.md#reconciliation_report); columns of the pilot in [`payment`](../../data-model/07-finance.md#payment)
Operations: `stripeConnect`, `integrationConnections`, `paymentCancel`, `paymentRefund`, `paymentAllocate`, `creditNoteIssue`, `invoiceWriteOff`; portal `invoiceByToken`, `checkoutStartByToken`, `checkoutStart`; REST `/hooks/stripe`

**Behaviour**

*Connection*
- Money goes to the company's own Stripe account. `stripeConnect` creates the account and returns the address of Stripe's form. Calling it again continues the same account.
- The connection is `connected` while Stripe accepts payments for the account. `missing` lists what Stripe still asks for. If Stripe stops accepting payments, it becomes `needs_reauth`, and the owner is told.
- Without a connected account, invoices have no payment link. Everything else works.

*Card payment*
- `paymentUrl` of an open invoice is a signed link to our page. `checkoutStart` and `checkoutStartByToken` create the payment as `pending` and returns the address of Stripe's payment page.
- The customer pays the balance. Another amount is not possible in the pilot.
- A second `checkoutStart` for the same invoice returns the open payment page if the balance is the same. If it has changed, the old page is closed at Stripe first. So one invoice has at most one open payment page.
- The payment page closes after 30 minutes. The payment is then `failed` if a card was declined there, otherwise `cancelled`.
- A payment becomes `succeeded` only through the message of Stripe, never through the browser.
- Card numbers never reach our servers.
- Messages from Stripe may come twice, late or in the wrong order. The result is the same. The worker reads the current state from Stripe and applies it, instead of trusting the order of messages.
- Recorded cash and a card payment can meet on one invoice. The part above the balance stays as credit of the customer.

*Credit*
- Credit is the part of a payment that is on no invoice and no order. `Customer.credit` is the sum, and `Customer.balance` is lower by it.
- `paymentAllocate` puts credit on an open invoice of the same customer. Nothing is moved by itself.

*Refund and credit note*
- `paymentRefund` gives back a part or all of a payment, never more than is left of it. For a card it goes through Stripe. For cash, check and bank transfer it only records that the money was given back.
- With `creditNote: false` the customer owes the amount again, and the invoice is open again. With `creditNote: true` a credit note of the same amount is made when the refund settles, and the balance stays.
- If a payment covers several invoices, `invoiceId` tells which one changes. Credit is given back first, without an invoice.
- `creditNoteIssue` lowers what is owed. It needs a reason and cannot be more than the total minus earlier credit notes. On a paid invoice the money becomes credit of the customer.
- If a refund fails at Stripe, nothing changes in the balance, and finance is told.
- `paymentReturned` of the MVP is refused for card payments.

*Deposit*
- A deposit is an invoice of the kind `deposit` for an order, with one line and an amount below the total of the order. It is issued, sent and paid like any other.
- While a deposit invoice of an order is open, the order cannot be confirmed. It returns `GUARD_FAILED` with `deposit_unpaid`. The order also does not expire. Voiding the deposit invoice lifts both.
- The final invoice subtracts every issued deposit in its own line, less the credit notes of that deposit.
- Balance of an order before its final invoice = total − money taken, deposits included. After it = sum of the balances of its issued invoices.
- An issued deposit invoice does not stop cash at the visit. Until the final invoice is issued, a payment can name the order, up to the balance of the order.

*Dispute and write-off*
- A dispute stores its reason and the last day for an answer. Finance is told at once.
- A lost dispute opens the invoice again.
- `invoiceWriteOff` ends an invoice that will not be paid. A later payment is still accepted.

*Comparison*
- Refunds, credit notes and deposits keep the invoice balance right. Balance = total − credit notes − money on the invoice. A refund from an invoice takes its money off the invoice when it is made, even while a card refund waits for the provider, so nothing else can take that money. Without a credit note the customer owes it again; with one, the waiting refund counts as credited until it settles, so the balance stays. A refund that fails at the provider puts the money back, up to what the invoice still owes, and the rest stays as credit of the customer.
- Every night our totals are compared with Stripe's, for each connected account and for the last 3 days. A difference is reported to us, with the ids. Nothing is corrected by itself.

**Decided**
- Stripe Connect with the company's own account. We take no fee during the pilot.
- The account has the full Stripe dashboard, pays its own Stripe fees, and is charged directly. The form is Stripe's own.
- There is one address for the messages of all accounts, `/hooks/stripe`. The company comes from the account in the signed message.
- A message from Stripe is stored first and handled by the worker. Without a valid signature it is refused and not stored.
- `inbound_event` is kept for 30 days after it was handled. The cleaning of [MVP-B5](../mvp/backend.md#mvp-b5-status-changes) deletes it.
- Our payment id is the idempotency key of each request to Stripe for a charge, and is stored at the payment there. A refund uses its own id, `refund.idempotency_key`. If the answer of Stripe is lost, the same request is sent again with the same key.
- `paymentRefund` locks the row of the payment and checks the sum of its refunds in the same transaction. So two refunds at the same time never give back more than `captured_amount`.
- Cards only, with the wallets that Stripe shows on its page. No payment is only authorized: the statuses and events for it stay unused.
- Payments above the balance stay as credit of the customer.
- The tax part of a credit note is calculated in the same share as on the invoice, and is shown on it. Numbers are `CN-1`, `CN-2`, and so on.
- A deposit carries no tax. The whole tax is on the final invoice. This is an assumption until the [open question](../../OPEN_QUESTIONS.md#tax-on-a-deposit) is answered.
- A receipt is a PDF with the number `R-1`, `R-2`, and so on. It is made for every received payment, also cash, and sent by email if an address is known.
- The customer's Stripe fee is not shown. Amounts are what the customer paid.

**Not here:** Subscriptions of companies to our plans, disconnecting from our page (v1.0), part payments by card, other payment providers, card reader on the phone, cash report (later).

| Email | Sent when | Subject |
|---|---|---|
| `receipt` | Payment received | Receipt for {amount} from {company} |
| `refund` | Refund settled | {company} refunded {amount} |

**Done when**
1. Messages from Stripe are played back twice and in random order, and the result is always the same.
2. A test with 1,000 random sequences of payments, refunds, credit notes, deposits, credit and disputes gives the calculated balance after each step.
3. The same invoice opened and paid in two windows charges the card once.
4. The application is stopped between the request to Stripe and the saved answer. After the restart there is one charge and one payment.
5. A difference made on purpose in Stripe's test mode is reported the next night.
6. An order of $1,000 with a paid deposit of $300 gives a final invoice with the balance $700 plus tax.
7. The specialist takes $200 in cash for this order before the final invoice. Its balance is then $500 plus tax.
8. The worker is stopped after Stripe answered a refund and before the save. After the restart there is one refund at Stripe and one row. Two partial refunds of one payment both reach Stripe.
9. Two refunds of the same payment at the same time never give back more than was paid.

## PILOT-B6 Scheduling in real life

As a developer, I offer only times that can really be kept.

**Status:** Closed on 2026-12-23 at the end of development, partly built. Built: shifts, skills and the skills a service needs (#444, #601); free times and booking with shifts and skills (#445, #695); the interface `Geocoder` with the adapters `amazon-location` and `simulated`, the fake and their contract tests (#446, #603), and the lookup of the position of a saved address in the worker (#696); service areas and the location of an online booking (#448, #698); hold, release and rework of orders (#450, #602); the rule for late cancelling (#451, #699); travel time between the visits of an employee, free times that leave out starts whose travel does not fit, and marks on visits that no longer fit (#447, #697, #700, #707, #712). Not built: the IAM action `geo-places:Geocode` and the setting online, which wait for the owner, so production uses no real positions · **Needs:** B10

**Read first:** [appointment](../../state-machines.md#appointment) and [order](../../state-machines.md#order) workflow, [MVP-B7](../mvp/backend.md#mvp-b7-free-times-and-booking)

**Build**
- `src/modules/schedule`: shifts, skills, travel, areas.
- `src/modules/orders`: hold, rework, the rule for late cancelling.
- The interface `Geocoder` with the adapters `amazon-location` and `simulated`, a fake and contract tests.

Tables: [`shift`](../../data-model/03-organisation-and-hr.md#shift), [`skill`](../../data-model/03-organisation-and-hr.md#skill), [`employee_skill`](../../data-model/03-organisation-and-hr.md#employee_skill), [`service_requirement`](../../data-model/05-catalog.md#service_requirement), [`service_area`](../../data-model/05-catalog.md#service_area)
Operations: `shifts`, `shiftSave`, `shiftDelete`, `skills`, `skillSave`, `employeeSkillsSet`, `serviceAreas`, `serviceAreaSave`, `orderHold`, `orderRelease`, `orderRework`; more in `catalogItemSave` (`requirements`), `orderCustomerCancel` (`chargeFee`)

**Behaviour**

*Free times*
- Shifts, skills and travel time are taken into account, in the office, in the chat and in the portal.
- A shift replaces the opening hours for this employee. If an employee has a shift in a week, days of that week without a shift are free days. A week without any shift uses the opening hours. A week starts on Monday.
- Two shifts of one employee cannot overlap.
- A service can need skills, each with a number of people. The employees of a visit together must cover them. One person can cover several skills. If they do not, booking returns `GUARD_FAILED` with the reason `skill_missing` and the names of the missing skills in `details`.
- `slots` lists a time only if enough employees with the right skills are free. If one person is not enough, `team` names the group that must come together, and `employees` is empty. If several groups are possible, it is the one with the fewest visits on that day, then by name.
- Between two visits of one employee on the same day there is time to travel. The way to the first visit and from the last one is not counted.
- A start that leaves too little time to travel returns `GUARD_FAILED` with `travel_time`. `details` holds the minutes that are needed and the minutes that are free.
- Adding, moving or cancelling a visit calculates the travel time of its neighbours again, in the same transaction.
- Visits that exist never move because of a new shift, skill or address. The calendar marks those that no longer fit.

*Areas*
- A location can list the postal codes it serves. An online booking goes to the location that lists the postal code. If no location of the company has a list, it goes to the oldest location.
- Outside of all lists there is no online booking. The chat hands over, and the portal shows the phone number of the company. The office can still book.

*Hold and rework*
- An order can be put on hold with a reason, and a completed order can be opened again for rework.
- Putting on hold cancels the open visits of the order and is refused while a visit is running. After the release the order needs a new visit.
- Rework needs a reason. The order is `in_progress` again and needs a visit. When this visit is finished, the order is `completed`. New lines go on a new draft invoice. Without new lines there is no new invoice.
- A closed order cannot be opened again. Further work is a new order.

*Cancelling*
- Cancelling late follows the company's rule: free, with a fee, or decided by a person.
- `free`: the order is cancelled. `fee`: it is cancelled, and a draft invoice with the fee is made for the customer. `ask`: the order stays, and the office gets a task.
- The rule counts for the customer in the portal and for a link. A member of the office always cancels at once, and chooses with `chargeFee` whether the fee is charged.
- If money was taken for a cancelled order, the office gets a task to give it back.
- Moving a visit late in the portal is possible only under the rule `free`.

**Decided**
- Without a shift, the opening hours count.
- Travel time is the distance between addresses at 35 km per hour, at least 10 minutes. The distance is the straight line. If a position is not known, it is 30 minutes. Two visits at the same address need none.
- The position of an address is looked up once, when the address is saved, with Amazon Location Service in our AWS account. The request contains only the address, and the stored-results option is used. If it fails, saving still works, and the worker tries again. The worker does the lookup after saving. Until then the address has no position.
- On a local machine the adapter `simulated` finds the position, without a network call. It takes a random point within 15 km of one fixed centre. The random seed is the address, so the same address always has the same position. An address with the word `Nowhere` has no position, to try the 30 minutes. The application does not start online with this adapter.
- In every channel, an address without a position counts 30 minutes. That includes a postal code alone and an address in the chat that is not saved yet. So the time that was offered can also be booked.
- When a position is found, the travel time of the visits at this address and of their neighbours is calculated again. No visit moves. If the time to travel does not fit before the next visit, the period ends at the start of the next visit, and the calendar marks both with `travel_time`.
- The travel time after a visit is part of `appointment_assignment.period`, so the exclusion constraint of the database also protects it.
- Late means less than 24 hours before the visit, unless the company changes it. The rule is the setting `orders.cancellation`, with `freeHours`, `late` and `fee`. The start value is 24 hours and `ask`.
- The fee is an amount, with the tax rate of the company. The invoice names the order in its text but is not linked to it, because the balance of a cancelled order is zero.
- `certified_until` and resources such as rooms stay unused.
- Travel fees are not charged. `travelFee` of an area returns `VALIDATION` unless it is zero.

**Not here:** Routes and real traffic, planning of shifts, resources, tracking (later).

**Done when**
1. The free times for 20 prepared days with shifts, skills and distances equal the hand-made answers.
2. 100 random bookings, moves and cancellations in parallel, at addresses with a known position, never leave two visits closer than their travel time.
3. Each of the three rules for late cancelling gives its result, 1 minute before and 1 minute after the limit.
4. A visit is booked at a new address. The position is found later and needs more time than is free. The visit stays, and the calendar marks it.
5. With the service for positions switched off, an address can be saved and a visit can be booked.

## PILOT-B7 Customer access

As a developer, I let customers in without opening anything else.

**Status:** Closed on 2026-12-23 at the end of development, partly built. Built in part 1 (started before B3, B5 and B6 are done, decided on 2026-12-23 in #389): sign-in by a link or a code (`/auth/magic-link`, `/auth/magic-link/confirm` and `/auth/sign-out` on the host of the company), the session in the cookie `__Host-portal-session`, `profile`, `profileSave`, `addressSave`, and the customer's own `orders`, `order`, `quotes` and `invoices` (done when 1, 2, 3, 4 and 7). The release gate signs a customer in on the production build (`e2e/portal.spec.ts`). Until B6 the `cancellation` of an open order is `ASK` and `canReschedule` is false; until B5 `canPay` is false. Open: booking, free times, moving and cancelling (with B6), `quoteAccept` and `quoteDecline` with a session, the chat (with B3), done when 5 and 6 · **Needs:** B3, B4, B5, B6

**Read first:** [identity](../../multi-tenancy.md#identity), [portal schema](../../api/graphql/portal.graphql), the paths `/auth/magic-link` in [openapi.yaml](../../api/openapi.yaml)

**Build**
- `src/modules/portal`: sign-in, own records, booking, chat for signed-in customers.

Tables: [`customer_account`](../../data-model/02-identity-and-access.md#customer_account)
Operations: portal `profile`, `profileSave`, `addressSave`, `services`, `slots`, `visitSlotsByToken`, `visitSlots`, `bookingCreate`, `orders`, `order`, `visitByToken`, `orderCancelByToken`, `orderCancel`, `visitRescheduleByToken`, `visitReschedule`, `quotes`, `invoices`, `chat`, `chatSend`, `chatProposalConfirm`, `chatPersonRequest`, `chatMessageAdded`; REST `/auth/magic-link`, `/auth/magic-link/confirm`, `/auth/sign-out`

**Behaviour**

*Sign-in*
- A customer login belongs to one company. The same email at two companies is two logins, and neither company can tell.
- `POST /auth/magic-link` always answers `202`. The email contains a link and a code of 6 digits. Both lead to the same sign-in, and using one ends the other.
- The code allows 5 attempts. It works only in the browser that asked for it. The link also works on another device.
- The link opens a page with a button. Opening the page alone does not sign in, because mail programs open links to check them.
- A new customer also gives a name. Until then the answer is `VALIDATION` for `display_name`, and the link or code stays valid.
- The answer for an archived or removed login is the same as for an unknown one.

*Own records*
- The portal has its own API schema without staff data. No type or resolver of the staff schema is used in it.
- A customer reads only their own records. Drafts, internal notes, names of other customers, and phone numbers of employees do not exist in this schema.
- Signed links open one visit, quote or invoice without sign-in. With the link of a visit the customer can also move or cancel this visit, until it starts. `visitSlotsByToken` gives the free times for it. The page shows no address, phone or name of the customer.

*Booking*
- `services` and `slots` are public. `bookingCreate` needs a sign-in and uses `bookOnline` of PILOT-B3, with the same limits.
- The customer has a name, a phone and, if the service needs it, an address. Otherwise the answer is `VALIDATION` for the missing field.
- Moving and cancelling follow PILOT-B6. `cancellation` of an order tells before the click whether it is free, costs a fee, or is decided by the company.

*Chat*
- The chat in the portal uses the same conversation, AI and inbox as the website. The customer is known from the session.
- In the pilot, AI does not read the customer's own records here either.

**Decided**
- A link for sign-in is valid for 15 minutes. The session lasts 90 days, and ends after 30 days without use.
- Merging the customer, anonymising them, and disabling the login end all sessions of the login at once.
- When the office removes an email from a customer, the login made with it is disabled and its sessions end (decided in #389). When the office adds the email back, the login works again with a new sign-in; its old sessions stay ended (#663).
- The link of the email has the token in the fragment, `{slug}.<platform>/sign-in#<token>`, so it reaches no log and no `Referer`. The page posts it to `/auth/magic-link/confirm`.
- The code and the mark of the browser are stored as an HMAC with the signing key, so a copy of the database gives no live code. `/auth/magic-link/confirm` takes 60 requests a minute per IP.
- `POST /auth/magic-link` sends at most 3 emails per address in an hour, as for staff. Above that it still answers `202` and sends nothing.
- If the email belongs to one known customer, the login is joined to it after the email is confirmed. Otherwise a new customer is created. If it belongs to several, a new one is created, and the office gets a task to merge them.
- A customer can have several logins, such as two people of one firm.
- The portal has no passwords in the pilot. `passwordSet` answers `NOT_IMPLEMENTED`.
- Signing in stores the version of the terms that is shown above the button.
- The session cookie belongs to the hostname of the company. The worker and the staff pages cannot use it.
- Public operations are limited to 60 a minute per IP. Each root field counts, aliases too. An IPv6 address counts by its /64 network.
- The window is fixed, so up to twice the limit can pass around the end of a minute. All requests without an IP share one counter, as in [MVP-B3](../mvp/backend.md#mvp-b3-sign-up-and-sign-in): with a wrong `TRUSTED_PROXIES`, such as 1 behind a CDN that needs 2, all customers share it. The image writes a warning at start when `TRUSTED_PROXIES` is 0 (#567).
- Deliveries, positions, reservations, surveys, devices, uploads, marketing, `verificationSend` and `verificationConfirm` in the portal schema belong to later phases and answer `NOT_IMPLEMENTED`.

**Not here:** One login for several companies, passwords, photos from customers, own domain (later).

| Email | Sent when | Subject |
|---|---|---|
| `customer-sign-in` | Link asked for | Your code for {company}: {code} |

**Done when**
1. A test calls every portal operation with the id of another customer and gets "not found". A new operation is tested without a change of the test.
2. The session of a customer of `alpha` gets "not signed in" on the hostname of `beta` and on the staff endpoint.
3. Asking for a link with a known and with an unknown email gives the same answer and takes the same time, within 50 ms on average.
4. A code is refused after 5 wrong attempts, also when the 6th is right.
5. A visit is moved with its link alone, without a sign-in. `visitSlotsByToken` with the link of another company answers "not found".
6. Two customers book the same last time. One gets it, and the other gets the nearest free times.
7. A session ends after 30 days without use, and at once when its customer is merged.

## PILOT-B8 SMS and email

As a developer, I reach customers where they allowed it.

**Status:** Closed on 2026-12-23 at the end of development, partly built. Built in part 1 (#391): the table `consent` with `consents` and `consentSet`, `customer.link_version`, `notification.provider_ref`; the interface `SmsSender` with its fake and contract tests; Message-ID and List-Unsubscribe in `EmailSender`; `src/modules/messages` with the messages `visit-confirmed`, `visit-changed`, `visit-cancelled`, `visit-reminder` and `invoice-reminder`, the choice of SMS or email, quiet hours, reminders of visits and invoices, `invoiceRemind`, `customerMessages`, `notify: false` in `appointmentReschedule`, and `/unsubscribe/{token}` (done when 1 for what we send, 2 and 5; 3 for reminders and confirmations). All of it waits behind the company setting `messages.send`, off by default, and receipts follow it too (decided by team in owner's absence, #391). Must land before any Twilio adapter: STOP and START by SMS, and a "Reply STOP" line in reminder SMS. Open: the adapters `twilio`, `ses` and `mailpit` and the `EmailReceiver`, `/hooks/twilio/sms` and `/hooks/email`, answers by SMS and email, STOP and START, `chat-reply`, the code in the chat, `smsNumberRequest` and `emailChannelSave`, the sender address `<name>@{slug}.<platform>`, bounces, Spanish texts, SMS in Mailpit, carrier registration in `docs/operations.md`, done when 4, 6, 7, 8 and 9 · **Needs:** B1, B7, B10

**Read first:** [interfaces](../../architecture.md#interfaces), [finding the company](../../multi-tenancy.md#finding-the-company), [conversation workflow](../../state-machines.md#conversation); wireframe [stop reminders](../../wireframes/portal-unsubscribe.svg)

**Build**
- `src/modules/messages`: templates, choice of channel, reminders, quiet hours, consent.
- `src/modules/conversations`: the code in the chat.
- The interface `SmsSender` with the adapter `twilio`, and `EmailReceiver` with the adapters `ses` and `mailpit`, each with a fake and contract tests.
- `src/app/hooks`: `/hooks/twilio/sms` and `/hooks/email`.
- `src/app/portal`: the page and the `POST` of `/unsubscribe/{token}` on the hostname of the company.
- `docs/operations.md`: registering a company with the carriers, step by step.

Tables: [`consent`](../../data-model/04-crm.md#consent); column `link_version` in [`customer`](../../data-model/04-crm.md#customer), `sender_unverified` in [`conversation`](../../data-model/11-conversations-and-ai.md#conversation); columns of the pilot in [`notification`](../../data-model/12-automation-and-integrations.md#notification), [`message`](../../data-model/11-conversations-and-ai.md#message) and [`channel_account`](../../data-model/11-conversations-and-ai.md#channel_account)
Operations: `smsNumberRequest`, `emailChannelSave`, `consents`, `consentSet`, `customerMessages`, `invoiceRemind`; REST `/unsubscribe/{token}`, `/widget/verification`, `/widget/verification/confirm`; settings `reminders.visits`, `reminders.invoices`

| Message | Sent when | Purpose |
|---|---|---|
| `visit-confirmed` | Visit planned | `service` |
| `visit-changed` | Visit moved to another time | `service` |
| `visit-cancelled` | Visit cancelled | `service` |
| `visit-reminder` | 24 and 2 hours before a visit | `reminder` |
| `invoice-reminder` | 3 days before the due date, on it, and 3, 7 and 14 days after | `reminder` |
| `chat-reply` | A person answered in the chat, and the visitor did not load it within 2 minutes | `service` |

**Behaviour**

*Sending*
- Reminders go out 24 and 2 hours before a visit, and around the due date of an invoice. Each links to its visit or invoice.
- A message goes by SMS if the customer allowed it for this purpose, the number is approved, and the phone can receive it. Otherwise it goes by email. Without both the company sees "not reached".
- `chat-reply` goes by email, or by SMS if only a phone is known and SMS was allowed in the chat.
- The text is checked again just before sending. A reminder for a moved, cancelled or paid record is not sent.
- `notify: false` in `appointmentReschedule` now keeps the customer from being told.
- `customerMessages` shows the messages of a record and their state. A failed message is also a notification. If no way is left, a row with the state `FAILED` and the error `no_channel` is stored. This is "not reached". An address that bounces is marked in `CustomerContact.bouncedAt` and gets no further email until it is changed.
- A message is sent once. The row is marked before sending. If the worker stops after that, it first asks Twilio whether the message exists. An email repeats with the same `Message-ID`.

*Consent*
- STOP ends all messages except those the customer asked for. START allows them again.
- After STOP nothing goes by SMS, because the carrier blocks the number. Messages that the customer asked for, such as a confirmation or a sign-in code, go by email.
- A link in each reminder email ends reminders by email. Confirmations and changes still come. It is `{slug}.<platform>/unsubscribe/<token>`, signed as in PILOT-B4 for this customer. It has no end date, because a customer must always be able to stop messages. The page has a button, and opening it changes nothing. The same address is in the header `List-Unsubscribe` with `List-Unsubscribe-Post`, for the button of mail programs. Both store a withdrawn consent for `reminder` by email.
- Booking in the chat or portal shows one sentence about SMS next to the phone number. The consent is stored, with this sentence as the evidence, only for a number that is proven: by the code in the chat, or by the answer YES to the SMS that confirms the booking. Until then reminders go by email.
- For a customer entered by staff or imported, SMS is off until a member sets it and notes how the customer agreed.

*Code in the chat*
- The visitor enters a phone or email and gets a code of 6 digits. The answer is the same if nobody has this contact: "If we know this contact, a code is on its way."
- The code goes only to a phone or email that a customer already has, never to a new one. If a contact belongs to several customers, no code is sent, and a person is called.
- The code is valid for 15 minutes and for 5 attempts. A conversation can ask for 3 codes an hour, and a contact gets 3 an hour. One IP gets 10 codes an hour, and one company 100.
- The code goes by SMS if the number can receive it, also without consent for reminders, because the customer asked for it. After STOP it goes by email.
- After the code the conversation belongs to this customer for 30 minutes without use. Then a new code is needed. A booking in this time goes to this customer, as in [PILOT-B3](#pilot-b3-ai-assistant).

*Quiet hours*
- Nothing is sent at night by itself. A reminder waits until 08:00. If less than 30 minutes are then left before the visit, it is dropped.
- The hours count for automatic messages. An answer of a person, a confirmation of something the customer just did, and a sign-in code go at once.
- The worker checks the hours again when it sends, and a retry waits for 08:00 too, so a backlog or a worker that was down never sends at night (review of #667).

*Answers*
- Answers by SMS or email arrive in the same inbox and continue the same conversation.
- An email answer finds its conversation through the signed address in `Reply-To`. The headers `In-Reply-To` and `References` count only if SES reports DMARC `pass` and the sender is a contact of the customer of that conversation. Otherwise the email starts a new conversation, marked `senderUnverified`, and the inbox shows this.
- The provider signature of a hook proves only that SES or Twilio delivered the message, not who sent it.
- The `Message-ID` of our emails has at least 128 random bits, so nobody can guess the thread of another customer.
- An SMS goes to the newest open conversation of this phone number. If there is none, a new one starts.
- An answer of the office goes the way on which the customer wrote last.
- Quoted text of older emails is cut off. Attachments are not taken over, and the message says so.
- Messages by SMS and email go to people. If AI handles the conversation, it is handed over with the reason `other_channel`.
- Automatic replies and returned emails never start a conversation.

**Decided**
- One Twilio subaccount and one number per company. Twilio signs its messages with the token of the subaccount. The application reads this token from Twilio with the keys of our main account, and keeps it in memory for at most an hour. It is in no table, because the `SecretStore` follows in v1.0.
- Quiet hours are 21:00 to 08:00 in the customer's time zone. It is the zone of the location that serves the customer.
- If the language of a customer is not known, messages are in the language of the company. The language of a chat or portal is saved at the customer.
- The email address of a company is `<name>@{slug}.<platform>`, at the start `hello`. All emails to customers come from it, with the display name of the company. The company can forward its own mailbox to it.
- We register the company with the carriers by hand during the pilot. Until the approval the channel is `pending`, and messages go by email. The state is read from Twilio once a day. `ChannelAccount.missing` names what the carriers still ask for. The adapter turns the errors of Twilio into these words, and the worker keeps them in `channel_account.settings`.
- Locally, Mailpit passes received emails to `/hooks/email`. The fake for SMS shows messages in Mailpit.
- SES stores a received email in S3 under `inbound/` before the company is known. After matching, the worker moves it under the prefix of the company, so the deletion of V1-B6 finds it. An email without a company is deleted after 30 days.
- An SMS has at most 320 characters and names the company. Texts are in English and Spanish.
- Messages to customers go only while the company setting `messages.send` is on. It is off by default until the owner agrees that customers get them. Only an owner changes it: `tenantSettingSet` of `messages.send` also needs `tenant.close`, and answers `FORBIDDEN` with `owner_only` to an admin. The switches `reminders.visits` and `reminders.invoices` count only when it is on.
- A signed link is long, so an SMS leaves out the link when both do not fit in 320 characters. The email of the same message keeps it.

**Not here:** Marketing messages, texts changed by the company, attachments from emails, WhatsApp (later).

**Done when**
1. A message sent again by Twilio or by our worker reaches the customer once. The worker is stopped between sending and saving.
2. A visit at 08:15, moved twice and then cancelled, leads to the right messages and no reminder. Tested with simulated time, on both days when the clock changes.
3. After STOP, a reminder, a confirmation and an answer of the office each go the right way.
4. An email answer from Gmail and from Outlook appears in the right conversation, without the quoted text.
5. The link in a reminder stops the next reminder by email, and the confirmation of a new visit still arrives. Opening the link without pressing the button stops nothing.
6. An SMS to the number of `alpha` never reaches `beta`. A hook without a valid signature is refused.
7. A known and an unknown contact get the same answer to a code request in the same time, within 50 ms on average.
8. A booking with an unconfirmed phone stores no SMS consent. After the answer YES, the consent exists.
9. An email from an outsider with `In-Reply-To` of another customer's thread starts a new conversation marked `senderUnverified`. The next answer of the office goes only to the outsider.

## PILOT-B9 Import and clean records

As a developer, I bring in the customers a company already has.

**Status:** Closed on 2026-12-23 at the end of development, partly built. Built in `src/modules/crm/import`: reading the file (UTF-8 or Windows-1252, the separator, 5 MB and 10,000 rows), the mapping, the checks of a row with their codes (#426); `customerImport`, `importJob`, the import in the worker (job group `import`) and its report, with done when 1 and 2 tested (#427); the file is read in a process that gets no database address and no key, tested (#429). `customerMerge` and `Customer.mergedInto`, with done when 3 tested, a test that fails when a table with `customer_id` is missing from the list, and notes copied to the target because notes cannot be changed (#430). The address of a merged customer opens the one that stays, on the same tab, tested in `e2e/customers.spec.ts`. Open: the merge of consents, logins and credit, and the end of the source's portal sessions, wait for B8, B7 and the credit of B5 · **Needs:** MVP-I5

**Read first:** [customer rules of the MVP](../mvp/backend.md#mvp-b6-leads-customers-services-orders)

**Build**
- `src/modules/crm`: import, merging.

Tables: [`import_job`](../../data-model/15-shared-infrastructure.md#import_job)
Operations: `customerImport`, `importJob`, `customerMerge`

**Behaviour**

*Import*
- Importing the same file twice creates no duplicates. Every refused row is reported with its reason.
- The columns are name, kind, phone, email, address, language, access note and note. `mapping` names for each the column of the file. Name is required.
- Phone numbers, emails and addresses are checked as in `customerSave`. An address without a country gets the country of the company.
- A row is refused with a code: `name_missing`, `contact_missing` (no phone and no email), `phone_invalid`, `email_invalid`, `address_incomplete`, `too_long`.
- The report is a CSV file with each refused and each known row, its number and the reason. The other columns are those of the uploaded file.
- A row is one transaction with its customer, contacts and address. After a restart the import continues after the last saved row.
- One import runs at a time in a company. A second one returns `CONFLICT` with the reason `import_running`.
- Importing needs `customer.manage` with the range "all". A person with the range "own" gets `FORBIDDEN`.

*Merging*
- Merging keeps the history of both customers. Contacts, addresses, leads, quotes, orders, invoices, payments, conversations, consents, notes, tasks and logins move to the target.
- The source is archived and points to the target. Its address opens the target.
- If both allowed or refused messages differently, the refusal stays.
- Values of the target win. Differing names and notes of the source are kept as a note.
- Merging cannot be undone. A person with the range "own" cannot merge.
- The signed links and the portal sessions of the source end, as in [PILOT-B4](#pilot-b4-quotes) and [PILOT-B7](#pilot-b7-customer-access).

**Decided**
- Rows with a known phone or email update nothing. They are reported as known. This also counts for a second row in the same file.
- The import can be repeated with the same file at any time.
- The file is CSV in UTF-8 or Windows-1252, up to 5 MB and 10,000 rows. The separator is found by itself.
- Cells in the report that start with `=`, `+`, `-` or `@` get an apostrophe in front, because spreadsheets would run them as formulas. Phone numbers are excepted.
- Imported customers get no message, and SMS is off for them.
- The file is read in the process without database credentials of [PILOT-B2](#pilot-b2-knowledge).
- Merging finds its tables through a list in code. A test fails if a table with `customer_id` is missing in it.

**Not here:** Import of orders, invoices and services, finding duplicates by name.

**Done when**
1. 10,000 rows are imported twice, and the second run adds nothing. The first run takes less than 5 minutes.
2. The worker is stopped in the middle, and at the end each row exists once.
3. After merging two customers with orders, payments and credit, the balance of the target is the sum of both.

## PILOT-B10 Tasks, notifications and search

As a developer, I tell the right member that something waits for them.

**Status:** Closed on 2026-12-23 at the end of development, partly built. Built: `search` for customers, leads, orders, invoices and conversations (done when 2 and 4), as "Decided" describes it since #205; quotes join with B4. Notifications: topics, who is told by permission and range, page and email by the choices of each member, the email sender of the worker, deletion after 90 days (done when 1, and 3 for notices and emails). Tasks: `tasks`, `taskSave`, `taskComplete`, tasks of the system once per cause, open tasks handed over on removal (done when 3 for tasks); records of tasks are those of attachments, conversations and quotes follow. The chat topics `conversation_waiting`, `lead_new` and `chat_spike` are told from the events of the worker, and `notificationReceived` brings new notices to the open page. Tasks of the system for a lead opened again (its owner) and a visit where the customer was not there (its order). `payment_problem` is told when the provider refuses a card refund, about its payment, once per refund, with the customer and the amount of the payment and never the card or the words of the provider (decided by team in owner's absence). `knowledge_failed` is told to the person who uploaded a version when it fails its check or cannot be read (B2), on the page only; the page opens the document from the knowledge list. `message_failed` is told by the worker of B8 when a message to a customer is given up, with no way left or after the last refused attempt, about its visit or invoice: once per record when no way is left, and once per message when the service refused it. A customer that is gone is named "A customer". Open: the calls of `notify` and the tasks of the system of stories that are not on `main` yet: `online_booking` (B3, B7), `payment_problem` for disputes and refunds that fail by a message of the provider (B5, #708), and the tasks of late cancelling, money to give back, holds and merging (B3, B6, B7) · **Needs:** MVP-I5

**Read first:** [`task`](../../data-model/04-crm.md#task), [`notification`](../../data-model/12-automation-and-integrations.md#notification), [permissions](../../api/permissions.md)

**Build**
- `src/modules/notifications`: topics, choice of people, sending.
- `src/modules/tasks`
- `src/modules/search`: each module gives its own part of the search.

Tables: [`task`](../../data-model/04-crm.md#task), [`notification`](../../data-model/12-automation-and-integrations.md#notification), [`notification_preference`](../../data-model/12-automation-and-integrations.md#notification_preference)
Operations: `notifications`, `notificationRead`, `notificationReceived`, `notificationPreferences`, `notificationPreferenceSet`, `tasks`, `taskSave`, `taskComplete`, `search`

| Topic | Sent when | Goes to | Email at the start |
|---|---|---|---|
| `conversation_waiting` | A conversation waits for a person (B1) | Everyone with `conversation.reply` | After 5 minutes of waiting |
| `online_booking` | Booked, moved or cancelled by the customer (B3, B7) | Everyone with `schedule.manage` | No |
| `lead_new` | A lead was made by the chat (B1) | Everyone with `lead.manage` and the range "all" | No |
| `approval_needed` | A quote waits for approval (B4) | Those who may approve it | Yes |
| `quote_answered` | Accepted, declined or expired (B4) | Author of the quote | Yes |
| `payment_problem` | Dispute, failed refund, Stripe account stopped (B5) | Everyone with `payment.refund` | Yes |
| `message_failed` | A customer was not reached (B8) | Everyone with `schedule.manage`; for invoices `invoice.manage` | No |
| `knowledge_failed` | A document cannot be read (B2) | The person who uploaded it | No |
| `chat_spike` | The chat of the company reached its hourly limit (B1) | Owner | Yes |
| `task_assigned` | A task was given to this member by someone else | This member | Yes |

**Behaviour**
- A notification goes only to active members, and only if the record is in their range. It is checked again when it is read.
- A person is not told about what they did themselves.
- Each topic can be switched on and off per member, for the page and for email. A topic without permission is not listed.
- Several events of one record and topic within 5 minutes give one email.
- A task has a title, and can have a person, a due time and a record. A task without a person is seen by everyone who may read its record.
- Tasks that the system makes carry the title in the language of the company. Each is made once for its cause.
- A finished task can be opened again by the same person with `taskSave` and `done: false`.
- When a task is changed, a `subject` that is left out or null keeps its record, also one the person may not read; `subjectClear: true` takes the record away. A record the task already has is not checked again. Decided by the team in the owner's absence, owner may revisit (#225).
- Removing a member with `reassignToId` also gives their open tasks to that member.
- `search` finds customers, leads, orders, quotes, invoices, and conversations by name, phone, email and number. It returns at most 5 of each kind, and only what is in the range of the person.

**Decided**
- Notifications are deleted after 90 days, in the cleaning of [MVP-B5](../mvp/backend.md#mvp-b5-status-changes).
- SMS and push for staff are not offered. These values return `VALIDATION`.
- Search starts with 2 characters. A number with prefix, such as `INV-104`, is found exactly and comes first. A name is looked for only in names and a number only in numbers, and orders are found through their customers. There is no trigram index: every search runs under row security, and PostgreSQL does not use an index for `ILIKE`, whose function is not leakproof, before the policy of the tenant. This search meets done when 4 without changing row security. Decided by the team in the owner's absence, owner may revisit (#205).

**Not here:** Reminders for tasks, tasks that repeat (later), push (with the mobile app).

**Done when**
1. For each topic and each role a test compares who is told with the table and the [permissions](../../api/permissions.md).
2. A specialist finds by search no customer outside their range, and the answer does not tell that there is one.
3. The same event handled twice gives one notification, one email and one task.
4. Search in a company with 10,000 customers and 50,000 orders answers within 200 ms.

## PILOT-B11 Public demo

As a visitor of our website, I look at a working company without signing up, and I cannot change anything.

**Status:** Closed on 2026-12-23 at the end of development, partly built. Built: `is_demo`, the role `app_demo`, `withTenant` with `readOnly`, the reserved addresses and the check of new migrations (#581, done when 3 and 4); the script of the demo company and `npm run demo:build` (#582, done when 1 for the workflows on `main`, 6 and 7; `DEMO_LEFT_OUT` lists the statuses of B3, B5 and B6 until those stories add their records); the copies: a new copy under `demo-<yyyymmdd>` switched to `demo` in one transaction by each release and every night, and `npm run demo:purge` for the old copies (#584, done when 5); demo sessions through `/auth/demo`, `DEMO_ENABLED`, the refusal of every change, and no chat or portal for the demo company (#583, done when 2, 8, 9 and 10); a year of work in the demo company, so that every block of the dashboard and every list has data (#599). Every page of the demo is full: a member for each role, a third location with the visits of its city (the calendar opens on the newest location), 18 services, 7 documents for AI, chats with a history (3 with a person now, 3 waiting), tasks for each member, leads and quotes of the last days in each open stage, more time off, and two or three visits a day for each field worker from two days ago to the end of next week (`src/modules/demo/more.ts`, and the full calendar in `year.ts`); the mock demo company has more conversations, tasks and documents too. The worker builds the first copy when none has the address `demo`, and leaves the events of a copy in build to the build. Open: the 404 of the hooks, which come with B5 and B8; the nightly purge task and `DEMO_ENABLED=true` in production · **Needs:** B1 to B10

**Read first:** [isolation](../../multi-tenancy.md#isolation), [execution rules](../../state-machines.md#execution-rules), [pilot transitions](../../state-machines.md#pilot-transitions), [MVP-B2](../mvp/backend.md#mvp-b2-companies-are-separate), [MVP-B3](../mvp/backend.md#mvp-b3-sign-up-and-sign-in), the path `/auth/demo` in [openapi.yaml](../../api/openapi.yaml), the top of [schema.sql](../../data-model/schema.sql)

**Build**
- `src/modules/demo`: the script of the demo company, building a copy, switching to it, deleting old copies, demo sessions.
- `src/platform/tenancy`: `withTenant` with the option `readOnly`, which sets the database role `app_demo` in place of `app_runtime`.
- `src/platform/commands`: the refusal of every change from a demo session.
- `npm run demo:build`: builds a new copy of the demo company and switches to it.
- `npm run demo:purge`: deletes the old copies.

Tables: column `is_demo` in [`tenant`](../../data-model/01-tenants-and-billing.md#tenant) and [`app_user`](../../data-model/02-identity-and-access.md#app_user); the database role `app_demo`
Operations: `Tenant.isDemo`, `Account.isDemo`; REST `/auth/demo`

**Behaviour**

*Demo company*
- The demo company is "Bright Home Services", a home service company in Los Angeles. Its people, customers and money are invented. Its address on the platform is `demo`.
- It holds a year of work: the 12 months before today and the 2 weeks after it. Dates count from the day of the build, so each nightly copy is fresh. Today every field worker who is not away has a visit, and every block of the owner's dashboard, with its 8 weeks and 30 days, has data.
- It has each status of each workflow of the [pilot transitions](../../state-machines.md#pilot-transitions) at least once. It also has answers of AI with sources, handovers, a quote that waits for approval, card payments, a refund, a dispute, sent reminders, tasks, notifications and time off.
- Size: 2 locations, 11 employees, about 220 customers with more addresses and contacts, about 190 leads, about 490 orders, about 420 invoices, about 45 conversations and 3 documents for AI. A copy has about 20,000 rows and takes 2 to 3 minutes to build.
- The random choices of the year come from a fixed seed, so two copies built on the same day are equal.
- Emails end in `@demo.example`. Phone numbers are between 555-0100 and 555-0199, which are not given to real people.
- The script gives fixed numbers and customers to the records that the tour of [PILOT-F11](frontend.md#pilot-f11-guided-tour) opens, such as order SO-512 of Maria Perez. `DEMO_RECORDS` in `src/modules/demo/records.ts` lists them. Their ids differ in each copy: the query `demoRecords` gives them in the current copy, and null in every other company.

*Building a copy*
- A copy is built through the same commands and event handlers as a real company, one step after another. The context of each step carries the time of the step in the past. So balances, history and numbers are the result of the real rules.
- Facts of providers come from the fakes of the adapters: answers of AI from the fake `LanguageModel`, card payments from the fake `PaymentProvider`.
- While a copy is built, its AI answers with the demo model of `src/modules/ai/model/demo.ts`, at the time of the visitor's message. The script writes each answer before the message: an answer alone, a handover, or a card that the visitor books. A message without a written answer goes to people, as with the assistant switched off. The owner switches the assistant on a week before the build, so the block Assistant of the dashboard has 7 days of data (#530).
- For a company with `is_demo`, the application and the worker use the fakes of `EmailSender`, `SmsSender`, `PaymentProvider`, `LanguageModel`, `Embedder` and `Geocoder`. Nothing reaches a customer, Stripe, Twilio, OpenRouter or Bedrock. `FileStore` stays real, because the demo shows photos and PDF files.
- Timers of a demo company do not run. So the worker never changes a held time or an unconfirmed order of the script. The worker also runs no event of a demo company outside the address `demo`: a copy in build runs its own events at the time of its steps, and the purge deletes an old copy.
- Every night at 03:00 in the time zone of the demo company, the worker builds a new copy under the address `demo-<yyyymmdd>`. When it is complete, one transaction gives it the address `demo` and gives the old copy the address `demo-old-<yyyymmdd>`. If the build fails, the old copy stays, and the error is reported. If no copy has the address `demo`, the worker builds one at its next check, once per night. The build runs beside the rounds of the worker, on an event bus of its own: emails to logins, timers and events of real companies never wait for it.
- The purge job deletes old copies, not the worker, because only the purge job has a database login for `app_purge` ([isolation](../../multi-tenancy.md#isolation)). `npm run demo:purge` runs every night at 04:00 in the time zone of the demo company, as a task of its own. It deletes the files and all rows of each `demo-old-<yyyymmdd>`, in the order that `company:purge` uses, and then the row of the company. No history stays.
- `npm run demo:build` builds and switches at once. A release runs it after the migration, and `npm run db:reset` runs it for local work.

*Demo session*
- `POST /auth/demo` with the role `owner` or `specialist` signs the visitor in as a demo login, without email or password. It answers with the address of the first page of the role.
- There are two demo logins: Anna Lopez as owner and Dina Roy as specialist. Each has `is_demo`, a membership in each copy of the demo company, and no other membership. They have no password and no other way to sign in. `/auth/password/forgot` sends nothing to them.
- Many visitors use the same demo login at the same time, each with their own session.
- A demo session lasts 4 hours from its start. Use does not extend it.
- If the browser has a session of a real login, `/auth/demo` answers `409` with `CONFLICT` and the reason `signed_in`. A real session is never replaced without a question.
- One IP can start 20 demo sessions in an hour. Above that the answer is `429` with `Retry-After`. A demo session can send 120 requests a minute.
- If the setting `DEMO_ENABLED` is `false`, `/auth/demo` answers `404`, and existing demo sessions end with their next request.

*Read-only*
- Every mutation of the staff and the account schema from a demo session answers `READ_ONLY` with the reason `demo`. The check comes before the permission and the input. `uploadCreate` is refused too.
- Every change under `/auth` from a demo session, except `/auth/sign-out`, answers `403` with the same code and reason.
- Queries and subscriptions work as for a real member with the same role. Download links of files work.
- Inside `withTenant`, a request of a demo session uses the database role `app_demo`. It can read what `app_runtime` can read in a company with `is_demo`, and nothing else. So the database refuses a write that the code lets through by mistake.
- A demo session reaches only the demo company. The address of any other company answers "not found".
- The portal, the chat widget and the hooks answer `404` for the demo company.

**Decided**
- All visitors share one demo company. Nobody can change it, so a copy per visitor brings nothing.
- The roles are owner and specialist, because they show the office and the phone. Other roles follow if visitors ask for them.
- The address `demo` and addresses that start with `demo-` are reserved, in addition to the list of MVP-B3. `slugAvailable` answers `false` for them. Other addresses that start with `demo`, such as `demolition-pros`, are free. Until then every address that started with `demo` was reserved (#581); the owner narrowed it on 2026-12-22.
- The demo company is left out of `npm run pilot:report` and of the alarm about the cost of AI.
- The pages of the demo are not listed by search engines.
- The server writes one log line for each started demo session, with the role and without the IP.

**Not here:** Changes in the demo, a copy per visitor, the portal and the chat of the demo company, live answers of AI, other roles, measuring the tour.

**Done when**
1. A test reads the [pilot transitions](../../state-machines.md#pilot-transitions) and finds each status of each listed workflow at least once in the demo company.
2. A test calls every mutation of the staff and the account schema, and every change under `/auth`, with a demo session. Each answers `READ_ONLY` with `demo`, and no row in the database changes. The test takes the operations from the schema, so a new mutation is tested without a change of the test.
3. With the check in the code switched off, a write as `app_demo` is refused by the database.
4. A test compares `app_demo` with `app_runtime` on every table. `app_demo` can select where `app_runtime` can, only in a company with `is_demo`, and has no other right.
5. After two builds and a run of `npm run demo:purge`, no row and no file of the first copy is left. The purge job deletes nothing of the current copy. A visitor whose session was open during both builds can still open every page.
6. Building a copy sends no email or SMS, and makes no request to Stripe, Twilio, OpenRouter or Bedrock. The test counts the calls of the adapters.
7. In the demo company, the balance of each customer, order and invoice equals the sum of its payments, as in MVP-I4.
8. A demo session gets "not found" for `alpha`. A demo login cannot sign in with a password, and asking for a new password sends nothing.
9. The 21st demo session of one IP in one hour gets `429`.
10. The portal and the widget of the demo company answer `404`.
