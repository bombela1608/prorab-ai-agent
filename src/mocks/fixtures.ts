import { DEMO_SLUG } from "@/app/demo/paths";
import { dateInZone } from "@/platform/time/zones";
import { DAY_MS } from "@/platform/time/units";
import { mockRoles, type RoleName } from "./roles";

// Example records of the mock for the company alpha, as in docs/milestones/mvp/integration.md#mvp-i1-one-contract.
// The ids of the companies are those of prisma/seed.ts. Everything else is invented.

export const MOCK_NOW = "2026-12-16T17:00:00.000Z";

export interface MockTenant {
  id: string;
  slug: string;
  legalName: string;
  industry: string;
  country: string;
  status: "ACTIVE" | "READ_ONLY";
  /** The read-only demo company of PILOT-B11. Only demo logins are its members. */
  isDemo: boolean;
  timeZone: string;
  currency: string;
  locale: string;
  /** The address of the first location, given when the company was created. Example companies have none. */
  firstAddress?: Record<string, unknown> | null;
  /** The phone and email given when the company was created (#243), if any. */
  contact?: { phone: string; email: string } | null;
}

export interface MockEmployee {
  id: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  fullName: string;
  position: string | null;
  hiredOn: string | null;
  leftOn: string | null;
  /** The login of the employee: none, invited or a member with a role. */
  membership: { status: "INVITED" | "ACTIVE"; role: RoleName } | null;
}

export const TENANTS: MockTenant[] = [
  {
    id: "01960000-0000-7000-8000-00000000a000",
    slug: "alpha",
    legalName: "Alpha Home Services LLC",
    industry: "home_services",
    country: "US",
    status: "ACTIVE",
    isDemo: false,
    timeZone: "America/Los_Angeles",
    currency: "USD",
    locale: "en-US",
  },
  {
    id: "01960000-0000-7000-8000-00000000b000",
    slug: "beta",
    legalName: "Beta Cleaning Co",
    industry: "cleaning",
    country: "US",
    status: "ACTIVE",
    isDemo: false,
    timeZone: "America/New_York",
    currency: "USD",
    locale: "en-US",
  },
  {
    id: "01960000-0000-7000-8000-00000000d000",
    slug: DEMO_SLUG,
    legalName: "Bright Home Services",
    industry: "home_services",
    country: "US",
    status: "ACTIVE",
    isDemo: true,
    timeZone: "America/Chicago",
    currency: "USD",
    locale: "en-US",
  },
];

/** The demo company of the mock, as the script of PILOT-B11 builds it on the server. */
export const DEMO_TENANT = TENANTS.find((tenant) => tenant.isDemo)!;

/**
 * The two demo logins of PILOT-B11: Anna Lopez as owner and Dina Roy as specialist. They have no password, and the
 * demo company is their only company. Many visitors use them at once, each with a session of their own.
 */
export const DEMO_LOGINS = {
  owner: { id: "01960000-0000-7000-8000-0000000d0d01", fullName: "Anna Lopez", email: "anna@demo.example", role: "Owner" },
  specialist: { id: "01960000-0000-7000-8000-0000000d0d02", fullName: "Dina Roy", email: "dina@demo.example", role: "Specialist" },
} as const satisfies Record<string, { id: string; fullName: string; email: string; role: RoleName }>;

/** The person who signs in to the mock. Their role in alpha is chosen on /mock/sign-in. */
export const MOCK_ACCOUNT = { id: "01960000-0000-7000-8000-0000000d0001", fullName: "Dana Brooks", email: "dana@alpha.example" };

const FIRST = ["Alex", "Blair", "Casey", "Drew", "Emery", "Finley", "Gray", "Harper", "Indy", "Jules", "Kai", "Logan", "Morgan"];
const LAST = ["Adams", "Baker", "Cruz", "Diaz"];
const POSITIONS = ["Plumber", "Electrician", "Cleaner", "Technician", null];

function employee(index: number, fields: Omit<MockEmployee, "id" | "createdAt" | "updatedAt" | "version">): MockEmployee {
  return {
    id: `01960000-0000-7000-8000-0000000e${String(index).padStart(4, "0")}`,
    createdAt: MOCK_NOW,
    updatedAt: MOCK_NOW,
    version: 1,
    ...fields,
  };
}

/** The employees of alpha: those of the wireframe, one member for each role, and enough others for a second page. */
export function alphaEmployees(): MockEmployee[] {
  const named: Omit<MockEmployee, "id" | "createdAt" | "updatedAt" | "version">[] = [
    { fullName: "Dina Roy", position: "Plumber", hiredOn: "2024-03-01", leftOn: null, membership: { status: "ACTIVE", role: "Specialist" } },
    { fullName: "Ivan Petrov", position: "Courier", hiredOn: "2025-06-15", leftOn: null, membership: null },
    { fullName: "Lee Chan", position: "Electrician", hiredOn: "2026-02-01", leftOn: null, membership: { status: "INVITED", role: "Specialist" } },
    { fullName: MOCK_ACCOUNT.fullName, position: "Owner", hiredOn: "2020-01-01", leftOn: null, membership: { status: "ACTIVE", role: "Owner" } },
    { fullName: "Sam Ortiz", position: "Office manager", hiredOn: "2022-05-01", leftOn: null, membership: { status: "ACTIVE", role: "Admin" } },
    { fullName: "Rita Gomez", position: "Dispatcher", hiredOn: "2023-01-09", leftOn: null, membership: { status: "ACTIVE", role: "Operations" } },
    { fullName: "Tom Weber", position: "Bookkeeper", hiredOn: "2023-08-21", leftOn: null, membership: { status: "ACTIVE", role: "Finance" } },
    { fullName: "Nora Kim", position: "People lead", hiredOn: "2024-11-04", leftOn: null, membership: { status: "ACTIVE", role: "HR" } },
  ];
  const others = FIRST.flatMap((first, i) =>
    LAST.map((last, j) => ({
      fullName: `${first} ${last}`,
      position: POSITIONS[(i + j) % POSITIONS.length],
      hiredOn: `${2018 + ((i + j) % 8)}-0${1 + (j % 9)}-1${i % 9}`,
      leftOn: null,
      membership: null,
    })),
  );
  return [...named, ...others].map((fields, index) => employee(index + 1, fields));
}

