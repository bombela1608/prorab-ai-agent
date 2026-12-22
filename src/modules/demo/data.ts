// The invented people, services and places of the demo company "Bright Home Services" (PILOT-B11). Every name is
// invented. Emails end in @example.com, and phones are 555-0100 to 555-0199, which are not given to real people.

/** The logins of the demo. They have no password and sign in only through a demo session. */
export interface DemoLogin {
  id: string;
  email: string;
  fullName: string;
  /** The key of the system role of the login in each copy. */
  role: "owner" | "specialist" | "operations";
  position: string;
}

export const DEMO_LOGINS = {
  owner: { id: "01960000-0000-7000-8000-00000000d001", email: "anna.lopez@example.com", fullName: "Anna Lopez", role: "owner", position: "Owner" },
  specialist: { id: "01960000-0000-7000-8000-00000000d002", email: "dina.roy@example.com", fullName: "Dina Roy", role: "specialist", position: "Plumber" },
  // Writes quotes with a discount above the limit of the role, so a quote waits for an approval of the owner.
  operations: { id: "01960000-0000-7000-8000-00000000d003", email: "ben.carter@example.com", fullName: "Ben Carter", role: "operations", position: "Office manager" },
} as const satisfies Record<string, DemoLogin>;

/** Employees without a login. With the three logins they make the 6 employees of the company. */
export const TECHNICIANS = [
  { key: "luis", fullName: "Luis Garcia", position: "HVAC technician" },
  { key: "sam", fullName: "Sam Lee", position: "Plumber" },
  { key: "omar", fullName: "Omar Aziz", position: "Technician" },
] as const;

export type Worker = "dina" | (typeof TECHNICIANS)[number]["key"];

export const LOCATION = {
  name: "Los Angeles",
  address: { line1: "2400 Sunset Blvd", city: "Los Angeles", region: "CA", postalCode: "90026", country: "US" },
  phone: "+12135550199",
  email: "brighthome.office@example.com",
};

/** Services of the catalog, with their price in cents. */
export const SERVICES = {
  drain: { name: "Drain cleaning", minutes: 90, cents: 14_000 },
  camera: { name: "Camera check", minutes: 30, cents: 8_000 },
  heater: { name: "Water heater repair", minutes: 120, cents: 28_900 },
  ac: { name: "AC tune-up", minutes: 90, cents: 14_900 },
  furnace: { name: "Furnace repair", minutes: 120, cents: 25_900 },
  faucet: { name: "Faucet replacement", minutes: 60, cents: 19_900 },
  leak: { name: "Leak check", minutes: 60, cents: 9_900 },
  grease: { name: "Grease trap install", minutes: 180, cents: 290_000 },
  labor: { name: "Labor, extra hour", minutes: 60, cents: 12_500 },
  plan: { name: "Yearly service plan", minutes: 60, cents: 19_000 },
} as const;

export type Service = keyof typeof SERVICES;

const STREETS = ["Pine St", "Oak Ave", "Maple Dr", "Elm St", "Cedar Ln", "Vine St", "Hill St", "Lake Ave", "Park Blvd", "Sunset Ave"];
const CITIES = [
  { city: "Los Angeles", postalCode: "90026" },
  { city: "Pasadena", postalCode: "91101" },
  { city: "Glendale", postalCode: "91203" },
  { city: "Burbank", postalCode: "91502" },
  { city: "Santa Monica", postalCode: "90401" },
];

/** The 40 customers. The first two are opened by the tour: Maria Perez and the cafe of Laura Hill. */
const NAMES = [
  "Maria Perez",
  "Hill Cafe",
  "James Cole",
  "Olivia Reed",
  "Noah Brooks",
  "Emma Diaz",
  "Liam Foster",
  "Ava Nguyen",
  "Lucas Gray",
  "Mia Patel",
  "Ethan Hughes",
  "Sofia Romero",
  "Mason Price",
  "Isabella Kim",
  "Logan Ward",
  "Chloe Bennett",
  "Elijah Ross",
  "Grace Sullivan",
  "Henry Ortiz",
  "Zoe Coleman",
  "Jack Murphy",
  "Lily Jenkins",
  "Owen Perry",
  "Nora Powell",
  "Caleb Long",
  "Ella Flores",
  "Ryan Butler",
  "Aria Simmons",
  "Daniel Hayes",
  "Leah Myers",
  "Oak Dental",
  "Samuel Ford",
  "Hannah Ellis",
  "Wyatt Graham",
  "Ruby Stone",
  "Isaac Warren",
  "Clara Dunn",
  "Leo Fisher",
  "Stella Woods",
  "Adam Barnes",
];

/** Companies among the customers, with the person who speaks for them. */
const COMPANIES: Record<string, string> = { "Hill Cafe": "Laura Hill", "Oak Dental": "Peter Oak" };

const emailOf = (name: string) => `${name.toLowerCase().replace(/[^a-z ]/g, "").trim().replace(/ +/g, ".")}@example.com`;

/** A phone of the range 555-0100 to 555-0199. Customers use 0100 to 0139, leads and visitors 0140 to 0189. */
export const phoneOf = (index: number) => `(213) 555-${String(100 + index).padStart(4, "0")}`;

export interface DemoCustomer {
  index: number;
  name: string;
  kind: "PERSON" | "COMPANY";
  contactName: string | null;
  phone: string;
  email: string;
  address: { line1: string; city: string; region: string; postalCode: string; country: string };
}

export const CUSTOMERS: DemoCustomer[] = NAMES.map((name, index) => {
  const place = CITIES[index % CITIES.length];
  return {
    index,
    name,
    kind: COMPANIES[name] ? "COMPANY" : "PERSON",
    contactName: COMPANIES[name] ?? null,
    phone: phoneOf(index),
    email: emailOf(COMPANIES[name] ?? name),
    address: { line1: `${12 + index * 7} ${STREETS[index % STREETS.length]}`, city: place.city, region: "CA", postalCode: place.postalCode, country: "US" },
  };
});

/** A person who writes in the chat or calls, before they are a customer. Phones 555-0140 and up. */
export const PROSPECTS = [
  "Tom Reed",
  "Nina Shaw",
  "Victor Hale",
  "Paula West",
  "Greg Lane",
  "Irene Moss",
  "Kevin Blake",
  "Diana Cruz",
  "Frank Wolfe",
  "Rosa Vega",
].map((name, index) => ({ name, phone: phoneOf(40 + index), email: emailOf(name) }));

/** Documents for AI, as Markdown. */
export const DOCUMENTS = {
  prices: {
    title: "Prices and services",
    v1: "# Prices\n\nDrain cleaning costs $140. A camera check costs $80. A water heater repair starts at $289.\n",
    v2: "# Prices\n\nDrain cleaning costs $140. A camera check costs $80. A water heater repair starts at $289.\n\n## Heating and cooling\n\nAn AC tune-up costs $149. A furnace repair starts at $259.\n",
  },
  area: {
    title: "Service area and hours",
    v1: "# Where we work\n\nWe work in Los Angeles, Pasadena, Glendale, Burbank and Santa Monica.\n\n## Hours\n\nWe come every day from 7:00 to 19:00.\n",
  },
  warranty: {
    title: "Warranty",
    v1: "# Warranty\n\nWe give 90 days of warranty on our work and 1 year on the parts we install.\n",
  },
} as const;
