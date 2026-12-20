# MVP: Frontend

The screens a company needs to run its work with its team: from a request to a paid invoice.

Start with the [milestones page](../README.md): order, decisions for all stories, commands, terms.

**For all stories**
- Rules for layout, data, errors, forms and access are in the [UI guide](../../ui/README.md). Components are in [components](../../ui/components.md).
- Build against the mock server of [MVP-I1](integration.md#mvp-i1-one-contract). If it is not ready, use fixtures with the generated types.
- Pages are in `src/app`, components in `src/ui`. Texts are in `src/messages/en.json`, with keys by page.
- Wireframes fix content and order, not the look. They show the finished product: leave out what the story does not name.
- The wireframe of each page is in the table [screens](#screens). The menu in the wireframes is the one of the finished product. The menu of the MVP is in MVP-F1.
- Every answer with a code and a reason has a text in the message files. The list is in the [API](../../api/README.md#reasons).
- Supported are the last two versions of Chrome, Edge, Firefox and Safari, also on phones.
- A story is done only if it also passes the [screen checklist](../../ui/README.md#screen-checklist).

## Screens

Routes without `/account` follow `/t/{slug}`. The last column names parts of the wireframe that come later. The story decides if a wireframe differs from it.

| Route | Wireframes | Story | Not in the MVP |
|---|---|---|---|
| `/account/sign-up` | [create login](../../wireframes/create-login.svg) | F2 | Google |
| `/account/check-email` | [check email](../../wireframes/check-email.svg) | F2 | — |
| `/account/verify/[token]` | [old link](../../wireframes/link-expired.svg) | F2 | — |
| `/account/sign-in` | [sign in](../../wireframes/sign-in.svg) | F2 | Google |
| `/account/forgot` | [forgot password](../../wireframes/forgot-password.svg) | F2 | — |
| `/account/reset/[token]` | [new password](../../wireframes/password-reset.svg), [old link](../../wireframes/link-expired.svg) | F2 | "Not found in known leaks" |
| `/account/companies` | [companies](../../wireframes/company-switcher.svg) | F2 | Suspended companies |
| `/account/companies/new` | [create company](../../wireframes/sign-up.svg) | F2 | — |
| `/account/me` | [my account](../../wireframes/my-account.svg) | F2 | — |
| `/account/invite/[token]` | [invitation](../../wireframes/accept-invitation.svg), [old link](../../wireframes/link-expired.svg) | F4 | — |
| `/` | [setup](../../wireframes/onboarding.svg), [today](../../wireframes/start-today.svg) | F3 | — |
| `/settings/locations` | [locations](../../wireframes/locations.svg) | F3 | — |
| `/services` | [services](../../wireframes/services.svg) | F3 | — |
| `/services/[id]` | [service](../../wireframes/catalog-item.svg) | F3 | Type, category, tax category, "Needed for this service", list of prices, price check |
| `/settings/tax` | [tax](../../wireframes/tax.svg) | F3 | — |
| `/team/employees` | [employees](../../wireframes/employees.svg) | F1, F3 | — |
| `/team/members` | [members](../../wireframes/members.svg), [invite](../../wireframes/member-invite.svg), [remove](../../wireframes/member-remove.svg) | F4 | Tab "Roles" |
| `/leads` | [leads](../../wireframes/leads.svg) | F5 | Import, choice of pipeline, column "Quoted" |
| `/leads/[id]` | [lead](../../wireframes/lead.svg) | F5 | — |
| `/customers` | [customers](../../wireframes/customers.svg) | F6 | — |
| `/customers/[id]` | [customer](../../wireframes/customer.svg) | F6 | Message, tags, owner, chat |
| `/orders` | [orders](../../wireframes/orders.svg) | F6 | — |
| `/orders/new` | [new order](../../wireframes/order-new.svg) | F6 | — |
| `/orders/[id]` | [order](../../wireframes/order.svg), [cancel](../../wireframes/order-cancel.svg), [plan visit](../../wireframes/plan-visit.svg) | F6 | "Put on hold", column "Fulfilled by" |
| `/calendar` | [calendar](../../wireframes/calendar.svg), [visit](../../wireframes/visit.svg), [phone](../../wireframes/calendar-phone.svg) | F7 | Skills, travel, column "Unassigned" |
| `/team/time-off` | [time off](../../wireframes/time-off.svg) | F7 | — |
| `/work` | [today](../../wireframes/specialist-today.svg) | F8 | Bottom tabs "Chat" and "History" |
| `/work/[id]` | [visit](../../wireframes/specialist-job.svg), [no connection](../../wireframes/work-waiting.svg) | F8 | — |
| `/invoices` | [invoices](../../wireframes/invoices.svg) | F9 | — |
| `/invoices/[id]` | [invoice](../../wireframes/invoice.svg), [issue](../../wireframes/invoice-issue.svg), [record payment](../../wireframes/payment-record.svg) | F9 | Credit note, reminder, payment link, card |
| `/payments` | [payments](../../wireframes/payments.svg) | F9 | Tabs, card payments, note about Stripe |

## MVP-F1 Application shell

As a developer, I have a frame and basic components, so that every next screen is only content.

**Status:** Done 2026-12-16 · **Needs:** B1

**Read first:** [UI guide](../../ui/README.md), [tokens](../../ui/tokens.css), [sample page](../../ui/README.md#sample-page), [reasons](../../api/README.md#reasons); wireframe [employees](../../wireframes/employees.svg)

**Build**
- `src/ui`: tokens, fonts and the components AppShell, AuthShell, PageHeader, Button, Form, TextField, SelectField, Dialog, Drawer, Toast, Callout, Skeleton, EmptyState, DataTable, FilterBar, StatusBadge, ActionButton, ConfirmDialog.
- `src/app/t/[slug]/layout.tsx` and the employees page as the sample.
- Storybook with every component in all its states.
Operations: `me`, `tenant`, `account`, `employees`, `employeeSave`; REST `/auth/sign-out`

**Behaviour**
- The menu shows Dashboard, Calendar, My visits, Leads, Orders, Customers, Services, Invoices, Payments, Team and Settings, each only if the role may open it and the page exists.
- Team contains Employees, Members and Time off. Settings contains Locations and Tax.
- The person's own menu has "My account" and "Sign out".
- The first page after sign-in is "My visits" for a specialist, Invoices for finance, the calendar for HR, and the start page for everyone else.
- The top bar shows the company, a switch between companies if there are several, and the person's own menu.
- Skeletons appear after 200 ms. A failed request offers to try again and shows a reference number.
- If the session has ended, sign-in opens and leads back to the same page. The address to return to must be one of our own pages.

**Decided**
- The dashboard of the MVP is the start page of F3. Numbers come in the pilot.
- `me` is loaded once with the shell. `useCan` reads the permissions from it. The server checks again on every call.
- `ActionButton` and `Form` handle all error codes of the API. Pages do not handle them again.

**Not here:** notifications, global search (pilot), dark theme.

**Done when**
1. The employees page lists, searches, adds and edits with mock data.
2. Storybook shows no accessibility errors.
3. The frame works at 320, 768 and 1280 px and with the keyboard alone.

## MVP-F2 Sign-up and sign-in

As an owner, I create my login and company in two short forms.

**Status:** Done 2026-12-17 · **Needs:** F1

**Read first:** [MVP-B3](backend.md#mvp-b3-sign-up-and-sign-in); wireframes [create login](../../wireframes/create-login.svg), [check email](../../wireframes/check-email.svg), [sign in](../../wireframes/sign-in.svg), [forgot password](../../wireframes/forgot-password.svg), [old link](../../wireframes/link-expired.svg), [my account](../../wireframes/my-account.svg), [create company](../../wireframes/sign-up.svg), [new password](../../wireframes/password-reset.svg), [companies](../../wireframes/company-switcher.svg)

**Build:** `/account/sign-in`, `/account/sign-up`, `/account/check-email`, `/account/verify/[token]`, `/account/forgot`, `/account/reset/[token]`, `/account/companies`, `/account/companies/new`, `/account/me`
Operations: REST `/auth/...`, `account`, `accountSave`, `slugAvailable`, `workspaceCreate`, `passwordChange`, `emailChange`, `sessionEnd`, `sessionsEndOthers`

**Behaviour**
- Sign-up asks for name, email, password and acceptance of the terms. Then it says which mailbox to check, with a button to send the link again after 60 seconds.
- The company form asks for name, address on the platform, industry, country, time zone, currency and the address of the company (street, city, state or region, postal code), which becomes the address of its first location (owner's decision of 2026-12-19, #234). Country and time zone are suggested from the browser.
- If sign-up is closed, the company form also asks for the invitation code. The server tells the page whether the setting `SIGN_UP_CODE` is present, not its value.
- Above the button of the company form a sentence says that the terms also apply to the company, with a link.
- The link from the email opens a page with one button, "Confirm email". The link of a sign-up also asks for the password of that sign-up. The button signs the person in and leads to the company form, or to the invitation they came from.
- If sign-in answers that the email is not confirmed, the page offers to send the link again.
- After too many attempts the page shows the minutes to wait.
- "My account" changes name, email and password and lists the signed-in devices. One device or all others can be signed out. After a change of email it says that the old address is valid until the new one is confirmed.
- The company form says that name, country and currency can later be changed only by our support.
- The address is suggested from the name. 400 ms after typing it shows whether it is free.
- After sign-in: no company leads to the company form, one company opens it, several show the list.
- A used or expired link explains this and offers a new one.

**Decided**
- The text after "forgot password" and after a wrong sign-in is the same for known and unknown emails.
- Password rules are shown before typing, not only after an error.

**Not here:** Google sign-in, second factor (v1.0).

**Done when**
1. Every answer of the API in MVP-B3 has a visible and understandable result.
2. Browser password managers fill and save the forms.

## MVP-F3 Company setup

As an owner, I enter what we need before the first order.

**Status:** In progress. Built and tested automatically 2026-12-17; check 1 of "Done when", by hand with three people, is open, as in [hand tests](hand-tests.md) · **Needs:** F1

**Read first:** [opening hours](backend.md#mvp-b2-companies-are-separate); wireframes [setup](../../wireframes/onboarding.svg), [today](../../wireframes/start-today.svg), [services](../../wireframes/services.svg), [tax](../../wireframes/tax.svg), [locations](../../wireframes/locations.svg), [service](../../wireframes/catalog-item.svg), [employees](../../wireframes/employees.svg)

**Build:** `/t/[slug]` as the start page, `/settings/locations`, `/services`, `/services/[id]`, `/settings/tax`, `/team/employees`
Operations: `onboarding`, `settings`, `tenantSettingSet`, `appointments`, `locations`, `locationSave`, `locationArchive`, `catalogItems`, `catalogItem`, `catalogItemSave`, `catalogItemArchive`, `taxRates`, `taxRateSave`, `employees`, `employeeSave`; components ScheduleField, AddressField, MoneyField

**Behaviour**
- The start page lists four steps: address and opening hours, services, tax, team. Each leads to its page. Done steps are ticked. When all are done, the list can be closed, and the page shows today's visits with buttons for a new order and a new lead.
- Only owner and admin see the steps. Other roles see today's visits at once.
- Opening hours are set per weekday, with several intervals on one day, "closed", and special days. An interval after midnight is refused with the advice to enter it on the next day.
- Changing the time zone of a location shows how two of its next visits will read. The visits do not move.
- A second location can be added. With one location, no other page asks for a location.
- Tax is entered in percent with up to 4 decimals and a first day. The page shows an example, the rates that start later and the earlier rates. Before the first rate starts, there is no current rate.
- A service has a name, duration, unit and price. Duration is entered in hours and minutes, at most 168 hours (a week).
- An employee has a name and position, with or without a login. A last working day can be set. After it the person cannot get new visits.
- "Invite" at an employee without a login opens the invitation of MVP-F4.

**Decided**
- A step is done when the owner has saved it once, also without a change. For services and team it needs one entry besides the owner.
- Closing the list is stored with `tenantSettingSet` under `onboarding.closed`.
- Archived services stay on old orders and cannot be chosen for new ones.
- When all services are archived, the list says so and offers "Show archived services". "Show archived" stays on when a service is opened and closed again (#167).
- `/services/[id]` opens only services; another kind of catalog item is "not found", and the server refuses to save over it (#167).

**Not here:** skills (pilot), categories, bundles, several price lists (v1.0).

**Done when**
1. A person who has never seen the product finishes the setup in 10 minutes without help. Tested by hand with three people.
2. Overlapping intervals are refused at the field.

## MVP-F4 Team and roles

As an owner, I invite my team, and each person sees only their part.

**Status:** Done 2026-12-17 · **Needs:** F1

**Read first:** [MVP-B4](backend.md#mvp-b4-invitations-and-permissions); wireframes [members](../../wireframes/members.svg), [invite](../../wireframes/member-invite.svg), [remove](../../wireframes/member-remove.svg), [invitation](../../wireframes/accept-invitation.svg)

**Build:** `/team/members`, `/account/invite/[token]`
Operations: `members`, `roles`, `memberInvite`, `memberReinvite`, `memberInvitationRevoke`, `memberRoleSet`, `memberSuspend`, `memberRestore`, `memberRemove`, `invitation`, `invitationAccept`, `employees`, `appointments`, `leads`

**Behaviour**
- Inviting asks for email, role and, if wanted, an existing employee. If the company has several locations, it also asks for which ones. Each role has one sentence that explains it.
- Open invitations show their last day and can be sent again or withdrawn.
- Removing a person names their open visits and asks who takes them over. Visits at a time when this person is busy stay, and the page links to them in the calendar.
- If the invited email is already a member or invited, the form says so and links to the person.
- Actions that are not possible for the last owner are disabled and say why.
- The invitation page shows company, role and email. If another login is signed in, it offers to change it.
- A person without a login enters name and password. The email is fixed. A person with a login signs in. Then the company opens.
- A link that no longer works says to ask the company for a new one. It cannot send one itself.

**Decided**
- `useCan(permission)` decides what is shown. Components do not compare names of roles.
- A page without permission shows "not found", not "forbidden".

**Not here:** own roles (version 2.0).

**Done when**
1. For each role, Storybook or a page test shows the right menu and buttons.
2. An invited person without a login reaches their first page in at most three forms.

## MVP-F5 Leads

As an owner, I follow requests that are not agreed yet.

**Status:** Done 2026-12-17 · **Needs:** F1

**Read first:** [lead workflow](../../state-machines.md#lead); wireframes [leads](../../wireframes/leads.svg), [lead](../../wireframes/lead.svg)

**Build:** `/leads`, `/leads/[id]`; component Board
Operations: `leads`, `lead`, `pipelines`, `leadSources`, `leadSave`, `leadMove`, `leadContact`, `leadQualify`, `leadLose`, `leadDisqualify`, `leadReopen`, `notes`, `noteAdd`, `history`, `customers`

**Behaviour**
- A new lead needs a name or a phone or an email. The source is suggested as Phone.
- The board has one column per stage, with the oldest lead on top, loaded with `sort: OLDEST_FIRST`. A column loads 50 leads and more on request. Won and Lost show the last 50, newest first, with a link to all.
- The board has filters for source and text. Cards show name, need, source and age. Moving shows at once and returns with the reason if refused.
- Moving to Lost opens a dialog for the reason.
- Moving to Qualified without a need or a contact opens a form for what is missing, and then moves.
- "Not a request" is in the menu. It asks for spam, duplicate or not served. For a duplicate it asks for the other lead.
- The page of a lead shows its data, notes and history. A lost lead can be opened again. A won lead links to its order through `Lead.order`.
- "Create order" opens the order form with the customer and the need filled in. Without a customer, the form for a new customer is filled in from the lead.
- If phone or email belongs to a known customer, the page shows and links them.

**Decided**
- Won cannot be reached by dragging. A lead is won by creating an order.
- Each card also has a menu with the same moves, for keyboard and phone.

**Not here:** import, tasks (pilot), own stages (v1.0).

**Done when** a refused move, a move by keyboard and a lead changed by another person at the same time each behave as described in the [UI guide](../../ui/README.md#changing-data).

## MVP-F6 Customers and orders

As an owner, I open an order and see who it is for, what was agreed and what is next.

**Status:** In progress. Built and tested automatically 2026-12-17; check 3 of "Done when", an order for a new customer in less than 90 seconds by hand, is open, as in [hand tests](hand-tests.md) · **Needs:** F1

**Read first:** [order workflow](../../state-machines.md#order); [path of a new visit](backend.md#mvp-b7-free-times-and-booking); wireframes [customers](../../wireframes/customers.svg), [customer](../../wireframes/customer.svg), [orders](../../wireframes/orders.svg), [new order](../../wireframes/order-new.svg), [cancel](../../wireframes/order-cancel.svg), [order](../../wireframes/order.svg), [plan visit](../../wireframes/plan-visit.svg)

**Build:** `/customers`, `/customers/[id]`, `/orders`, `/orders/new`, `/orders/[id]`; components EntityPicker, LineItemsEditor, AddressField, PhoneField, ActivityFeed
Operations: `customers`, `customer`, `customerTimeline`, `customerSave`, `customerArchive`, `orders`, `order`, `orderCreate`, `orderUpdate`, `orderConfirm`, `orderDecline`, `orderCancel`, `orderCustomerCancel`, `pricing`, `slots`, `appointmentHold`, `appointmentConfirm`, `appointmentCancel`, `history`, `notes`, `noteAdd`, `attachments`, `uploadCreate`, `attachmentAdd`, `attachmentRemove`

**Behaviour**
- The customer page shows contacts, addresses, orders, invoices and notes, and one history with the newest first.
- If phone or email belongs to another customer, the form shows this customer and offers to use them.
- The order list has the views Open, To confirm, Needs a visit, Done and All. "To confirm" shows when each order will be cancelled.
- A new order is one page: customer, address, services, time. A customer can be created without leaving it. If the company has several locations, the form asks for one.
- The duration is suggested from the services and can be changed. Free times follow it, for anyone or for one employee.
- The total follows 300 ms after a change and comes from `pricing`.
- Choosing a time holds it. The page shows the minutes left. If the hold ends, it asks for a new time and keeps everything else. Another choice moves the hold. The free times are loaded with the `appointmentId` of the hold, so its own time stays in the list. If the time is taken, the nearest free times are shown.
- "Without a time" saves the order as `requested`. The page says when it will be cancelled if no time is chosen.
- A person who cannot plan visits, such as a specialist, sees no part for the time. Their order waits for the office.
- The order page has one main button: the next allowed step. Other steps are in a menu.
- The history of the order names the changes of its visits too, such as "Visit moved" and "On the way to the visit", with who made them and when.
- Cancelling asks who cancels, the customer or the company, and for a reason. It lists the visits that will be cancelled, and the money that was taken. After the first visit has started, only "the company" can be chosen. While a visit is running, the button says that it must end first.
- An order without an open visit offers "Plan visit" as its main button. It opens a drawer with the free times.
- The order page shows the notes and photos from the phone, the payments, the invoices and the balance.
- Photos in HEIC are shown as a file to download, because most browsers cannot display them.
- After "return needed" the page offers "Plan return visit".

**Decided**
- Choosing a time calls `appointmentHold` without an order. Choosing another one, and saving, call it again with the `id` of the hold.
- Leaving the page does not release the time. It is free again after the 10 minutes.
- Saving a new order calls `orderCreate`, `appointmentHold` and `orderConfirm` in this order. If a later call fails, the order stays as `requested` and the page continues there.
- Buttons come from `allowedEvents` of the order, not from a list in the page.

**Not here:** quotes, hold and rework of an order, merging customers (pilot).

**Done when**
1. No status shows a button that the workflow forbids. One test per status.
2. If `orderConfirm` fails after `orderCreate`, trying again creates no second order.
3. An order for a new customer takes less than 90 seconds. Tested by hand.

## MVP-F7 Calendar

As an owner, I see who works where and move visits.

**Status:** Done 2026-12-17 · **Needs:** F1

**Read first:** [appointment workflow](../../state-machines.md#appointment); wireframes [calendar](../../wireframes/calendar.svg), [visit](../../wireframes/visit.svg), [phone](../../wireframes/calendar-phone.svg), [time off](../../wireframes/time-off.svg)

**Build:** `/calendar`, `/team/time-off`; component Calendar
Operations: `appointments`, `timeOff`, `timeOffSave`, `timeOffDelete`, `employees`, `appointmentReschedule`, `appointmentReassign`, `appointmentCancel`, `appointmentDepart`, `appointmentArrive`, `appointmentStart`, `appointmentFinish`, `appointmentReturnNeeded`, `appointmentCustomerAbsent`, `scheduleChanged`

**Behaviour**
- Day view with one column per employee. Week view with one row per employee.
- A visit shows customer, service and status. Held visits look lighter. Time off and closed hours are marked.
- Clicking a visit opens a panel with customer, address, employees, status and a link to the order. From there it can be moved, given to others or cancelled with a reason.
- The office can also report the steps of a visit in this panel, for employees without a login or a working phone. The time is now, or a time of the last 24 hours.
- A visit with several employees appears in each column and moves in all of them.
- Visits that started or ended cannot be dragged.
- A visit in the time off of its employee is marked. Saving time off names these visits and links to them.
- Dragging moves in steps of 15 minutes and also between employees. The move shows at once. If refused, the visit returns and the reason appears.
- Clicking a free time opens a new order with this time and employee.
- Changes of other people appear live. After a lost connection the calendar loads again.
- Times are in the time zone of the location. If the viewer is in another zone, the zone is shown.

**Decided**
- Own component with `dnd-kit`, no calendar library.
- The day, view and filter are in the address of the page.
- On phones there is a list per day without dragging. A visit is moved there in its panel.
- Dragging to another time and employee is one call of `appointmentReschedule` with `employeeIds`.
- The calendar shows all employees without a last working day in the past, 20 at once, with a filter. Time off is entered by owner, admin and HR.

**Not here:** shifts, travel time, map (pilot and later).

**Done when**
1. Every move with the mouse can also be made with the keyboard.
2. A day with 20 employees and 200 visits scrolls and drags without visible delay.

## MVP-F8 Specialist page

As a specialist, I see my visits on my phone and report each step with one tap.

**Status:** Done 2026-12-17 · **Needs:** F1

**Read first:** [states of a visit](../../state-machines.md#appointment); wireframes [today](../../wireframes/specialist-today.svg), [visit](../../wireframes/specialist-job.svg), [no connection](../../wireframes/work-waiting.svg)

**Build:** `/work`, `/work/[id]`
Operations: `appointments`, `appointment`, `appointmentDepart`, `appointmentArrive`, `appointmentStart`, `appointmentFinish`, `appointmentReturnNeeded`, `appointmentCustomerAbsent`, `uploadCreate`, `attachmentAdd`, `attachments`, `notes`, `noteAdd`, `paymentRecordOffline`, `scheduleChanged`; component FileUpload

**Behaviour**
- Today and the next 7 days, with time, customer, address and service. Finished visits are below.
- One large button shows the next step: On my way, Arrived, Start, Finish. "Arrived" and "On my way" can be skipped from the menu. A visit at the location starts with Start.
- A new, moved or cancelled visit appears on the open page without a reload.
- "Finish" asks for an optional note and shows the balance of the order.
- "Must come again" and "Customer absent" ask for a short reason.
- The address opens the phone's map application. The phone number opens a call.
- Photos, notes and received cash or checks can be added from the start of the visit until the end of the day.
- Photos and notes are saved on the order, so the office sees them there. The invoice page shows the photos of its order.
- Money is recorded for the order, because the invoice does not exist yet. The amount suggested is the balance of the order.
- Without a connection the last loaded data stays visible with its time. Steps wait on the phone and are sent in order later, with the time when they happened. The page shows how many are waiting.
- The page also opens without a connection if it was open once on this phone in the last 24 hours.
- If the session ended meanwhile, the steps wait until the same person signs in again. Signing out with waiting steps asks first and then deletes them.

**Decided**
- This is the first page for the role specialist after sign-in.
- If a waiting step is refused, later steps of this visit stop, and the reason is shown.
- A service worker keeps the pages under `/work`, and only these. Visits and waiting steps are in IndexedDB, separate for each login and company, and are deleted at sign-out.
- Each step has its own idempotency key, made when the button is pressed. Steps are sent without `version`, because the status decides.
- Photos, notes and payments do not wait on the phone in the MVP. They need a connection.

**Not here:** checklists, signature, route, application from a store (later).

**Done when**
1. A complete visit can be reported with one hand on a 360 px wide phone.
2. Three steps made without a connection arrive once, in order, with the right times.
3. A visit that the office gave to another person meanwhile shows this, and its waiting steps stop.

## MVP-F9 Invoices and payments

As an owner or bookkeeper, I bill finished work and see who has not paid.

**Status:** Done 2026-12-17 · **Needs:** F1, F6 for LineItemsEditor

**Read first:** [MVP-B8](backend.md#mvp-b8-invoices-and-recorded-payments); wireframes [invoices](../../wireframes/invoices.svg), [invoice](../../wireframes/invoice.svg), [issue](../../wireframes/invoice-issue.svg), [record payment](../../wireframes/payment-record.svg), [payments](../../wireframes/payments.svg)

**Build:** `/invoices`, `/invoices/[id]`, `/payments`; components MoneyField, DocumentPreview
Operations: `invoices`, `invoice`, `invoiceSave`, `invoiceIssue`, `invoiceSend`, `invoiceDiscard`, `invoiceVoid`, `payments`, `payment`, `paymentRecordOffline`, `paymentReturned`, `attachments`, `pricing`, `orders`, `order`

**Behaviour**
- The list has the views Drafts, Open, Overdue, Paid and All, and opens with Overdue if there are any, otherwise with Open.
- "New invoice" starts from a customer, or from a completed order that has something left to bill. These orders come from the filter `unbilled`, and their lines that are not billed are filled in.
- The order page has "Create invoice" from the confirmation of the order on, also before its visit is finished, while a line is not billed and the person may manage invoices. It opens "New invoice" for this order (MVP-B8, owner's decision of 2026-12-19, #235).
- A draft can be edited. "Issue and send" shows the final document, drawn by the page from the draft and `pricing`, because the PDF is made after the issue. It also shows the number of days until it is due, and the email address. It says that this cannot be undone. Money that was taken before is shown with the balance that is left.
- If the location has no address, the dialog says so and links to it.
- The page shows that the PDF is being made, when and where it was sent, or that sending failed. "Send again" asks for the address.
- An open invoice without payments can be voided with a reason. Then the page offers a new draft for the same order.
- If the customer has no email, the button says "Issue" and the PDF can be downloaded.
- Recording a payment asks for method (cash, check, bank transfer), amount, date and an optional note. It suggests the balance and today. A smaller amount is allowed. If the customer has several open invoices, the amount is spread over them, the oldest first, and can be changed.
- "Take back" on a payment asks for the reason. It always takes back the whole amount.
- The list of payments shows date, customer, method, amount, status and who took the money. Money for an order without an invoice is marked "not on an invoice yet".
- A role that can only view, such as operations, sees no buttons.

**Decided**
- "Record payment" is the same dialog on the invoice, the order and the customer.
- Amounts are entered in the currency of the company. There is no choice of currency.

**Not here:** card payments, refunds, credit notes, reminders (pilot).

**Done when**
1. Each status of an invoice and of a payment in the fixtures shows the right views, buttons and texts.
2. After each change the list, the invoice, the order and the customer load their balance again. MVP-I4 proves with the real server that all four are equal.
3. An amount spread over three invoices has the right parts, and their sum is the payment.
