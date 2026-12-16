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
  timeZone: string;
  currency: string;
  locale: string;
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
    timeZone: "America/New_York",
    currency: "USD",
    locale: "en-US",
  },
];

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
