// Example data for local work and tests by hand: the companies alpha and beta. `npm run db:reset` loads it.
// It runs again without errors, so the ids are fixed.
import { CLOSED_EVERY_DAY, provisionCompany, type BusinessHours } from "@/modules/company";
import { asSystem, withTenant } from "@/platform/tenancy";

const WEEKDAY_HOURS: BusinessHours = {
  weekly: {
    ...CLOSED_EVERY_DAY.weekly,
    mon: [{ from: "08:00", to: "17:00" }],
    tue: [{ from: "08:00", to: "17:00" }],
    wed: [{ from: "08:00", to: "17:00" }],
    thu: [{ from: "08:00", to: "17:00" }],
    fri: [{ from: "08:00", to: "17:00" }],
    sat: [{ from: "09:00", to: "13:00" }],
  },
  exceptions: [{ date: "2026-12-25", name: "Christmas", hours: [] }],
};

const COMPANIES = [
  {
    id: "01960000-0000-7000-8000-00000000a000",
    slug: "alpha",
    legalName: "Alpha Home Services LLC",
    industry: "home_services",
    timeZone: "America/Los_Angeles",
    locations: [
      {
        id: "01960000-0000-7000-8000-00000000a101",
        name: "Seattle",
        address: { line1: "100 Pine St", city: "Seattle", region: "WA", postalCode: "98101", country: "US" },
      },
      {
        id: "01960000-0000-7000-8000-00000000a102",
        name: "Bellevue",
        address: { line1: "200 Main St", city: "Bellevue", region: "WA", postalCode: "98004", country: "US" },
      },
    ],
  },
  {
    id: "01960000-0000-7000-8000-00000000b000",
    slug: "beta",
    legalName: "Beta Repair Co",
    industry: "repair",
    timeZone: "America/Chicago",
    locations: [
      {
        id: "01960000-0000-7000-8000-00000000b101",
        name: "Austin",
        address: { line1: "300 Congress Ave", city: "Austin", region: "TX", postalCode: "78701", country: "US" },
      },
    ],
  },
];

async function main() {
  try {
    process.loadEnvFile(".env.local");
  } catch {
    // Without the file the environment alone is used.
  }
  for (const company of COMPANIES) {
    const tenant = {
      slug: company.slug,
      legalName: company.legalName,
      industry: company.industry,
      country: "US",
      timeZone: company.timeZone,
      currency: "USD",
    };
    // A new company gets its history; an existing one keeps it and only takes the example values again.
    const exists = await asSystem((tx) => tx.tenant.findUnique({ where: { id: company.id }, select: { id: true } }));
    if (exists) await asSystem((tx) => tx.tenant.update({ where: { id: company.id }, data: tenant }));
    else await provisionCompany({ id: company.id, ...tenant });
    await withTenant(company.id, async (tx) => {
      for (const location of company.locations) {
        const data = { name: location.name, address: location.address, timeZone: company.timeZone, businessHours: WEEKDAY_HOURS };
        await tx.location.upsert({ where: { id: location.id }, create: { id: location.id, tenantId: company.id, ...data }, update: data });
      }
    });
    console.log(`Example company ${company.slug}: ${company.locations.length} locations.`);
  }
}

void main();
