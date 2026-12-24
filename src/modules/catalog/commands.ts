import { z } from "zod";
import { defineCommand, ok, refused, refusedWith, type CommandScope } from "@/platform/commands";
import type { UserError } from "@/platform/errors";
import { newId } from "@/platform/ids";
import { lockCurrency } from "@/platform/tenancy";
import { dateInZone, isCalendarDate } from "@/platform/time/zones";
import { DEFAULT_SERVICE_PLACE, durationProblem, RATE_DECIMALS, SERVICE_DURATION_MAX_MINUTES, SERVICE_TEXT_MAX, STANDARD_TAX_CATEGORY } from "./rules";
import { quantityProblem } from "./pricing";

// Commands of services, prices and tax: MVP-B6 in docs/milestones/mvp/backend.md. Each returns the id of its record;
// the resolver reads the record after the change.

/** Name of the price list that every company has, and that `catalogItemSave` writes the price into. */
export const STANDARD_PRICE_LIST = "Standard";
/** The rate of a new company: no tax until the owner sets one. */
const NEW_COMPANY_RATE = "0";
/** The quantity from which the base price applies. */
const BASE_MIN_QUANTITY = "1";

const id = z.uuid();
const version = z.number().int().nullish();
const RATE = new RegExp(`^0(\\.\\d{1,${RATE_DECIMALS}})?$`);

const money = z.object({ amount: z.bigint(), currency: z.string() });

const versionOld = (current: unknown, what: string) => refusedWith(current, { code: "CONFLICT", reason: "version_old", message: `The ${what} was changed in the meantime.` });
const notFound = (what: string): UserError => ({ code: "NOT_FOUND", message: `No ${what} has this id.`, field: ["id"] });
const invalid = (field: string[], message: string, reason = "invalid"): UserError => ({ code: "VALIDATION", reason, message, field });

async function companyOf(scope: CommandScope) {
  await lockCurrency(scope.tx, scope.tenantId);
  return scope.tx.tenant.findUniqueOrThrow({ where: { id: scope.tenantId }, select: { currency: true, country: true, timeZone: true } });
}

/** The default price list of the company in its currency, "Standard". Every company has it from its creation. */
export async function standardPriceList(scope: CommandScope) {
  const { currency } = await companyOf(scope);
  return scope.tx.priceList.findFirstOrThrow({ where: { isDefault: true, currency } });
}

/** What a new company gets: the price list "Standard" and a tax rate of 0% from today. MVP-B6, decided. */
export async function setUpCatalog(scope: CommandScope, company: { currency: string; country: string; timeZone: string }): Promise<void> {
  const { tx, tenantId, now } = scope;
  await tx.priceList.create({ data: { id: newId(), tenantId, name: STANDARD_PRICE_LIST, currency: company.currency, isDefault: true, createdAt: now, updatedAt: now } });
  await tx.taxRate.create({
    data: {
      id: newId(),
      tenantId,
      jurisdiction: company.country,
      taxCategory: STANDARD_TAX_CATEGORY,
      rate: NEW_COMPANY_RATE,
      validFrom: new Date(dateInZone(now, company.timeZone)),
      createdAt: now,
      updatedAt: now,
    },
  });
}

const itemInput = z.object({
  kind: z.string(),
  sku: z.string().nullish(),
  name: z.string(),
  unit: z.string(),
  durationMinutes: z.number().int().nullish(),
  trackStock: z.boolean().nullish(),
  taxCategory: z.string().nullish(),
  price: money.nullish(),
  place: z.enum(["CUSTOMER", "LOCATION"]).nullish(),
  requirements: z.array(z.object({ skillId: id.nullish(), resourceKind: z.string().nullish(), quantity: z.number().int() })).nullish(),
});

/**
 * The problems of the skills a service needs (PILOT-B6): each names a skill that exists, once, for at least one person.
 * Resources such as rooms or vehicles come later, so `resourceKind` is refused.
 */
