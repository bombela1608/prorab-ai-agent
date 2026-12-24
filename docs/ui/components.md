# Components

The component library in `src/ui`. Props are the important ones, not all. States are in addition to the ones every component has: default, hover, focus, disabled.

Each component has a Storybook page with all states in light theme, in English and Spanish, and at 320 px and 1280 px.

## Structure

### AppShell

Staff frame: menu, top bar, content. The top bar starts with the mark and name of the product, as the header of the website. Below 1024 px the menu becomes a drawer. The top bar holds the search, which opens with `Ctrl K` or `⌘ K`. Landmarks: the top bar is the banner, the menu the navigation "Main menu", the content the main.

- Props: `nav`, `tenant`, `member`, `search`, `websiteUrl`
- The current menu item has the brand-soft background and a brand bar at its left edge. A group with sub-items starts with a line above it.
- States: trial and read-only banner, demo banner when `tenant.isDemo`

### DemoBanner

Says on every page of the demo that the data is invented and changes are switched off.

- Props: `websiteUrl`. "Create your company" and "Leave the demo" end the session, then open the sign-up or the website. "Show me around" comes with the tour (PILOT-F11)
- States: session ending

### PortalShell

Customer frame with the company's name, logo and color, and its phone at the bottom. It works without JavaScript. Text on a light main color is dark. Bottom tabs on phones come with the portal sign-in (PILOT-F6).

- Props: `company`, `children`
- States: signed out (built); signed in with tabs (PILOT-F6)

### AuthShell

Centered card for sign-in and setup, under the mark and name of the product, on a soft gradient from white to `--color-brand-soft`. The name of the app is in the banner, the card is the main.

- Props: `title`, `step`
- States: —

### OpsShell

Operator frame, clearly different in color.

- Props: `operator`
- States: support session banner

### PageHeader

Title, status, main action, more actions.

- Props: `title`, `status`, `actions`
- States: at most one primary action

### SplitView

List on the left, details on the right. On phones one at a time.

- Props: `list`, `detail`
- States: nothing selected

### DetailsPanel

The column of facts beside the main part of a record page, such as an order, a customer or a lead. A complementary landmark named "Details". Its sections are white cards, as the parts of the main column, so the column reads as a stack of cards on the page background.

- Props: `children`
- States: —

### Tabs

Views of one record, kept in the URL. Sized by the width of their row, not of the screen: small text below 36 rem (a phone, or the list column of the inbox), full size above. Each view is at least 48 px high below 1024 px. If they still do not fit, they wrap; the row never scrolls.

Touch height follows the screen width; text size follows the row width.

- Props: `items`, `value`; an item can have a `count` and a `tone` (`danger`, `warning`)
- States: with counter. The counter of the open view is brand; a counter with a tone takes its colour while it is above zero, such as overdue invoices (danger), quotes to approve or orders to confirm and without a visit (warning).

### Drawer

Side panel for quick create or edit.

- Props: `title`, `onClose`
- States: unsaved changes

### Dialog

Short question or form. Long content scrolls inside the dialog, and the buttons stay on the screen.

- Props: `title`, `actions`
- States: destructive, long content

### Steps

Progress of a longer flow or a workflow.

- Props: `steps`, `current`
- States: done, current, next, failed
- A rail joins the marks: success after a done step, the border colour after the others. The current mark has a soft brand halo.

### ProgressRing

How much of a list is done, as a ring that fills in the success colour around the number done, such as the setup steps on the start page and Getting started on the dashboard.

- Props: `done`, `total`, `size` (`md`, `lg`, or `fluid`: md on a phone, lg from 640 px)
- Decoration, hidden from screen readers: the same count always stands next to it in words.

## Data display

### DataTable

Table with sorting, filters, paging, row actions. Cards on phones.

- Props: `columns`, `connection`, `onLoadMore`, `framed` (false inside a DashboardBlock)
- States: loading, empty, no results, error, selected rows

### Board

Columns with cards that can be dragged or moved by menu.

- Props: `columns`, `onMove`
- States: drop allowed, drop refused with reason. In a read-only company or the demo every column refuses with the reason

### Calendar

