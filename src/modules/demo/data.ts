// The invented people, services and places of the demo company "Bright Home Services" (PILOT-B11). Every name is
// invented. Emails end in @demo.example, and phones are 555-0100 to 555-0199 of Los Angeles area codes, which are not
// given to real people.

/** The logins of the demo. They have no password and sign in only through a demo session. */
export interface DemoLogin {
  id: string;
  email: string;
  fullName: string;
  /** The key of the system role of the login in each copy. */
  role: "owner" | "specialist" | "operations" | "admin" | "finance" | "hr";
  position: string;
}

export const DEMO_LOGINS = {
  owner: { id: "01960000-0000-7000-8000-00000000d001", email: "anna@demo.example", fullName: "Anna Lopez", role: "owner", position: "Owner" },
  specialist: { id: "01960000-0000-7000-8000-00000000d002", email: "dina@demo.example", fullName: "Dina Roy", role: "specialist", position: "Plumber" },
  // Writes quotes with a discount above the limit of the role, so a quote waits for an approval of the owner.
  operations: { id: "01960000-0000-7000-8000-00000000d003", email: "ben@demo.example", fullName: "Ben Carter", role: "operations", position: "Office manager" },
  // The rest of the office, so the team pages show each role of the company (PILOT-B11).
  admin: { id: "01960000-0000-7000-8000-00000000d004", email: "rachel@demo.example", fullName: "Rachel Kim", role: "admin", position: "Office lead" },
  finance: { id: "01960000-0000-7000-8000-00000000d005", email: "victor@demo.example", fullName: "Victor Ng", role: "finance", position: "Bookkeeper" },
  hr: { id: "01960000-0000-7000-8000-00000000d006", email: "helen@demo.example", fullName: "Helen Park", role: "hr", position: "HR manager" },
} as const satisfies Record<string, DemoLogin>;

/** Days of work before today: a year. The company starts on that day, so the dashboard has 12 months of history. */
export const DEMO_PAST_DAYS = 365;

/** Employees without a login. With the six logins they make the 14 employees of the company. */
export const TECHNICIANS = [
  { key: "luis", fullName: "Luis Garcia", position: "HVAC technician" },
  { key: "sam", fullName: "Sam Lee", position: "Plumber" },
  { key: "omar", fullName: "Omar Aziz", position: "Technician" },
  { key: "priya", fullName: "Priya Shah", position: "Plumber" },
  { key: "marco", fullName: "Marco Ruiz", position: "HVAC technician" },
  { key: "nina", fullName: "Nina Brandt", position: "Lead technician" },
  { key: "tom", fullName: "Tom Becker", position: "Apprentice" },
  { key: "grace", fullName: "Grace Okafor", position: "Dispatcher" },
] as const;

export type Worker = "dina" | (typeof TECHNICIANS)[number]["key"];

/** The employees who go to visits: the dispatcher stays in the office. */
export const FIELD_WORKERS: readonly Worker[] = ["dina", "luis", "sam", "omar", "priya", "marco", "nina", "tom"];

export const LOCATION = {
  name: "Los Angeles",
  address: { line1: "2400 Sunset Blvd", city: "Los Angeles", region: "CA", postalCode: "90026", country: "US" },
  phone: "+12135550199",
  email: "office@demo.example",
};

/** The third location, by the sea, which serves the customers of Santa Monica, with shorter hours (PILOT-B11). */
export const THIRD_LOCATION = {
  name: "Santa Monica",
  address: { line1: "1450 Ocean Ave", city: "Santa Monica", region: "CA", postalCode: "90401", country: "US" },
  cities: ["Santa Monica"] as readonly string[],
};