export function roleByName(name: RoleName) {
  return mockRoles().find((role) => role.name === name)!;
}

/** A record of the mock store, as in store.ts. Kept local so the fixtures do not depend on the store. */
type Fixed = Record<string, unknown> & { __typename: string; id: string };

const record = (typename: string, id: string, fields: Record<string, unknown>): Fixed => ({
  __typename: typename,
  id,
  createdAt: MOCK_NOW,
  updatedAt: MOCK_NOW,
  version: 1,
  ...fields,
});

const WORKDAY = [{ from: "08:00", to: "18:00" }];
/**
 * Days from today to the day North is closed. A fixed date, as Christmas was, became the next weekday or the day after
 * it, on which the tests move visits, and they were refused. Two months ahead is past those days and the busy day.
 */
const CLOSED_IN_DAYS = 60;

/** The day North is closed, in its zone: always ahead of today. */
function closedDay(): string {
  const today = dateInZone(new Date(), "America/Los_Angeles");
  return new Date(Date.parse(`${today}T12:00:00Z`) + CLOSED_IN_DAYS * DAY_MS).toISOString().slice(0, 10);
}
/** The hours of the location of a new company, as MVP-B3 creates it. */
const OFFICE_DAY = [{ from: "09:00", to: "17:00" }];

/**
 * The locations of alpha: North, as in the wireframe of locations, and South for members limited to a location (#182).
 * South's id is older, so North comes first in `locations` (newest first) and stays the one the pages choose.
 */
export function alphaLocations(): Fixed[] {
  return [
    record("Location", "01960000-0000-7000-8000-0000000f0001", {
      name: "North",
      address: { __typename: "Address", line1: "12 Main St", line2: null, city: "Los Angeles", region: "CA", postalCode: "90012", country: "US", latitude: null, longitude: null },
      timeZone: "America/Los_Angeles",
      businessHours: {
        weekly: { mon: WORKDAY, tue: WORKDAY, wed: WORKDAY, thu: WORKDAY, fri: WORKDAY, sat: [{ from: "09:00", to: "14:00" }], sun: [] },
        exceptions: [{ date: closedDay(), name: "Company day off", hours: [] }],
      },
      archivedAt: null,
    }),
    record("Location", "01960000-0000-7000-8000-0000000f0000", {
      name: "South",
      address: { __typename: "Address", line1: "400 Pine Ave", line2: null, city: "Long Beach", region: "CA", postalCode: "90802", country: "US", latitude: null, longitude: null },
      timeZone: "America/Los_Angeles",
      businessHours: { weekly: { mon: WORKDAY, tue: WORKDAY, wed: WORKDAY, thu: WORKDAY, fri: WORKDAY, sat: [], sun: [] }, exceptions: [] },
      archivedAt: null,
    }),
  ];
}

const service = (index: number, name: string, minutes: number, cents: number): Fixed =>
  record("CatalogItem", `01960000-0000-7000-8000-0000000f010${index}`, {
    kind: "SERVICE",
    place: "CUSTOMER",
    sku: null,
    name,
    unit: "visit",
    durationMinutes: minutes,
    trackStock: false,
    taxCategory: "standard",
    basePrice: { __typename: "Money", amount: String(cents), currency: "USD" },
    archivedAt: null,
  });

/** The services of alpha, as in the wireframe of services. */
export function alphaServices(): Fixed[] {
  return [service(1, "AC repair", 120, 18000), service(2, "Camera check", 30, 8000), service(3, "Drain cleaning", 90, 14000)];
}

const taxRate = (id: string, rate: string, validFrom: string, country: string): Fixed =>
  record("TaxRate", id, { jurisdiction: country, taxCategory: "standard", rate, validFrom });

/** The tax rates of alpha: the 0 % of a new company, then 8.875 %, as in the wireframe of tax. */
export function alphaTaxRates(): Fixed[] {
  return [
    taxRate("01960000-0000-7000-8000-0000000f0201", "0", "2026-05-02", "US"),
    taxRate("01960000-0000-7000-8000-0000000f0202", "0.08875", "2026-06-12", "US"),
  ];
}

/**
 * What a new company has before the setup: the location "Main" with the address given at creation (none for the example
 * companies made before that rule), open Monday to Friday 09:00 to 17:00,
 * and a tax rate of 0 %. See MVP-B3 and MVP-B6 in docs/milestones/mvp/backend.md.
 */
export function newCompanyRecords(tenant: MockTenant, today: string): Record<string, Fixed[]> {
  const base = tenant.id.slice(0, -4);
  return {
    Location: [
      record("Location", `${base}0f01`, {
        name: "Main",
        address: tenant.firstAddress ?? null,
        timeZone: tenant.timeZone,
        businessHours: { weekly: { mon: OFFICE_DAY, tue: OFFICE_DAY, wed: OFFICE_DAY, thu: OFFICE_DAY, fri: OFFICE_DAY, sat: [], sun: [] }, exceptions: [] },
        archivedAt: null,
      }),
    ],
    TaxRate: [taxRate(`${base}0f02`, "0", today, tenant.country)],
  };
}