Day, week and team view with drag, resize and keyboard moves.

- Props: `view`, `resources`, `events`, `onMove`
- A visit is a brand-soft card with a brand bar at its left edge. A held visit has a dashed border, and a marked one a warning border, without the bar.
- States: held, conflict, saving, moved back. In a read-only company or the demo a dropped visit moves back, and a toast says why

### Timeline

Planning chart for shifts, workshop and tables: a row per person or place, a column per day, the bars in the cells. Below 640 px each row becomes a card with a line per column.

- Props: `caption`, `rowHeader`, `columns`, `rows` (a row may have `span`, one cell over all columns), `cell`
- States: empty row (`span`)
- Moving bars (`onMove`) and the states late and conflict come with the workshop and tables, which move them. The shifts page changes a shift in a Drawer.

### StatusBadge

Workflow state in the language of the company.

- Props: `machine`, `state`
- States: one tone per meaning: neutral, info, success, warning, danger
- A pill on the soft color of its tone, with a dot in the text color before the word. Each tone has at least 4.5:1 contrast with its background.
- Besides the workflows, the dashboard's own states: `due`, `quoteSeen`, `quoteValidity` and `teamToday` (Working, Away, Off today)

### KpiCard

One number with its trend, an optional small chart, and a link.

- Props: `label`, `value`, `trend` (direction `up`, `down` or `same`, with a text that says the word), `detail`, `chart`, `href`
- A card with a link shows the brand color on its border on hover.
- States: loading, no data
- The arrow of the trend is coloured, and its text always says the direction, so colour never carries it alone.
- `icon`: the icon of what the number counts, in a brand-soft tile; decoration, hidden from screen readers.
- The arrow sits in a small soft circle of its tone (success, danger or muted). A thin brand band runs along the top of the card.

### Avatar

The initials of a person in a soft circle, as in the account menu, at the start of a row that names a person.

- Props: `name`
- At most two letters. The same name always gets the same tone (brand, success, warning or muted), each at WCAG AA contrast.
- Decoration, hidden from screen readers: the name is always next to it.

### RowIcon

The icon of a row in a list, in a soft tile of its tone, such as a quote, a late task or a record that waits.

- Props: `tone` (`brand`, `warning`, `danger`, `success`), the icon as children
- Decoration, hidden from screen readers: the text of the row says what it is.

### Avatar

The initials of a person in a soft circle, as in the account menu, at the start of a row that names a person.

- Props: `name`
- At most two letters. The same name always gets the same tone (brand, success, warning or muted), each at WCAG AA contrast.
- Decoration, hidden from screen readers: the name is always next to it.
- `AvatarName`: a smaller circle before the name, for the customer or lead of a row in a list (leads list, customers, quotes, invoices, orders, payments). Not on the cards of the leads board: their column is too narrow on a phone.

### RowIcon

The icon of a row in a list, in a soft tile of its tone, such as a quote, a late task or a record that waits.

- Props: `tone` (`brand`, `warning`, `danger`, `success`), the icon as children
- Decoration, hidden from screen readers: the text of the row says what it is.

### Sparkline

A small line of a few values in plain SVG, such as the revenue of the last 8 weeks, in `src/ui/charts/`.

- Props: `values` (the oldest first), `label`
- The label is the text alternative, with the first and last value. The page shows the same numbers in a table.
- Fewer than two values draw nothing.
- The area under the line has a soft tint of the line (12 %), so the shape reads at a glance; the line keeps its contrast.

### DashboardBlock

One block of the dashboard: a title, the link to its list ("See all", or a label of its own), and its content. All blocks of the first screen use it, so they look and behave the same.