async function requirementProblems(scope: CommandScope, requirements: z.infer<typeof itemInput>["requirements"]): Promise<UserError[]> {
  if (!requirements) return [];
  const errors: UserError[] = [];
  const seen = new Set<string>();
  requirements.forEach((requirement, index) => {
    const field = ["input", "requirements", String(index)];
    if (requirement.resourceKind != null) errors.push(invalid([...field, "resourceKind"], "Only skills can be needed for now."));
    else if (!requirement.skillId) errors.push(invalid([...field, "skillId"], "Choose the skill.", "required"));
    else if (seen.has(requirement.skillId)) errors.push(invalid([...field, "skillId"], "This skill is needed once already.", "taken"));
    if (requirement.skillId) seen.add(requirement.skillId);
    if (requirement.quantity < 1) errors.push(invalid([...field, "quantity"], "At least one person is needed.", "not_positive"));
  });
  if (errors.length > 0 || seen.size === 0) return errors;
  const known = new Set((await scope.tx.skill.findMany({ where: { id: { in: [...seen] } }, select: { id: true } })).map((skill) => skill.id));
  requirements.forEach((requirement, index) => {
    if (requirement.skillId && !known.has(requirement.skillId)) errors.push(invalid(["input", "requirements", String(index), "skillId"], "The skill does not exist."));
  });
  return errors;
}

/**
 * Creates or changes a service. It needs a name, a unit, a duration and a price, which can be zero. The price goes into
 * the list "Standard". Only services exist in the MVP. Changing a price leaves orders as they are: their lines copied it.
 */
export const saveCatalogItem = defineCommand({
  name: "catalog.item.save",
  permission: "catalog.manage",
  input: z.object({ id: id.nullish(), input: itemInput, version }),
  async run(scope, { id: itemId, input, version: seen }) {
    const { tx, tenantId, now } = scope;
    const company = await companyOf(scope);
    const name = input.name.trim();
    const unit = input.unit.trim();
    const sku = input.sku?.trim() || null;
    const errors: UserError[] = [];
    if (!name) errors.push(invalid(["input", "name"], "Enter the name.", "required"));
    else if (name.length > SERVICE_TEXT_MAX) errors.push(invalid(["input", "name"], "The name is too long.", "too_long"));
    if (!unit) errors.push(invalid(["input", "unit"], "Enter the unit.", "required"));
    else if (unit.length > SERVICE_TEXT_MAX) errors.push(invalid(["input", "unit"], "The unit is too long.", "too_long"));
    if (input.kind !== "SERVICE") errors.push(invalid(["input", "kind"], "Only services exist in the MVP."));
    const duration = durationProblem(input.durationMinutes);
    if (duration === "required") errors.push(invalid(["input", "durationMinutes"], "Enter the duration.", "required"));
    else if (duration === "too_short") errors.push(invalid(["input", "durationMinutes"], "The duration must be at least one minute."));
    else if (duration === "too_long") errors.push(invalid(["input", "durationMinutes"], `The duration can be at most ${SERVICE_DURATION_MAX_MINUTES} minutes.`, "too_long"));
    if (!input.price) errors.push(invalid(["input", "price"], "Enter the price.", "required"));
    else if (input.price.amount < BigInt(0)) errors.push(invalid(["input", "price"], "The price cannot be negative."));
    else if (input.price.currency !== company.currency) errors.push(invalid(["input", "price"], "The price must be in the currency of the company.", "wrong_currency"));
    if (sku && (await tx.catalogItem.count({ where: { sku, id: itemId ? { not: itemId } : undefined } })) > 0) {
      errors.push(invalid(["input", "sku"], "Another service has this SKU.", "taken"));
    }
    errors.push(...(await requirementProblems(scope, input.requirements)));
    if (errors.length > 0) return refused(...errors);

    const data = { kind: "service", name, unit, sku, durationMinutes: input.durationMinutes!, trackStock: false, taxCategory: input.taxCategory?.trim() || STANDARD_TAX_CATEGORY, updatedAt: now };
    const place = input.place?.toLowerCase();
    let savedId: string;
    if (!itemId) {
      savedId = newId();
      await tx.catalogItem.create({ data: { id: savedId, tenantId, ...data, place: place ?? DEFAULT_SERVICE_PLACE, createdAt: now } });
    } else {
      const current = await tx.catalogItem.findUnique({ where: { id: itemId } });
      // Only services are changed here: saving another kind of item would turn it into a service (#167).
      if (!current || current.kind !== "service") return refused(notFound("service"));
      if (seen != null && seen !== current.version) return versionOld(current, "service");
      // A save without a place keeps the one the service has.
      await tx.catalogItem.update({ where: { id: itemId }, data: { ...data, place: place ?? current.place ?? DEFAULT_SERVICE_PLACE, version: { increment: 1 } } });
      savedId = itemId;
    }
    const list = await standardPriceList(scope);
    await tx.price.upsert({
      where: { tenantId_priceListId_catalogItemId_minQuantity: { tenantId, priceListId: list.id, catalogItemId: savedId, minQuantity: BASE_MIN_QUANTITY } },
      create: { id: newId(), tenantId, priceListId: list.id, catalogItemId: savedId, amount: input.price!.amount, createdAt: now, updatedAt: now },
      update: { amount: input.price!.amount, updatedAt: now, version: { increment: 1 } },
    });
    // A save without requirements keeps the ones the service has; a list, also an empty one, replaces them.
    if (input.requirements) {
      await tx.serviceRequirement.deleteMany({ where: { catalogItemId: savedId } });
      await tx.serviceRequirement.createMany({
        data: input.requirements.map((requirement) => ({ id: newId(), tenantId, catalogItemId: savedId, skillId: requirement.skillId!, quantity: requirement.quantity, createdAt: now, updatedAt: now })),
      });
    }
    return ok({ id: savedId });
  },
});