/** The second location, which serves the customers of Pasadena and Glendale. */
export const SECOND_LOCATION = {
  name: "Pasadena",
  address: { line1: "180 Colorado Blvd", city: "Pasadena", region: "CA", postalCode: "91101", country: "US" },
  cities: ["Pasadena", "Glendale"] as readonly string[],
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

/** More services of the catalog, which no order of the script uses: the services page shows a full catalog (PILOT-B11). */
export const MORE_SERVICES = [
  { name: "Emergency call-out", minutes: 60, cents: 19_500 },
  { name: "Sewer line inspection", minutes: 90, cents: 24_900 },
  { name: "Thermostat install", minutes: 60, cents: 16_500 },
  { name: "Garbage disposal install", minutes: 90, cents: 22_900 },
  { name: "Toilet repair", minutes: 60, cents: 13_900 },
  { name: "Duct cleaning", minutes: 180, cents: 39_900 },
  { name: "Water softener service", minutes: 60, cents: 12_900 },
  { name: "Gas line check", minutes: 45, cents: 11_500 },
] as const;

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

const emailOf = (name: string) => `${name.toLowerCase().replace(/[^a-z ]/g, "").trim().replace(/ +/g, ".")}@demo.example`;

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
/** The area codes of Los Angeles for the phones: each gives 100 numbers of 555-0100 to 555-0199. */
const AREA_CODES = ["213", "323", "310", "626", "818"];

/** A phone of the range 555-0100 to 555-0199 in the area code `area`, numbered by `index`. */
export const phoneIn = (area: number, index: number) => `(${AREA_CODES[area % AREA_CODES.length]}) 555-${String(100 + (index % 100)).padStart(4, "0")}`;

const FIRST_NAMES = ["Aaron", "Bella", "Carlos", "Dana", "Elena", "Felix", "Gina", "Hugo", "Ivy", "Jonah", "Kara", "Luca", "Maya", "Nate", "Opal", "Pablo", "Quinn", "Rita", "Seth", "Tara", "Uma", "Vince", "Wendy", "Xavi", "Yara", "Zane"];
const LAST_NAMES = ["Abbott", "Barlow", "Castro", "Dorsey", "Ellis", "Finch", "Garner", "Holt", "Irwin", "Jensen", "Keller", "Lowry", "Moreno", "Nash", "Osborn", "Pruitt", "Quade", "Rios", "Sutton", "Tate"];
const BUSINESSES = ["Sunrise Bakery", "Echo Park Gym", "Silver Lake Dental", "Arroyo Books", "Mesa Coffee", "Canyon Yoga", "Harbor Pets", "Redwood Salon", "Juniper Florist", "Atlas Print Shop", "Lotus Noodle Bar", "Granite Fitness", "Willow Day Spa", "Copper Kettle Diner", "Blue Fern Studio", "Palm Laundry", "Orchard Market"];

/** The customers after the first 40: people and small businesses, made during the year. */
export const MORE_CUSTOMERS = 170;

/**
 * Customer `index` of the year, from 40 on: a person or a business, one or two addresses and contacts. Phones of the
 * area codes 323 and 310, and of 818 or 213 for a second contact. The same index gives the same customer in every copy.
 */
export function customerOfYear(index: number): DemoCustomer & { second: { address: DemoCustomer["address"] | null; contactName: string | null; phone: string | null } } {
  const k = index - CUSTOMERS.length;
  const business = k % 10 === 4 ? BUSINESSES[Math.floor(k / 10) % BUSINESSES.length] : null;
  const person = `${FIRST_NAMES[k % FIRST_NAMES.length]} ${LAST_NAMES[(k * 7) % LAST_NAMES.length]}`;
  const name = business ? `${business}${k >= 10 * BUSINESSES.length ? " 2" : ""}` : person;
  const place = CITIES[(k * 3) % CITIES.length];
  const address = { line1: `${100 + k * 11} ${STREETS[(k * 3) % STREETS.length]}`, city: place.city, region: "CA", postalCode: place.postalCode, country: "US" };
  const otherPlace = CITIES[(k * 3 + 1) % CITIES.length];
  return {
    index,
    name,
    kind: business ? "COMPANY" : "PERSON",
    contactName: business ? person : null,
    phone: phoneIn(1 + Math.floor(k / 100), k),
    email: `${emailOf(business ? person : name).replace("@", `.${k}@`)}`,
    address,
    second: {
      // A rental or a second shop for every fifth customer, and a second person to call for every fourth.
      address: k % 5 === 2 ? { line1: `${20 + k * 13} ${STREETS[(k * 7 + 2) % STREETS.length]}`, city: otherPlace.city, region: "CA", postalCode: otherPlace.postalCode, country: "US" } : null,
      contactName: k % 4 === 1 ? `${FIRST_NAMES[(k + 5) % FIRST_NAMES.length]} ${LAST_NAMES[(k * 7) % LAST_NAMES.length]}` : null,
      // Area code 818 for the first 100, then the free numbers 0150 to 0199 of 213.
      phone: k % 4 === 1 ? (k < 100 ? phoneIn(4, k) : phoneIn(0, 50 + Math.floor((k - 100) / 2))) : null,
    },
  };
}

/** A person who asks for work during the year before being a customer, numbered by `index`; phones of the area code 626. */
export function prospectOfYear(index: number): { name: string; phone: string; email: string } {
  const name = `${FIRST_NAMES[(index * 5 + 3) % FIRST_NAMES.length]} ${LAST_NAMES[(index * 3 + 11) % LAST_NAMES.length]}`;
  return { name, phone: phoneIn(3, index), email: emailOf(name).replace("@", `.p${index}@`) };
}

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

/** More documents for AI, each published at once (PILOT-B11). */
export const MORE_DOCUMENTS = [
  {
    title: "Questions customers ask",
    text: "# Questions customers ask\n\n## Do you charge for an estimate?\n\nNo. An estimate at your home is free.\n\n## Can I be home for only part of the visit?\n\nYes. Tell us when you leave, and we lock up.\n",
  },
  {
    title: "Payment terms",
    text: "# Payment terms\n\nWe take cash, check and bank transfer. An invoice is due in 14 days. Jobs above $1,000 need a deposit of 30%.\n",
  },
  {
    title: "Emergency service",
    text: "# Emergency service\n\nFor a burst pipe or a gas smell we come within 2 hours, day and night. The call-out costs $195.\n",
  },
  {
    title: "Yearly service plan",
    text: "# Yearly service plan\n\nFor $190 a year we check your heating in the fall and your AC in the spring, and you get 10% off repairs.\n",
  },
] as const;