- Props: `title`, `href`, `linkLabel`, `badge`, `state`, `empty`, `allowed`, `onRetry`, `reference`, `size`
- States: loading (a skeleton of the same height as the content, so the page does not jump), empty (what it means and the next step), error (with Try again), hidden (`allowed` is false when the person may not open its list)
- The content has a least height by `size` (`short` or `tall`) in every state. Colours, space and type only from the tokens.
- On a phone its link is at least 44 px high. On the start page each block streams on its own: the page shows the block in its loading state until its list arrives, so the slowest list does not hold the others.
- Its place on the start page is a slot of `SLOT` in `src/app/t/[slug]/dashboard-layout.ts` (#485, #523, #549, #547, #548). At 1280 px: the checklist Getting started (full row, until it is finished); the four numbers; revenue by week (8) and Needs attention (4); today and this week (8) and My tasks (4); lead pipeline, waiting conversations and top unpaid invoices (4 each); recent payments and activity (6 each); quotes with the customer, conversion and cash this week (4 each); overdue follow-ups and AI activity (6 each); orders by status and customers (6 each). On a phone, one column: checklist, numbers, today, Needs attention, My tasks, overdue follow-ups, waiting conversations, leads, revenue, the week, unpaid invoices, payments, activity, quotes with the customer, cash this week, conversion, AI activity, orders by status, customers. The crew view is part of Today. A block not built, or that the person may not open, leaves no hole.

### BarChart

Upright bars of a few values in plain SVG, such as revenue by week, in `src/ui/charts/`.

- Props: `bars` (each with a short label, a full name, the value and its text, `current`, an optional `href`), `title`, `currentLabel`, `nameHeader`, `valueHeader`
- The value of a bar shows on hover, focus and tap; before that, the value of the current bar. The current bar is darker and its label says the word of `currentLabel`.
- "Show as table" opens a table with the same numbers.
- On a phone, every other label under the bars is left out, counting from the last.

### BarList

Horizontal bars in plain SVG, one row per item in its order, such as leads by stage, in `src/ui/charts/`.

- Props: `rows` (each with a name, the value, its text, its share as text, and the `href` of its list), `title`, `nameHeader`, `valueHeader`, `shareHeader`
- Each row is a link with the name, the value and the share in words; the bar is drawn at the scale of the largest row.
- "Show as table" opens a table with the same numbers.
- `shareOf(value, total)` gives the share as a whole percent.

### Chart

Line, bar and range charts with a table view for screen readers.

- Props: `type`, `series`, `unit`
- States: loading, empty

### ActivityFeed

History of a record.

- Props: `items`
- States: load older

### Record sections

The parts of a record page, such as an order or an invoice: cards with a title, a table head and a summary of the main numbers. The classes are in `src/ui/record-section.ts`; pages keep their own elements and landmarks. A part whose content is already framed, such as the tasks table, takes the title only.

They are used on the order, invoice, customer and lead pages, and for the forms of the settings pages (locations, tax, services). A selected item in a settings list takes `bg-brand-soft` with a brand border.

### DescriptionList

Names and values of a record.

- Props: `items`
- States: editable value

### Money

Amount in the right currency and format.

- Props: `amount`, `currency`
- States: negative

### DateTime

Date and time in the zone of the location, with the zone shown when it differs from the viewer's.

- Props: `value`, `zone`, `format`
- States: relative

### EmptyState

What this page is for and the first action. With an icon, the icon sits in a white circle on a small drawing: two blank sheets on a soft circle with the dots of the site. The drawing is inline SVG in the theme tokens, so it follows a white-label brand and passes the strict CSP; it is decoration and hidden from screen readers. Without an icon (no results) there is no drawing.

- Props: `title`, `action`
- States: first use, no results

### Callout

Message in the page.

- Props: `tone`, `action`
- States: info, success, warning, danger

### MapView

Map with stops, route and positions, plus a list with the same content.

- Props: `stops`, `route`, `positions`
- States: position unknown

### DocumentPreview

PDF or image in the page.

- Props: `file`
- States: scanning, refused, ready

## Input

### Form

Connects fields, checks and errors. Built on React Hook Form and Zod.

- Props: `schema`, `onSubmit`
- States: saving, failed, conflict, read-only. In the demo the fields can be filled in; saving is disabled with the reason

### TextField

Text, email, number, long text.

- Props: `name`, `label`, `hint`
- States: error, disabled, read-only

### SelectField

Choice from a short list.

- Props: `options`
- States: error

### CheckboxField

One yes-or-no choice, such as accepting the terms. The box and its text are one target.

- Props: `name`, `label`, `plainLabel`, `hint`
- States: checked, error

### EntityPicker

Search and choose a customer, item or employee; create a new one in place.

- Props: `type`, `value`
- States: searching, nothing found

### MoneyField

Amount with currency. The value is the typed text; `parseMoney` in `src/ui/format.ts` turns it into cents.

- Props: `currency`
- States: error

### DateTimeField

Date, time or range with the time zone.

- Props: `zone`, `min`, `max`
- States: error

### PhoneField

Phone with country, saved as E.164.

- Props: `country`
- States: error

### AddressField

Address with suggestions and map point. Until the Geocoder of the pilot, the address is entered by hand.

- Props: `name`, `label`
- States: not found, entered by hand

### LineItemsEditor

Lines of quotes, orders and invoices with live prices from `pricing`.

- Props: `lines`, `priceList`
- States: calculating, limit exceeded

### FileUpload

Drag, choose or take a photo; shows upload and scan.

- Props: `accept`, `maxSize`; `types` and `typeOf` for a page that also accepts endings, such as `.md`, for systems that give no type
- States: uploading, scanning, refused

### RuleBuilder

Tree of conditions for segments and workflows.

- Props: `fields`, `value`
- States: invalid rule

### ScheduleField

Business hours and special days. Check it with `scheduleSchema`; its rules are those of the server in `src/modules/company/business-hours.ts`.

- Props: `name`, `label`
- States: overlap

### CodeField

One-time code.

- Props: `length`
- States: wrong, expired

### SignaturePad

Drawn signature with a typed alternative.

- Props: —
- States: empty

### FilterBar

Filters and search kept in the URL.

- Props: `filters`
- States: active count

## Action and feedback

### Button

Main, secondary, quiet, danger, quiet danger. Round ends (`--radius-pill`), as the buttons of the website. Secondary shows the brand color on hover. A destructive action in a row or list, such as Remove, is the quiet danger (red text and border); the filled danger is kept for its confirmation, such as the button of the remove dialog.

- Props: `tone`, `pending`
- States: pending, disabled with reason

### ActionMenu

Less frequent actions.

- Props: `items`
- States: disabled with reason

### ActionButton

Runs a workflow event and handles every result of the API.

- Props: `mutation`, `confirm`
- States: pending, refused, approval needed, conflict

### ConfirmDialog

Repeats what will happen and asks.

- Props: `consequence`, `typeToConfirm`
- States: —

### IdentityConfirm

Asks for password, passkey or code before a sensitive action.

- Props: `onConfirmed`
- States: wrong

### Tour

Leads through steps on several pages. Each step points at an element with `data-tour`.

- Props: `steps` (each with an optional `action`, a button such as "Take the phone tour"), `name` (the key of the step in the session storage), `path`, `onNavigate`, `onEnd`
- Helpers: `restartTour`, `endTour`, `isTourRunning`
- States: step, waiting for the element (no box, up to 5 seconds), element missing, element taller than 60% of the screen (box in the corner at the bottom right), small, phone sheet

### Toast

Short result, with undo when possible.

- Shows at the top in the middle, above dialogs and drawers. There it covers neither the buttons at the bottom of an open panel nor, on a computer, the panel at the right. Pressing a toast, for example its Close, leaves an open dialog or drawer open (#284).
- Props: `tone`, `undo`
- States: —

### UpgradePrompt

Explains a plan limit and who can change the plan.

- Props: `feature`
- States: owner, other member

### Skeleton

Shape of the page while it loads.

- Props: `variant` (`text`, `table`, `page`, `block`, `list`), `rows`
- States: —

## Conversation

### MessageList

Messages with author, time, delivery and sources.

- Props: `messages`
- States: loading older, sending, failed

### Composer

Reply with files, internal note, suggestions.

- Props: `onSend`
- States: sending, offline

### AiBadge

Marks text and actions made by AI.

- Props: `run`
- States: links to sources

### SuggestionCard

Suggested reply or action.

- Props: `onUse`, `onEdit`, `onDismiss`
- States: —

## Editor

### FlowCanvas

Steps and connections of a workflow, with a list view for keyboard use.

- Props: `graph`, `onChange`
- States: invalid step