/** Archives a service. Orders keep their lines; the service is no longer offered. Archiving twice changes nothing. */
export const archiveCatalogItem = defineCommand({
  name: "catalog.item.archive",
  permission: "catalog.manage",
  input: z.object({ id, version }),
  async run({ tx, now }, { id: itemId, version: seen }) {
    const current = await tx.catalogItem.findUnique({ where: { id: itemId } });
    if (!current) return refused(notFound("service"));
    if (seen != null && seen !== current.version) return versionOld(current, "service");
    if (!current.archivedAt) await tx.catalogItem.update({ where: { id: itemId }, data: { archivedAt: now, updatedAt: now, version: { increment: 1 } } });
    return ok({ id: itemId });
  },
});

const priceListInput = z.object({
  name: z.string(),
  currency: z.string(),
  validFrom: z.string().nullish(),
  validTo: z.string().nullish(),
  locationId: id.nullish(),
  prices: z.array(z.object({ itemId: id, amount: money, minQuantity: z.string().nullish() })),
});

/** Creates or changes a price list with all its prices. Prices are in the currency of the company. */
export const savePriceList = defineCommand({
  name: "catalog.priceList.save",
  permission: "catalog.manage",
  input: z.object({ id: id.nullish(), input: priceListInput, version }),
  async run(scope, { id: listId, input, version: seen }) {
    const { tx, tenantId, now } = scope;
    const company = await companyOf(scope);
    const name = input.name.trim();
    const errors: UserError[] = [];
    if (!name) errors.push(invalid(["input", "name"], "Enter the name.", "required"));
    else if (name.length > SERVICE_TEXT_MAX) errors.push(invalid(["input", "name"], "The name is too long.", "too_long"));
    else if ((await tx.priceList.count({ where: { name, id: listId ? { not: listId } : undefined } })) > 0) errors.push(invalid(["input", "name"], "Another price list has this name.", "taken"));
    if (input.currency !== company.currency) errors.push(invalid(["input", "currency"], "Prices are in the currency of the company.", "wrong_currency"));
    for (const [field, value] of [["validFrom", input.validFrom], ["validTo", input.validTo]] as const) {
      if (value != null && !isCalendarDate(value)) errors.push(invalid(["input", field], "Enter a date."));
    }
    if (input.validFrom && input.validTo && input.validTo < input.validFrom) errors.push(invalid(["input", "validTo"], "The last day is before the first."));
    if (input.locationId && (await tx.location.count({ where: { id: input.locationId } })) === 0) errors.push(invalid(["input", "locationId"], "The location does not exist."));
    const itemIds = [...new Set(input.prices.map((price) => price.itemId))];
    if ((await tx.catalogItem.count({ where: { id: { in: itemIds } } })) !== itemIds.length) errors.push(invalid(["input", "prices"], "A service does not exist."));
    // One price per service and smallest quantity: the database keeps no second one.
    const pairs = new Set<string>();
    input.prices.forEach((price, index) => {
      const minQuantity = price.minQuantity?.trim() || BASE_MIN_QUANTITY;
      if (quantityProblem(minQuantity)) errors.push(invalid(["input", "prices", String(index), "minQuantity"], "The quantity must be a number above zero."));
      const pair = `${price.itemId}|${Number(minQuantity)}`;
      if (pairs.has(pair)) errors.push(invalid(["input", "prices", String(index)], "This service has a price from this quantity already.", "taken"));
      pairs.add(pair);
      if (price.amount.amount < BigInt(0)) errors.push(invalid(["input", "prices", String(index), "amount"], "The price cannot be negative."));
      if (price.amount.currency !== company.currency) errors.push(invalid(["input", "prices", String(index), "amount"], "The price must be in the currency of the company.", "wrong_currency"));
    });
    if (errors.length > 0) return refused(...errors);

    const data = {
      name,
      currency: input.currency,
      validFrom: input.validFrom ? new Date(input.validFrom) : null,
      validTo: input.validTo ? new Date(input.validTo) : null,
      locationId: input.locationId ?? null,
      updatedAt: now,
    };
    let savedId: string;
    if (!listId) {
      savedId = newId();
      await tx.priceList.create({ data: { id: savedId, tenantId, ...data, createdAt: now } });
    } else {
      const current = await tx.priceList.findUnique({ where: { id: listId } });
      if (!current) return refused(notFound("price list"));
      if (seen != null && seen !== current.version) return versionOld(current, "price list");
      // Standard holds the price of every service that is offered (saveCatalogItem keeps it so): none may drop out.
      if (current.isDefault) {
        const listed = new Set(input.prices.map((price) => price.itemId));
        const services = await tx.catalogItem.findMany({ where: { kind: "service", archivedAt: null }, select: { id: true } });
        if (services.some((service) => !listed.has(service.id))) return refusedWith(current, invalid(["input", "prices"], "Standard needs a price of every service.", "required"));
      }
      await tx.priceList.update({ where: { id: listId }, data: { ...data, version: { increment: 1 } } });
      await tx.price.deleteMany({ where: { priceListId: listId } });
      savedId = listId;
    }
    await tx.price.createMany({
      data: input.prices.map((price) => ({
        id: newId(),
        tenantId,
        priceListId: savedId,
        catalogItemId: price.itemId,
        amount: price.amount.amount,
        minQuantity: price.minQuantity?.trim() || BASE_MIN_QUANTITY,
        createdAt: now,
        updatedAt: now,
      })),
    });
    return ok({ id: savedId });
  },
});

