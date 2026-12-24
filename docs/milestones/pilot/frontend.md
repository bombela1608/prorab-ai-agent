# Pilot: Frontend

AI for the company's customers, and the customers' own access. AI comes first.

Start with the [milestones page](../README.md): order, decisions for all stories, commands, terms.

**For all stories**
- The rules [for all stories of the MVP](../mvp/frontend.md) also count here.
- The first story that needs a surface adds its mock: F1 for the chat, F4 for the portal. The staff mock gets the pilot schema and [pilot transitions](../../state-machines.md#pilot-transitions) with the story that needs them first.
- Everything that a customer sees is in English and Spanish: chat, portal, emails, SMS and PDF. The staff pages stay in English.
- Pages for customers take their language from the customer, then from the browser, then from the company.
- The chat and the portal use the controls of 48 px, and work on a phone first.

## Screens

Staff routes follow `/t/{slug}`. Portal routes follow `{slug}.<platform>`. The last column names parts of the wireframe that come later. The story decides if a wireframe differs from it.

| Route | Wireframes | Story | Not in the pilot |
|---|---|---|---|
| Chat on the website | [chat](../../wireframes/widget.svg), [booking](../../wireframes/ai-booking.svg), [person](../../wireframes/widget-person.svg) | F1 | "Change" after the booking |
| `/inbox`, `/inbox/[id]` | [inbox](../../wireframes/inbox.svg) | F2 | — |
| `/settings/assistant` | [assistant](../../wireframes/agent-settings.svg) | F3 | Cost limit, confidence, languages, allowed actions |
| `/settings/knowledge` | [knowledge](../../wireframes/knowledge.svg) | F3 | Review |
| `/quotes` | [quotes](../../wireframes/quotes.svg) | F4 | — |
| `/quotes/[id]` | [quote](../../wireframes/quote-editor.svg) | F4 | — |
| `/settings/brand` | [brand](../../wireframes/branding.svg) | F4 | Own domain |
| Portal `/q/[token]` | [customer view](../../wireframes/quote-public.svg) | F4 | — |
| `/settings/payments` | [Stripe](../../wireframes/stripe-connect.svg) | F5 | — |
| `/invoices/[id]` | [invoice](../../wireframes/invoice.svg), [refund](../../wireframes/refund.svg), [credit note](../../wireframes/credit-note.svg), [deposit](../../wireframes/deposit.svg) | F5 | — |
| `/payments` | [payments](../../wireframes/payments.svg) | F5 | Cash report |
| Portal `/i/[token]` | [invoice](../../wireframes/invoice-public.svg) | F5 | — |
| Portal `/sign-in` | [sign in](../../wireframes/customer-sign-in.svg), [code](../../wireframes/portal-code.svg) | F6 | Password |
| Portal `/sign-in/[token]` | [link from the email](../../wireframes/portal-sign-in-link.svg) | F6 | — |
| Portal `/` | [home](../../wireframes/portal-home.svg) | F6 | — |
| Portal `/book` | [booking](../../wireframes/portal-booking.svg) | F6 | Photos |
| Portal `/orders` | [orders](../../wireframes/portal-orders.svg) | F6 | — |
| Portal `/orders/[id]`, `/v/[token]` | [visit](../../wireframes/portal-visit.svg) | F6 | — |
| Portal `/chat` | [chat](../../wireframes/portal-chat.svg) | F6 | — |
| Portal `/profile` | [profile](../../wireframes/portal-profile.svg) | F6 | — |
| Portal `/unsubscribe/[token]` | [stop reminders](../../wireframes/portal-unsubscribe.svg) | [B8](backend.md#pilot-b8-sms-and-email) | — |
| `/` | [dashboard](../../wireframes/owner-dashboard.svg) | F7 | Chart |
| `/customers/import` | [import](../../wireframes/customer-import.svg) | F7 | — |
| `/customers/[id]` | [customer](../../wireframes/customer.svg), [merge](../../wireframes/customer-merge.svg) | F7 | Tags, "Message" for a new conversation |
| `/settings/channels` | [channels](../../wireframes/channels.svg) | F7 | — |
| `/team/shifts` | [shifts](../../wireframes/shifts.svg) | F8 | — |
| `/services/[id]` | [service](../../wireframes/catalog-item.svg) | F8 | Type, category, tax category, travel fee, list of prices, price check |
| `/calendar` | [calendar](../../wireframes/calendar.svg) | F8 | Column "Unassigned" |
| `/orders/[id]` | [order](../../wireframes/order.svg), [hold](../../wireframes/order-hold.svg) | F8 | Column "Fulfilled by" |
| `/settings/booking` | [booking rules](../../wireframes/booking-rules.svg) | F8 | — |
| `/tasks` | [tasks](../../wireframes/tasks.svg) | F9 | — |
| `/me/notifications` | [notifications](../../wireframes/notification-settings.svg) | F9 | SMS, push |
| `/demo` | [demo start](../../wireframes/demo-start.svg) | F10 | — |
| All staff pages in the demo | [demo](../../wireframes/demo.svg) | F10 | — |
| Pages of the tour | [tour](../../wireframes/tour.svg), [tour on a phone](../../wireframes/tour-phone.svg) | F11 | — |
| Top bar of all pages | [bell](../../wireframes/notification-list.svg), [search](../../wireframes/search.svg) | F9 | — |

The marketing page and the sign-in page get "Try the demo". The menu gets Inbox, Quotes and Tasks. Settings gets Booking rules, Assistant, Knowledge, Channels, Payments and Brand. Team gets Shifts.

## PILOT-F1 Chat widget

As a visitor of the company's website, I ask a question and book without calling.

**Status:** Closed on 2026-12-23 at the end of development, partly built. Built: the script `/widget.js`, the page `/frame` with the allowed websites as `frame-ancestors`, MessageList, Composer, AiBadge, the booking card, the step for a person, Spanish texts, the mock with written answers, and one host check in `src/proxy.ts`: widget.<platform> answers only the widget paths and the application host none of them (#179). Open: the booking card works only with the mock until PILOT-B3 sends proposals; the checks by hand of done when 1 (screen reader), 2 (WordPress), 3 (Lighthouse) and 4 (Firefox, Safari), as in [operations](../../operations.md#checking-the-chat-widget); during a rolling deploy the chat page can ask for files of the other version (#179) · **Needs:** MVP-I5

**Read first:** [PILOT-B1](backend.md#pilot-b1-conversations), [PILOT-B3](backend.md#pilot-b3-ai-assistant), the paths under `/widget` in [openapi.yaml](../../api/openapi.yaml); wireframes [chat](../../wireframes/widget.svg), [booking](../../wireframes/ai-booking.svg), [person](../../wireframes/widget-person.svg)

**Build:** `widget/`: the script `/widget.js` and the page `/frame` on `widget.<platform>`; components MessageList, Composer, AiBadge. A mock of the `/widget` endpoints with written answers
Operations: REST `/widget/sessions`, `/widget/messages`, `/widget/stream`, `/widget/person`, `/widget/contact`, `/widget/proposals/{id}/confirm`

**Behaviour**
- One line of code adds the widget to any website. It must not slow the page or inherit its styles.
- It says that an AI is answering, and always shows a button to reach a person. When a person answers, it shows their first name and no AI badge.
- The visitor's message appears at once. When the AI answers, the chat then shows that an answer is being written; when a person answers, it does not, because the answer may come hours later (#151, decided by team in owner's absence).
- A booking is confirmed with a button that shows service, time, address and price, and the minutes left. After the end of the hold the button asks for a new time.
- The card also asks for name and phone if they are missing, and shows the sentence about SMS. After the booking it shows the number of the order and what happens next.
- If a person was called, the chat says whether the office is open, and asks for a phone or email. It can be skipped.
- Reloading the page continues the same conversation, also on another page of the same website.
- A message that could not be sent stays in the field with "Try again". After a lost connection, missed messages are loaded.
- Above the limit of messages, the chat says when the next one can be sent.
- A new message shows a number on the closed button. There is no sound.

**Decided**
- The widget runs in an iframe from our address. Only the button is on the company's page.
- The script is at most 30 KB compressed and loads after the page. The page in the iframe loads with the first click, not before.
- The token of the visitor is in the storage of the iframe. If the browser refuses storage, the conversation lasts until the page is left.
- The stream is read with `fetch`, because `EventSource` cannot send the token.
- On a phone the open chat fills the screen. The back button closes it.
- Text of messages is shown as text. Only links with `https` to our hosts and to the hostname of the company can be clicked, as in the [AI rules](../../multi-tenancy.md#ai). They open in a new window. Images are never loaded from a message.
- If the chat asks for a proof of work, the widget solves it before the first message, without asking the visitor.
- If the chat cannot start, the button does not appear, and the page of the company has no error.

**Not here:** Own colors beyond one main color, files from visitors, sound, phone calls.

**Done when**
1. It works on a plain HTML page, on a phone, and with a screen reader. New messages are read aloud.
2. It works on a WordPress page and on a page with a strict content security policy that allows only our address.
3. The score of a test page in Lighthouse changes by at most 2 points when the script is added.
4. A conversation is continued after a reload in Chrome, Firefox and Safari.

## PILOT-F2 Inbox

As an owner, I read conversations and take over when needed.

**Status:** Closed on 2026-12-23 at the end of development, partly built. Built: `/inbox` with Waiting, Mine, With AI and All, and the count in the menu; `/inbox/[id]` with live messages, the reply, the internal note, taking over, resolve, spam, linking or making a customer, "New order" and "New lead" filled from the conversation, drafts on the device, and the keys J, T and R. Open: the sources and steps behind the AI badge come with PILOT-B3 (`aiRuns`); the next visit is read from the orders of the customer, and leads of a customer only as the lead of the conversation, because the API filters neither by customer · **Needs:** MVP-I5

**Read first:** [conversation workflow](../../state-machines.md#conversation), [PILOT-B1](backend.md#pilot-b1-conversations); wireframe [inbox](../../wireframes/inbox.svg)

**Build:** `/inbox`, `/inbox/[id]`; components SplitView, Tabs, MessageList, Composer, DescriptionList
Operations: `conversations`, `conversation`, `messages`, `conversationAccept`, `messageSend`, `messageAddInternal`, `conversationReturnToAi`, `conversationResolve`, `conversationSpam`, `conversationLinkCustomer`, `conversationUpdated`, `messageAdded`, `customers`, `aiRuns`

**Behaviour**
- The views are Waiting, Mine, With AI and All. "Waiting" opens first, with the longest waiting on top, loaded with `sort: OLDEST_FIRST`. The menu shows the number of waiting conversations. It changes without a page load: the inbox counts again on a live change, and the bell every 30 seconds; the menu, the tab of the inbox and the title of the browser tab show the same newest number (#164).
- Opening one shows messages, the customer and the AI's summary. The customer part shows the next visit, the balance, leads, orders, and other conversations of the same customer.
- Messages of AI have a badge. It opens the sources and the steps of the answer.
- Writing into a conversation that AI handles first asks to take over. The text stays in the field.
- It can be returned to AI or marked as resolved. Returning is disabled with the reason if AI is off or the customer writes by SMS or email. Whether AI answers now comes from `Tenant.aiAnswersNow`, the check of the server guard (review of #686).
- New messages appear live. If the person has scrolled up, a button shows the number of new ones.
- A visitor without a customer can be linked to one, or a new customer is filled in with the name, phone and email of the visitor.
- "New order" and "New lead" open the form with the customer and the summary. The new lead belongs to the conversation; a conversation has at most one lead, and once it has one the panel links to it instead of offering "New lead".
- Each message shows its way, such as chat or SMS, and whether it was sent, delivered or failed, with the reason.
- Spam asks first, and says that later messages of this sender are refused.

**Decided**
- Taking over stops the AI at once. An answer it was writing is dropped, also in the window of the visitor.
- An internal note looks different from a message and cannot be sent by mistake. It has its own field with another color, and Enter only adds a line there.
- If a colleague has the conversation, the field is closed and shows who it is, with the button "Take over from Ben".
- The text in the field is kept on this device for each conversation until it is sent.
- Enter sends a message, and Shift with Enter adds a line. On a phone only the button sends.

**Not here:** Suggested replies (v1.0), starting a conversation, rating, WhatsApp and Facebook (later).

**Done when**
1. Two people cannot answer the same conversation without noticing.
2. A message of a visitor is in the open inbox within 2 seconds.
3. An internal note cannot reach the customer through any key or button of the message field.
4. All actions work with the keyboard alone.

## PILOT-F3 AI settings and knowledge

As an owner, I tell the AI how to talk and what it may use.

**Status:** Closed on 2026-12-23 at the end of development, partly built. `/settings/knowledge` is built on the real operations of PILOT-B2 and tested against the mock: the audience is chosen before the upload, each document shows whether it is being read, is ready or failed with how to fix the file, "Read again", withdrawing after a question, and "Try a question" as a customer or as staff. Files go through `uploadCreate` and the file store, as other uploads. `/settings/assistant/website` is built on `channels` and `widgetSave`: allowed websites, greeting, main color, the code for the website with Copy, and whether the chat was seen on a website in the last 24 hours. `/settings/assistant` is built on `aiAgents` and `aiAgentSave` (#406): AI on or off in one click without a question, with the number of running conversations that go to people, and the name, tone, hours (Always, When we are open, When we are closed, own times with ScheduleField) and instructions of at most 2,000 characters. Open: on `/settings/assistant` the list before the first switch-on (#408), the test chat (#410) and the numbers of 7 days (#411); done when 2 is by hand · **Needs:** MVP-I5

**Read first:** [PILOT-B2](backend.md#pilot-b2-knowledge), [PILOT-B3](backend.md#pilot-b3-ai-assistant); wireframes [assistant](../../wireframes/agent-settings.svg), [knowledge](../../wireframes/knowledge.svg)

**Build:** `/settings/assistant`, `/settings/knowledge`; components ScheduleField, KpiCard, FileUpload, MessageList
Operations: `aiAgents`, `aiAgentSave`, `aiAgentTry`, `aiRuns`, `aiResults`, `conversations`, `channels`, `widgetSave`, `knowledgeUpload`, `knowledgeDocuments`, `knowledgeWithdraw`, `knowledgeRetry`, `knowledgeSearch`, `uploadCreate`, `catalogItems`, `catalogItemSave`

**Behaviour**
- Settings: name, tone, hours, instructions, on or off, allowed websites, greeting, main color, and the code for the website.
- The hours are "Always", "When we are open", "When we are closed", or own times.
- Before AI is switched on for the first time, a list shows what is missing: services with prices, for each service whether work is at the customer or at the location, opening hours, and one document or instruction. It can be switched on without them, after a warning.
- The code for the website has a button to copy it, and a check that tells if the widget was seen on the website in the last 24 hours.
- Documents are uploaded for customers or for staff only. The choice comes before the upload.
- The page shows whether a document is being read, ready or failed, and why. Each error of PILOT-B2 has a text that says how to fix the file.
- "Try a question" shows the passages that are found, as a customer or as staff.
- The audience of a document cannot be changed. A wrong one is withdrawn and uploaded again.
- A test chat tries the settings without creating real bookings. It uses what is in the form, also before saving.
- The page shows the number of conversations of the last 7 days, and how many AI solved alone, from `aiResults`.

**Decided**
- The test chat uses the saved prices and free times but books nothing. Its card says "Test" in place of the button.
- One AI assistant per company.
- Turning AI off does not ask. Running conversations go to people, and the page says how many there are.
- Instructions have at most 2,000 characters.
- The website chat has its own page, `/settings/assistant/website` ("Website chat" under Settings), because it needs only PILOT-B1. The assistant page links to it when it is built. Decided by team in owner's absence, owner may revisit.
- The allowed websites are typed one per line; the page refuses a line that is not `https://…` before sending, and the server checks again.

**Not here:** Several assistants, own tools of companies (later), cost and model.

**Done when**
1. An owner can turn AI off in one click from this page.
2. An owner without help uploads a price list, sees in the test chat that prices come from the services, and puts the code on a website. Tested by hand with three people.

## PILOT-F4 Quotes

As an owner, I send a price offer and see the answer.

**Status:** Done on 2026-12-23, with the fakes. Built: the list by view with the days left (#477), the draft editor with live totals, saving 1 second after a change with the time shown, and the question before overwriting from another window (#479, #617; done when 2), start from a customer, review, send, revise and withdraw (#501), and `/settings/brand` (#423); the page of a quote link `/q/[token]` on the host of the company with PortalShell, reading, accepting with the typed name and declining with a reason as plain forms that work without JavaScript, the download of the document and what happens next, its stories and the mock of the portal (#424, done when 3); the ends of a quote and the way on (#425, done when 1): a declined, expired or withdrawn quote shows the phone of the company, an accepted quote leads to its order with "Plan visit", a quote starts from a lead of a customer and sending it moves the lead to "Quoted", and the link of a sent quote can be copied; the approval (#421): a quote that waits names who can approve it, an approver approves and sends it or sends it back with a comment that its author reads, nobody approves their own quote; "Accepted by phone" records the acceptance with a note; each revision links to what the customer sees at its link. Nothing more is open in this story · **Needs:** MVP-I5

**Read first:** [PILOT-B4](backend.md#pilot-b4-quotes), [quote workflow](../../state-machines.md#quote); wireframes [quotes](../../wireframes/quotes.svg), [quote](../../wireframes/quote-editor.svg), [customer view](../../wireframes/quote-public.svg), [brand](../../wireframes/branding.svg)

**Build:** `/quotes`, `/quotes/[id]`, `/settings/brand`; portal `/q/[token]` and `src/app/portal`; components PortalShell, DocumentPreview. A mock of the portal schema
Operations: `quotes`, `quote`, `quoteSave`, `quoteSubmit`, `quoteApprove`, `quoteReject`, `quoteRevise`, `quoteWithdraw`, `quoteAccept`, `approvals`, `pricing`, `branding`, `brandingSave`, `uploadCreate`, `history`; portal `company`, `quoteByToken`, `quoteAcceptByToken`, `quoteDeclineByToken`

**Behaviour**
- The list has the views Open, To approve, Accepted, Ended and All. It shows the days left.
- Lines with live totals. Drafts save themselves, 1 second after a change, and show the time of the last save.
- After sending, a quote is read-only. A change creates a new revision. The page shows all revisions, and what the customer sees at each link.
- A discount above the limit goes to approval, and the page says to whom. The author sees the comment after a rejection.
- Before sending, the page shows the final document, the address, and the last day.
- The page shows when the quote was sent, first opened, and answered.
- A quote starts from a lead or a customer. A lead with a sent quote is in the stage "Quoted".
- An accepted quote leads to its order, with "Plan visit" as the main button.
- "Accepted by phone" records the answer with a note.
- The customer opens it from a link without signing in, and accepts or declines. Declining can have a reason.
- After accepting, the customer sees what happens next, and can download the document.
- An expired, replaced, withdrawn or declined quote says so. A replaced one links to the new one. The others show the phone number of the company.

**Decided**
- Quotes use the same line editor as orders.
- The customer signs by typing their name. There is no drawn signature. The text above the button says what the name means.
- The link can be copied for a message of one's own.
- The portal uses the name, logo and color of the company. Text on the color becomes dark if the contrast with white is too low.

**Not here:** Templates for quotes, optional lines.

**Done when**
1. A quote goes from draft to accepted on a phone, and every end (declined, expired, replaced, withdrawn) explains itself to the customer.
2. Two windows with the same draft do not overwrite each other without a question.
3. The page for the customer works without JavaScript for reading and accepting.

## PILOT-F5 Online payments

As an owner, I let customers pay by card and correct mistakes.

**Status:** Closed on 2026-12-23 at the end of development, partly built. Built: the dialogs for a refund with "Does the customer still owe this amount?", a credit note and "Will not be paid", with their mock (#645), and refunds, credit notes and the credit of the customer on the pages of invoices and customers (#661). Not built: connecting Stripe, the payment link and the page where the customer pays, which need the Stripe account of the owner, and the rest of the story · **Needs:** F4

**Read first:** [PILOT-B5](backend.md#pilot-b5-card-payments), [payment workflow](../../state-machines.md#payment); wireframes [Stripe](../../wireframes/stripe-connect.svg), [refund](../../wireframes/refund.svg), [credit note](../../wireframes/credit-note.svg), [deposit](../../wireframes/deposit.svg), [invoice for the customer](../../wireframes/invoice-public.svg), [payments](../../wireframes/payments.svg)

**Build:** `/settings/payments`, more on `/invoices/[id]`, `/orders/[id]` and `/payments`; portal `/i/[token]`
Operations: `stripeConnect`, `integrationConnections`, `paymentCancel`, `paymentRefund`, `paymentAllocate`, `creditNoteIssue`, `invoiceWriteOff`, `invoiceSave`, `invoiceIssue`, `invoiceVoid`; portal `invoiceByToken`, `checkoutStartByToken`

**Behaviour**
- Connecting Stripe shows what is still missing, in the order in which Stripe asks for it, with a button that continues there.
- Every open invoice has a payment link. It is in the email, and can be copied and shown as a QR code for a customer who stands next to the specialist.
- The customer sees the invoice, the balance and one button. After paying, the page says that the payment is being confirmed, and changes by itself when it is. After 30 seconds it says that a receipt will follow by email, and that the customer does not need to pay again.
- Refunds ask for amount and reason. Credit notes and deposits are made from the invoice. A deposit can also be asked for from the order, as an amount or a percentage of the total.
- If the customer has credit, an open invoice offers to use it.
- An order with an open deposit says that it can be confirmed after the payment, and links to the invoice.
- A disputed payment is shown with what to do: the reason, the last day for an answer, and a link to Stripe.
- "Will not be paid" ends an invoice, with a reason. It is in the menu and asks first.
- The list of payments has the tabs Payments, Refunds and Disputes.

**Decided**
- Card data is entered only on Stripe's page.
- A refund always asks whether the invoice gets smaller. The question is "Does the customer still owe this amount?", with both results shown in numbers.
- The payment link is hidden, not disabled, while Stripe is not connected.

**Not here:** Card reader on the phone, cash report (later), a part payment by card.

**Done when**
1. Each state of a card payment has its own understandable text, on the staff page and for the customer.
2. Going back from Stripe's page without paying leads to the same invoice, which can be paid again.
3. A person from finance makes a refund with and one without a credit note, and can say before the last click what the customer owes afterwards. Tested by hand.

## PILOT-F6 Customer portal

As a customer, I handle everything about my visits myself.

**Status:** Not started; closed on 2026-12-23 at the end of development · **Needs:** F1 for the chat, F4, F5

**Read first:** [PILOT-B7](backend.md#pilot-b7-customer-access), [portal schema](../../api/graphql/portal.graphql); wireframes [sign in](../../wireframes/customer-sign-in.svg), [code](../../wireframes/portal-code.svg), [home](../../wireframes/portal-home.svg), [booking](../../wireframes/portal-booking.svg), [visit](../../wireframes/portal-visit.svg), [link from the email](../../wireframes/portal-sign-in-link.svg), [orders](../../wireframes/portal-orders.svg), [chat](../../wireframes/portal-chat.svg), [profile](../../wireframes/portal-profile.svg)

**Build:** portal `/sign-in`, `/sign-in/[token]`, `/`, `/book`, `/orders`, `/orders/[id]`, `/v/[token]`, `/chat`, `/profile`; components Steps, CodeField, AddressField
Operations: all portal operations of PILOT-B4, B5 and B7; REST `/auth/magic-link`, `/auth/magic-link/confirm`, `/auth/sign-out`, `/widget/verification`, `/widget/verification/confirm`

**Behaviour**
- It carries the company's name, logo and color.
- Sign-in by a link or a code in an email. No password needed. The page with the field for the code stays open and accepts the code pasted as a whole. The link opens `/sign-in/[token]` with one button, "Sign in".
- Book, see visits, reschedule, cancel, accept a quote, pay, chat.
- The first page shows the next visit, then what needs an answer: quotes and invoices. Then "Book a service" and the latest orders.
- Booking has the steps service, time, details and confirmation. It starts without sign-in. The code is asked for in the last step, on the same page.
- The choice stays when the page is loaded again or left for the email. If the time is gone, the nearest free times are shown, and everything else stays.
- For an address outside the served area, the page says so before the choice of a time, and shows the phone number.
- Before cancelling, it says whether there is a fee, and how much. If the company decides, it says that the visit stays until the company answers.
- Late moving shows why it is not possible, with the phone number.
- Moving a visit loads its free times with `visitSlotsByToken` and the token of the link, or with `visitSlots` and the id of the visit after a sign-in. Moving with the link replaces the token in the address with the new one from the answer.
- A link from a message opens the visit at once, without sign-in.
- The profile has name, phone, language and addresses.

**Decided**
- The portal is at `{slug}.<platform>` and shares no session with the staff pages.
- It uses only the portal schema.
- The start page without sign-in shows the company, "Book a service" and "Sign in".
- If the company has no service with a price, the booking is not offered, and the chat or the phone number is shown instead.
- Pages are not listed by search engines.
- In the chat, the card of a booking offers "Send me a code" next to the phone or email, as in [PILOT-B8](backend.md#pilot-b8-sms-and-email). The booking works without it.

**Not here:** Own domain of the company, mobile app (later), photos, passwords.

**Done when**
1. A new customer books on a phone in under two minutes, the code included. Tested by hand with five people.
2. Viewing a visit, a quote and an invoice works without JavaScript.
3. The main content of each page appears within 2.5 seconds on a mid-range phone with a 4G connection.

## PILOT-F7 Dashboard, import and messages

As an owner, I start with my existing customers and see how the month goes.

**Status:** Closed on 2026-12-23 at the end of development, partly built. The first screen is built block by block in the slices of #383, listed in the [queue](queue.md); the third wave has orders by status (D24), live blocks (D26), team today (D22) and customers (D23); its final pass (D27) adds phone stories of Orders, Team today and Customers, and the gate checks the live header, the choice of location and the third-wave blocks of each role. Merge on the customer page (#559, #435): both customers side by side, Swap, a refusal of the server shown in the dialog, the stories of the dialog and the phone of 390 px; only a person with `customer.manage` for all customers is offered it. Open: the slices that the queue lists as free, the import pages and the messages; the consents and the sent messages of #435 wait for PILOT-B8 · **Needs:** MVP-I5

**Read first:** [PILOT-B8](backend.md#pilot-b8-sms-and-email), [PILOT-B9](backend.md#pilot-b9-import-and-clean-records); wireframes [dashboard](../../wireframes/owner-dashboard.svg), [import](../../wireframes/customer-import.svg), [merge](../../wireframes/customer-merge.svg), [channels](../../wireframes/channels.svg)

**Build:** `/`, `/customers/import`, `/settings/channels`, more on `/customers/[id]`; the query `ownerDashboard` in `src/modules/reports`; components KpiCard, Steps
Operations: `ownerDashboard`, `customerImport`, `importJob`, `customerMerge`, `channels`, `smsNumberRequest`, `emailChannelSave`, `consents`, `consentSet`, `customerMessages`, `settings`, `tenantSettingSet`, `invoiceRemind`

**Behaviour**

*Dashboard*
- The dashboard shows revenue, active orders, new leads and unpaid invoices. Each number opens its list, with the same period and location. New leads are always those of all locations, and the number says so when a location is chosen.

| Number | Meaning |
|---|---|
| Revenue | Payments received in the period, less what was refunded of them. The change compares it with the period of the same length before |
| Active orders | Orders that are confirmed, in progress or on hold, now |
| New leads | Leads created in the period |
| Unpaid | Balance of all open invoices, now. The overdue part is shown below |

- "Needs attention" lists conversations that wait, accepted quotes without a visit, orders on hold for more than 3 days, visits that no longer fit, overdue invoices and disputes, at most 10. Each entry says its reason and since when.
- A person sees only the numbers whose list they may open. The dashboard replaces the start page after the setup is closed. It also keeps today's visits.

*Import*
- Import: choose a file, match columns, preview, run, see refused rows.
- Columns with known names are matched by themselves, in English and Spanish. The preview shows 20 rows as they will be saved, with the errors marked.
- The page shows the progress and can be left. At the end it shows imported, known and refused rows, with the report to download. A corrected report can be uploaded again as it is.

*Customers*
- "Merge" shows both customers side by side, with what moves and which values stay. It says that this cannot be undone.
- The customer page shows for SMS and email whether messages are allowed, since when, and how the customer agreed. An address that came back is marked.
- The pages of a customer, order and invoice show the messages that were sent, and "not reached" with the reason.

*Messages*
- Settings for reminders and for the company's phone number and mailbox.
- The number shows where the registration with the carriers stands and what is missing. Until then the page says that messages go by email.
- Reminders can be switched off, separately for visits and invoices. The page shows each message with example data in both languages.
- "Customer messages" above them has two switches: emails and texts to customers (`messages.send`, PILOT-B8) and receipts of payments (`receipts.send`, PILOT-B5). Both are off by default, and each says that turning it on reaches real customers. Only the owner switches them; others read whether each is on. A switch shows only when the server has its setting.

**Decided**
- Numbers on the dashboard come from the same queries as the lists they open.
- Revenue counts payments by the time they were recorded, as the Payments list filters them. A partially refunded payment counts in full until refunds exist; then the refunded part is subtracted.
- The numbers of money are in the currency of the company. A company has one currency; payments and invoices in another are not converted.
- Revenue and New leads show the change against the same number of days right before, as an arrow with a word, and a sparkline of the last 8 weeks, Monday to Sunday in the company's time zone; the last week ends on the last day of the period. Each week is read with the query of the list, and a table below the cards shows the same numbers.
- Active orders and Unpaid are states, not flows, so they have no sparkline and no change: their history is not stored, and reading it back from the history of each order and invoice is not cheap.
- "Visits this week" counts the visits of each day from Monday to Sunday, as the calendar's week, in the time zone of the company, each with the count of that day's list in the range of the person. A bar opens the calendar on its day.
- "Leads by stage" shows the stages of the first pipeline in their order, each counted as the leads page shows that stage as a list: the board's statuses, so disqualified leads are left out. A row opens that list; the share is of the leads on the board.
- "Cash this week" sums the open balance of the invoices due each day from Monday to Sunday of this week, in the time zone of the chosen location (of the company without one), each day as the list `invoices(status: OPEN, PARTIALLY_PAID, due: that day)`; an invoice falls on its due day in the zone of its location. A bar opens that list. The overdue sum shows under the bars only when there is one, and opens the overdue invoices (#527; decided by team in owner's absence, owner may revisit).
- "Last 30 days" counts the leads created in the last 30 days to today, in the company's time zone and of all locations and pipelines, as the leads list counts them: all created, those with a quote that was sent (even if it was declined later, read from the quotes' sent time, so it needs quote.read and the bar is left out without it), and those won. A bar opens that list; shares are of the created ones, "-" without leads (#526; decided by team in owner's absence, owner may revisit).
- The first screen has a choice of period (This week, This month, Last 30 days, This quarter, each to today in the company's time zone) and of location, for those with report.read. The address keeps it, and a cookie of the member keeps the last one for a visit without it. Only the person's own locations are offered, a member with one sees no location choice, and `ownerDashboard` refuses another location with FORBIDDEN. The period sets the numbers, their 8 weeks and the list New leads opens; the location sets every block that takes one, visits and recent payments included. "Last 30 days" and "Cash this week" keep their own named periods (#550; decided by team in owner's absence, owner may revisit).
- The first screen is live: Waiting and Needs attention follow `conversationUpdated`, Today follows `scheduleChanged` of the chosen location, and My tasks follows `notificationReceived`, each only for those who may open the block. An event loads the blocks again from their own queries after 300 ms, so a burst gives one load and a number still equals its list. The header says "Updated 12:04" with Refresh, and "Not live" while a connection is lost; the blocks keep their data meanwhile (#551; decided by team in owner's absence, owner may revisit).
- The import accepts CSV files of up to 10,000 rows.
- The preview is made in the browser. The server checks each row again.
- The times of the reminders are fixed in the pilot.
- Turning customer messages on is the owner's decision, as closing the company is, so the switches need `tenant.close`, not `tenant.manage`. Both stay off until Eugene decides.

**Not here:** Charts, reports with periods and export (v1.0), own texts for messages.

**Done when**
1. An owner imports 1,000 customers without help, with every refused row explained.
2. For each number a test compares it with the sum or count of the list that it opens.
3. A file from Excel and one from Google Sheets, with accents and commas in the cells, are read correctly.

## PILOT-F8 Planning in the office

As an owner, I tell the system who can do what and when, so that it offers only times we can keep.

**Status:** Closed on 2026-12-23 at the end of development, partly built. Built: the shifts week with adding, copying and deleting shifts (#452, #608); the skills of an employee and of a service, and where a service is done (#453, #612); the postal codes of a location (#454, #626); keyboard moves in the calendar (#727); hold, release and "Open again" on the order page, with the mock of `orderHold`, `orderRelease` and `orderRework` (#457, #606, #613). Not built: the marks of the calendar (#455) and choosing a time with refused moves (#456) · **Needs:** MVP-I5

**Read first:** [PILOT-B6](backend.md#pilot-b6-scheduling-in-real-life); wireframes [shifts](../../wireframes/shifts.svg), [hold](../../wireframes/order-hold.svg), [booking rules](../../wireframes/booking-rules.svg), [calendar](../../wireframes/calendar.svg)

**Build:** `/team/shifts`, `/settings/booking`, more on `/calendar`, `/services/[id]`, `/team/employees`, `/settings/locations` and `/orders/[id]`; component Timeline
Operations: `shifts`, `shiftSave`, `shiftDelete`, `skills`, `skillSave`, `employeeSkillsSet`, `catalogItemSave`, `serviceAreas`, `serviceAreaSave`, `settings`, `tenantSettingSet`, `orderHold`, `orderRelease`, `orderRework`, `orderCustomerCancel`, `slots`

**Behaviour**
- The shifts page shows one week, with a row per employee. A week without shifts says that the opening hours count.
- A shift is added with two clicks, and can be copied to other days. "Copy last week" fills the week, skips days with time off, and lists what was skipped.
- Skills are chosen at the employee and at the service, and can be created there.
- A service says whether work is at the customer or at the location.
- The postal codes of a location are pasted as a list. Wrong ones are marked.
- The calendar marks free days, shifts and time to travel. It marks visits that no longer fit, with the reason.
- A refused move names the reason: the missing skill, or the minutes to travel.
- Choosing a time for a new order shows the employees who can do it, or the team that must come together, and the time to travel.
- An order can be put on hold with a reason. The page first lists the visits that will be cancelled. A completed order offers "Open again".
- The rule for late cancelling has three choices, each with an example sentence that the customer will read.
- Cancelling an order in the office asks whether to charge the fee, if it is late and the rule has one.

**Decided**
- HR and the office see the shifts. Only those with `shift.manage` change them.
- Copying a week calls `shiftSave` once for each shift. If one is refused, the others stay, and the page names the refused one.

**Not here:** Templates, publishing and exchange of shifts, map (later).

**Done when**
1. A week for 10 employees is planned in 3 minutes. Tested by hand.
2. Each reason in the calendar is shown at a visit that really has it.
3. Every move with the mouse can also be made with the keyboard.

## PILOT-F9 Tasks, notifications and search

As a member of the team, I see what waits for me and find every record.

**Status:** Closed on 2026-12-23 at the end of development, partly built. Built: the search in the top bar with the last 5 opened records (done when 1); the bell in the top bar with the number of unread notices, its list with "Show more", opening a notice marks it as read and leads to its record; the message and the optional sound for a conversation that starts to wait, and the number that waits in the title of the tab; `/me/notifications` with a switch for each topic on the page and by email, saved at once; the mock of the notifications. Tasks: `/tasks` with Mine, All and Done, late ones on top, finishing that can be undone for 5 seconds, opening again, and the form with title, person and due time; the open tasks of a lead, customer, order and invoice with a new task for the record; the mock of the tasks. Open: the tasks of quotes (with PILOT-F4), ActivityFeed; tasks of the person whose record they may not read are not changed or opened again until #225 is decided; the bell asks every 30 seconds until `notificationReceived` is built in PILOT-B10 · **Needs:** MVP-I5

**Read first:** [PILOT-B10](backend.md#pilot-b10-tasks-notifications-and-search); wireframes [tasks](../../wireframes/tasks.svg), [notifications](../../wireframes/notification-settings.svg), [bell](../../wireframes/notification-list.svg), [search](../../wireframes/search.svg)

**Build:** `/tasks`, `/me/notifications`, the bell and the search in the top bar; component ActivityFeed
Operations: `notifications`, `notificationRead`, `notificationReceived`, `notificationPreferences`, `notificationPreferenceSet`, `tasks`, `taskSave`, `taskComplete`, `search`

**Behaviour**
- The bell shows the number of unread notifications. Opening one marks it as read and leads to its record.
- A waiting conversation also shows a message on the page for members who answer customers. The title of the browser tab shows the number that waits.
- Tasks have the views Mine, All and Done. Late ones are on top. Finishing can be undone for 5 seconds.
- A lead, customer, order, quote and invoice show their open tasks, and can get a new one.
- The search opens with `Ctrl K` or `⌘ K`. It shows records by kind, and pages by name. On a phone it fills the screen.
- Each switch on the page of notifications saves at once.

**Decided**
- The search keeps the last 5 opened records on this device and deletes them at sign-out.
- A sound can be switched on for waiting conversations. At the start it is off.

**Not here:** Notifications of the operating system, calendar of tasks (later).

**Done when**
1. From any page, a customer is found by the last 4 digits of the phone number and opened with the keyboard alone.
2. A notification for a record that the person may no longer see opens the page "not found", without naming the record.

## PILOT-F10 Demo

As a visitor of our website, I open the demo with one click and see what the product does.

**Status:** Closed on 2026-12-23 at the end of development, partly built. Built (#585): `/demo` with "Look as the owner" and "Look as the specialist", the question before a real login is signed out, the page after the end of a demo session and while the demo is switched off, the link "Try the demo" on the sign-in page while the demo is on, and the demo session of the mock with the demo company `demo` and its two demo logins. A page of the demo company that asks for sign-in opens `/demo` with "The demo has ended", because only demo logins are its members. Built (#586): DemoBanner with "Create your company" and "Leave the demo" in the shell when `Tenant.isDemo`; `useReadOnly` and its reason also for the demo, so ActionButton and Form are disabled with "Changes are switched off in the demo."; forms of the demo can be filled in; dragging on Board and Calendar moves nothing and says why; the mock refuses every change in the demo company with `READ_ONLY` and `demo`, and gives it the example records of alpha; the walk of every staff page in `e2e/demo-read-only.spec.ts`. Open: "Show me around" with the tour (PILOT-F11); the link on the marketing page (#589) · **Needs:** MVP-I5

**Read first:** [PILOT-B11](backend.md#pilot-b11-public-demo), [showing what is allowed](../../ui/README.md#showing-what-is-allowed); wireframes [demo start](../../wireframes/demo-start.svg), [demo](../../wireframes/demo.svg)

**Build:** `/demo` on `app.<platform>`; the banner of the demo in the shell; the read-only state of all staff pages; the link "Try the demo" on the marketing page; component DemoBanner. The mock gets a demo session and the answer `READ_ONLY` with `demo`
Operations: REST `/auth/demo`, `/auth/sign-out`; `tenant`, `account`

**Behaviour**
- The marketing page and the sign-in page have the link "Try the demo".
- `/demo` says in two sentences that the company and its data are invented, and that nothing can be changed. It offers "Look as the owner" and "Look as the specialist", each with one sentence. The check box "Show me around" is on at the start.
- The button starts the session and opens the first page of the role: the dashboard for the owner, `/work` for the specialist. With "Show me around", the tour of PILOT-F11 starts there.
- A banner on every page of the demo says that the data is invented and changes are switched off. It has "Show me around", "Create your company" and "Leave the demo".
- "Create your company" and "Leave the demo" end the demo session. The first opens `/account/sign-up`, the second the marketing page.
- Every button and form that changes data stays visible and is disabled, with the reason "Changes are switched off in the demo." Forms open and can be filled in, so the visitor sees them. Their button to save is disabled.
- Dragging on the board and in the calendar moves nothing. A message says that moving is switched off in the demo.
- If the browser has a session of a real login, `/demo` says so and offers to sign out first. The choice of the role stays.
- When the 4 hours are over, the page says that the demo has ended and offers to start it again.
- If the demo is switched off, `/demo` says that it is not available now and links to the sign-up.

**Decided**
- The demo uses the rule "Tenant is read-only" of the [UI guide](../../ui/README.md#showing-what-is-allowed), with the reason of the demo. `Tenant.isDemo` decides it. V1-F1 uses the same mechanism for companies in read-only.
- Buttons are disabled, not hidden, because the demo shows what the product can do.
- The pages are the real staff pages. `/demo` is the only page of its own.
- The demo sets no cookie except the session, and no tracking.

**Not here:** Changes in the demo, the portal of the demo company, other roles.

**Done when**
1. A test opens every staff page with a demo session against the mock, and finds no enabled button or form that changes data. A page of a later story is tested without a change of the test.
2. The demo opens from the marketing page in at most two clicks, on a phone and on a desktop.
3. With a real session in the browser, starting the demo never signs the person out without a question.

## PILOT-F11 Guided tour

As a visitor of the demo, I follow a short tour and understand what the product does for my company.

**Status:** Closed on 2026-12-23 at the end of development, partly built. Built (#587): the component Tour in `src/ui` on Radix Popover, with its stories at 320 and 1280 px. Built: the steps of both tours in `src/app/demo/tours.ts` with their texts, the `data-tour` attributes of `src/app/demo/tour-targets.ts` on the pages, the query `demoRecords` for the ids of the records, the tour in the shell of the demo, "Show me around", "Take the phone tour" and "Take the office tour", and `e2e/demo-tour.spec.ts` (done when 1 and 2 with the mock). Left out until their pages are on main: office step 7 `/team/shifts` (PILOT-F8) and step 11 `/settings/assistant` (PILOT-F3). The texts of steps 2, 8 and 9 do not speak of AI sources, card payments, refunds or disputes yet, because B3 and B5 are not in the demo. Open: steps 7 and 11, those texts, and done when 3 · **Needs:** F10, F2, F4, F5, F7, F8, F9

**Read first:** [PILOT-F10](#pilot-f10-demo), `DEMO_RECORDS` in [PILOT-B11](backend.md#pilot-b11-public-demo); wireframes [tour](../../wireframes/tour.svg), [tour on a phone](../../wireframes/tour-phone.svg)

**Build:** component Tour in `src/ui`; the steps of both tours in `src/app/demo/tours.ts`; the attribute `data-tour` on the elements of the steps
Operations: none of its own. The pages of the steps load their data.

**Behaviour**
- There are two tours. The office tour is for the owner, the phone tour for the specialist.

| Office tour | Page | Shows |
|---|---|---|
| 1 | `/` | Numbers of the month and "Needs attention" |
| 2 | `/inbox/[id]`, a conversation of `DEMO_RECORDS` | An answer of AI with its sources, and a handover to a person |
| 3 | `/leads` | The stages, and a lead that came from the chat |
| 4 | `/quotes/[id]`, Q-208 | Lines, a discount that waits for approval, and the link for the customer |
| 5 | `/orders/[id]`, SO-512 | The next step as the main button, the visits and the money |
| 6 | `/calendar` | Visits for each employee, time off and time to travel |
| 7 | `/team/shifts` | Shifts and skills decide the free times |
| 8 | `/invoices/[id]`, INV-1104 | The issued invoice, its payment link and a card payment |
| 9 | `/payments` | Cash, card, refund and dispute |
| 10 | `/customers/[id]`, Maria Perez | One history of leads, orders, messages and payments |
| 11 | `/settings/assistant` | Tone and hours of AI, and the test chat |
| 12 | The page where the tour ends | What was shown, "Create your company" and "Take the phone tour" |

| Phone tour | Page | Shows |
|---|---|---|
| 1 | `/work` | The visits of today |
| 2 | `/work/[id]` | One large button for the next step |
| 3 | `/work/[id]` | Steps wait without a connection and are sent later |
| 4 | `/work/[id]` | Photos and cash during the visit |
| 5 | The page where the tour ends | "Create your company" and "Take the office tour" |

- A step shows a box next to its element, with a title, 1 to 3 sentences, its number, such as "4 of 12", and "Back", "Next" and "End tour". The rest of the page is darker, and the element stays visible.
- "Next" opens the page of the step and waits up to 5 seconds for its element. Without the element the box appears in the middle of the page, and the tour goes on.
- The visitor can use the page during the tour. On another page the box becomes small and offers "Continue the tour".
- After a reload the tour continues at the same step. "Show me around" in the banner starts it again at step 1.
- "Take the phone tour" and "Take the office tour" start a demo session of the other role through `/auth/demo`, and start its tour.
- On a phone the box is a sheet at the bottom of the screen, and the page scrolls to the element.
- The texts are in the message files, under `tour`.

**Decided**
- Own component on Radix Popover, no library for tours.
- Steps open records only through the ids that the query `demoRecords` gives. The ids differ in each copy of the demo company, so the query finds the records of `DEMO_RECORDS` by their numbers in the current copy.
- The tour starts when `/demo` opens the role. The owner gets the office tour, a person without `report.read` with `work.perform` the phone tour.
- A step finds its element by `data-tour`, never by class or text, so a change of the look does not break the tour.
- The current step is kept in the session storage of the browser.
- Focus moves into the box when it opens. Escape ends the tour. Screen readers announce each step. With reduced motion there is no animation.
- In the pilot the tour runs only in the demo. The component does not know about the demo, so V1-F6 can use it for help in real companies.

**Not here:** Tours in real companies, video, measuring the tour.

**Done when**
1. A test walks both tours with the demo data of the mock and finds the element of every step. A missing `data-tour` fails the test with the number of the step.
2. Both tours work with the keyboard alone, at 320 and 1280 px, and axe finds no errors.
3. Five people who have never seen the product take the office tour without help, and then say what the product does. Tested by hand.
