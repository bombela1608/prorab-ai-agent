# UI guide

| File | Content |
|---|---|
| [tokens.css](tokens.css) | Colors, type, space and sizes |
| [components.md](components.md) | Component library: purpose, props, states |
| [screens.md](screens.md) | Every screen: route, components, data, behaviour |
| [Wireframes](../wireframes/README.md) | Content and layout |

## Surfaces

| Surface | Built with | Main device |
|---|---|---|
| Staff app | Next.js | Desktop; tablet in the workshop; phone for specialists until there is a mobile app |
| Customer portal | Next.js | Phone |
| Website chat | Preact in an iframe | Phone and desktop |
| Mobile app, later | Flutter | Phone |
| Operator console | Next.js | Desktop |

## Build order

1. Tokens and fonts.
2. Basic components: Button, fields, Form, Dialog, Drawer, Toast, Skeleton, EmptyState, Callout.
3. The four shells and the top bar.
4. DataTable, FilterBar, PageHeader, StatusBadge, ActionButton.
5. One complete sample page, described [below](#sample-page). Every later page copies its structure.
6. Other components arrive with the first unit that needs them.

## Visual rules

- Components use tokens only. A lint rule refuses raw colors and sizes.
- The main button is `--color-brand` with white text. A page or dialog has at most one.
- The look follows the website, prorabagent.com: its ink, sea and fire colors, the font Manrope, tight headings, round buttons, soft shadows.
- The website's light teal `#3da1ad` and orange `#ff813c` have a contrast with white below the required 4.5. They are for decoration only: `--color-logo` and `--color-accent`. Text and buttons use the darker tokens.
- White label replaces the brand tokens and the logo. When a company's color has too little contrast with white, the text on it becomes dark.
- Color never carries meaning alone. A status always has a word.
- Icons come from lucide, 16 px in controls and 20 px in the menu. An icon without text has a label for screen readers.
- Light theme only. Tokens allow a dark theme later.

## Page structure

```text
src/app/t/[slug]/
  layout.tsx          tenant context, shell, banners
  leads/
    page.tsx          server component: checks access, loads first data
    loading.tsx       Skeleton
    error.tsx         error with retry
    leads-view.tsx    client component: board, filters, live updates
    leads.graphql     operations of this page
    leads.test.ts     Playwright
```

Read the guides in `node_modules/next/dist/docs/` before writing routes. The installed Next.js version differs from older examples.

**Where code runs**

| Part | Place |
|---|---|
| Access check, first data, page title | Server component |
| Filters, drag-and-drop, forms, live updates | Client component, as low in the tree as possible |
| Business rules, prices, permissions | Never in the UI. The API decides, and the UI shows the result |

**Data**

- Server components run GraphQL operations in the same process, with the session of the person. Client components use urql with the same operations.
- Operations live next to the page in `.graphql` files. Types are generated.
- Filters, tabs, sorting, period and selected record are in the URL, so a link opens the same view.
- Lists load 50 rows and more on request.
- Live updates change the records in the cache. They never move a row under the pointer; a notice offers to refresh the order.

## Changing data

`ActionButton` and `Form` handle every answer in the same way:

| Answer | What the person sees |
|---|---|
| Success | The new state, and a toast when the change is not visible on the page |
| `VALIDATION` | Message at the field. Focus goes to the first one |
| `INVALID_TRANSITION`, `GUARD_FAILED` | Reason in words, and the record is loaded again |
| `CONFLICT`, `version_old` | "This was changed a minute ago", with both values and a choice |
| `CONFLICT`, `key_reused` | An earlier attempt was saved and its answer lost: the record loads again, and the next save gets a new key |
| `CONFLICT`, other reasons | The text of the [reason](../api/README.md#reasons). The story tells what is offered instead |
| `APPROVAL_REQUIRED`, or the state shows an approval | Who must approve |
| `LIMIT_REACHED` | `UpgradePrompt` |
| `READ_ONLY` | Reason from the tenant's status |
| `FORBIDDEN` | Short explanation. The action should not have been offered |
| `UNAUTHENTICATED` | Sign-in opens and leads back to the same page. What was typed stays, except passwords |
| `NOT_FOUND` | "This no longer exists, or you have no access", with a link to the list |
| `RATE_LIMITED` | Waits and tries again once, then says so |
| No connection | Keeps the input and offers to try again with the same idempotency key |

- Each attempt to change something has one idempotency key, created when the form opens or the button is pressed. Retrying uses the same key, also after a refused form was corrected. After a success the next change gets a new key.
- Show the result before the answer only for moves and switches that are easy to take back. Never for money, sending or deleting.
- Deleting and sending to customers need a confirmation that names the consequence. Easily reversible actions have undo instead.

## Showing what is allowed

| Situation | Show |
|---|---|
| No permission for a page | It is not in the menu; the address gives "not found" |
| No permission for an action | The action is hidden |
| Allowed, but not in this state | Disabled, with the reason |
| Not in the plan | Visible with `UpgradePrompt` |
| Tenant is read-only, or the demo | Disabled everywhere, with the same reason |

Permissions, entitlements and tenant status come once with the shell and are read through `useCan("quote.manage")` and `useFeature("ai_analytics")`. An action that needs the range "all" of a permission, such as merging customers, reads `useCanForAll("customer.manage")`; with the range "own" it is hidden.

## Menu of the staff app

| Group | Items | Needs |
|---|---|---|
| Work | Dashboard, Inbox, Calendar, My visits, Tasks | — |
| Sales | Leads, Quotes, Orders, Customers, Catalog. It is called Services until products are sold | — |
| Money | Invoices, Payments, Finance | — |
| Operations | Stock, Purchasing, Production, Deliveries | Modules chosen by industry |
| Growth | Marketing, Reports, Analytics | Plan |
| Company | Team, Workflows, Settings | Role |

An item appears when its module is on and the role can read it. Each module adds its own items. The search in the top bar, opened with `Ctrl K` or `⌘ K`, finds records and pages.

## States of every screen

| State | Rule |
|---|---|
| Loading | Skeleton in the shape of the content after 200 ms. No full-page spinners |
| Empty | What the page is for, and the first action |
| No results | Which filters are active, with a button to clear them |
| Error | What failed in plain words, retry, and a reference number |
| Partly failed | The rest of the page still works |
| Old data | The time of the last update when the connection is lost |

## Forms

- The label is above the field. A hint is below. A placeholder never replaces a label.
- Check a field when leaving it, and the whole form when saving. The server's answer is shown in the same places.
- One column. Two columns only for short related fields on wide screens.
- Leaving with unsaved changes asks first. Quotes, invoices and workflows save drafts by themselves.
- Never disable the save button because of errors. Pressing it shows what is wrong.

## Screen sizes

| Width | Layout |
|---|---|
| Below 640 px | One column. Tables become cards. Dialogs fill the screen. Main button at the bottom |
| 640–1023 px | Menu in a drawer. Split view shows one side |
| 1024 px and wider | Full layout as in the wireframes |

Controls are 48 px high below 1024 px (phones and tablets), and on the portal, the specialist pages and shared tablets at every width; 36 px elsewhere. On a phone a small text control, such as the name that opens a card, keeps its size and gets an invisible 48 px tap area. Inline text links follow WCAG 2.5.8 (inline exception). Content works from 320 px without sideways scrolling, except large tables and the calendar.

## Accessibility

Target: WCAG 2.2 AA.

- Everything works with the keyboard, including board, calendar, planning chart and workflow editor. Each has a menu or list for the same action.
- Focus is always visible. A dialog keeps focus inside and returns it when closed.
- Results of actions and new messages are announced to screen readers.
- Charts and maps have a table or list with the same content.
- Axe runs in every component and page test. Each release is also checked by hand with VoiceOver and NVDA.

## Text and formats

- All text is in message files, with keys by module, such as `orders.confirm`. English first, then Spanish.
- Words that differ by industry, such as job, order and booking, are keys with variants.
- Buttons name the action: "Send quote", not "OK". Messages say what happened and what to do next.
- Dates and times use the zone of the location. Money and numbers follow the person's language.
- Layouts allow texts that are 40% longer.

## Sample page

The employees page shows the full pattern and is the first page built.

```graphql
# employees.graphql
query Employees($search: String, $after: String) {
  employees(search: $search, first: 50, after: $after) {
    nodes { id fullName position version membership { id status role { name } } }
    pageInfo { hasNextPage endCursor }
  }
}

mutation EmployeeSave($id: ID, $input: EmployeeInput!, $version: Int) {
  employeeSave(id: $id, input: $input, version: $version) {
    employee { id fullName position version }
    errors { code message field }
  }
}
```

```tsx
// page.tsx
export default async function EmployeesPage({ params, searchParams }: PageProps<"/t/[slug]/team/employees">) {
  const { slug } = await params;
  const { search } = await searchParams;
  const context = await requireStaff(slug, "employee.read");
  const first = await runOperation(context, EmployeesDocument, { search });

  return (
    <>
      <PageHeader title={t("employees.title")} actions={<AddEmployeeButton />} />
      <EmployeesView initial={first} />
    </>
  );
}
```

```tsx
// employees-view.tsx
"use client";

export function EmployeesView({ initial }: { initial: EmployeesQuery }) {
  const { data, loadMore, fetching } = useConnection(EmployeesDocument, initial, "employees");
  const can = useCan("employee.manage");
  const [editing, setEditing] = useState<EmployeeRow | null>(null);

  return (
    <>
      <FilterBar filters={[searchFilter("search")]} />
      <DataTable
        columns={columns}
        connection={data}
        onLoadMore={loadMore}
        loading={fetching}
        onRowClick={can ? setEditing : undefined}
        empty={<EmptyState title={t("employees.empty")} action={can ? <AddEmployeeButton /> : undefined} />}
      />
      {editing && <EmployeeDrawer employee={editing} onClose={() => setEditing(null)} />}
    </>
  );
}
```

`requireStaff`, `runOperation`, `useConnection` and `useCan` are helpers to be written with the skeleton. The code shows the structure and has not been run.

## Mobile app

- The app uses the same tokens, exported as Dart constants, and the same names for components.
- Native patterns win where they differ: back gesture, bottom sheets, system pickers.
- Text follows the system size up to 200%.
- Screens read from the local database. The network only updates it, so every screen works without a connection.

## Screen checklist

A screen is finished when:

1. It matches its wireframe in content and its entry in [screens](screens.md) in behaviour.
2. Loading, empty, no results, error and read-only states exist.
3. It works at 320, 768 and 1280 px.
4. It works with the keyboard, and axe finds no errors.
5. Every answer from [changing data](#changing-data) has been tried.
6. A person without the permission, the plan or the own record sees the right thing.
7. All text is in message files.
8. A Playwright test covers the main flow.
9. The main content appears within 2.5 seconds on a mid-range phone with a 4G connection.