/**
 * Saves a tax rate from its first day. A new rate is a new row; the same first day again replaces that rate. Lines of
 * existing orders keep the rate they copied. The rate is a fraction from 0 to below 1, with up to 6 decimals.
 */
export const saveTaxRate = defineCommand({
  name: "catalog.taxRate.save",
  permission: "catalog.manage",
  input: z.object({ id: id.nullish(), jurisdiction: z.string(), taxCategory: z.string(), rate: z.string(), validFrom: z.string(), version }),
  async run({ tx, tenantId, now }, input) {
    const jurisdiction = input.jurisdiction.trim();
    const taxCategory = input.taxCategory.trim();
    const errors: UserError[] = [];
    const { country } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { country: true } });
    if (!jurisdiction) errors.push(invalid(["jurisdiction"], "Enter the jurisdiction.", "required"));
    // Pricing reads only the rates of the country of the company. Until regions come, a rate of another jurisdiction
    // would be stored and never used, so it is refused (#132).
    else if (jurisdiction !== country) errors.push(invalid(["jurisdiction"], `Only rates of the country of the company, ${country}, are used.`));
    if (!taxCategory) errors.push(invalid(["taxCategory"], "Enter the tax category.", "required"));
    // The pattern allows only 0 and 0.x, so every rate it accepts is below 1 (#132).
    if (!RATE.test(input.rate)) errors.push(invalid(["rate"], "The rate must be from 0 to below 1, with up to 6 decimals."));
    if (!isCalendarDate(input.validFrom)) errors.push(invalid(["validFrom"], "Enter the first day."));
    if (errors.length > 0) return refused(...errors);

    const data = { jurisdiction, taxCategory, rate: input.rate, validFrom: new Date(input.validFrom), updatedAt: now };
    const current = input.id
      ? await tx.taxRate.findUnique({ where: { id: input.id } })
      : await tx.taxRate.findUnique({ where: { tenantId_jurisdiction_taxCategory_validFrom: { tenantId, jurisdiction, taxCategory, validFrom: data.validFrom } } });
    if (input.id && !current) return refused(notFound("tax rate"));
    if (current) {
      if (input.id && input.version != null && input.version !== current.version) return versionOld(current, "tax rate");
      // A changed first day must not be that of another rate of the same jurisdiction and category.
      const other = await tx.taxRate.findUnique({ where: { tenantId_jurisdiction_taxCategory_validFrom: { tenantId, jurisdiction, taxCategory, validFrom: data.validFrom } } });
      if (other && other.id !== current.id) return refused(invalid(["validFrom"], "Another rate starts on this day.", "taken"));
      await tx.taxRate.update({ where: { id: current.id }, data: { ...data, version: { increment: 1 } } });
      return ok({ id: current.id });
    }
    const createdId = newId();
    await tx.taxRate.create({ data: { id: createdId, tenantId, ...data, createdAt: now } });
    return ok({ id: createdId });
  },
});
