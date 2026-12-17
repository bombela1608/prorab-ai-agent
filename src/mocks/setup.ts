import type { GraphQLFieldResolver } from "graphql";
import type { z } from "zod";
import { SERVICE_TEXT_MAX, STANDARD_TAX_CATEGORY, TAX_PERCENT_LIMIT } from "@/modules/catalog/rules";
import { isSettingKey, SETTINGS } from "@/modules/company/settings";
import { locationInput } from "@/modules/company/location-input";
import { toUserError } from "@/platform/commands";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { newId } from "@/platform/ids";
import type { MockTenant } from "./fixtures";
import type { MockRecord, Store } from "./store";

// The mock of the company setup of MVP-F3: the start steps, settings, locations, services, tax and today's visits.
// It keeps the rules of MVP-B2 and MVP-B6 that the pages show: checked opening hours, the last location, one tax rate
// at a time, and services with name, duration and price.

type Args = Record<string, unknown>;
type Resolver = GraphQLFieldResolver<unknown, GraphQLContext, Args>;

/** What the setup mock takes from api.ts, so the two files do not import each other. */
export interface SetupDeps {
  storeOf: (tenantId: string) => Store;
  tenantOf: (tenantId: string) => MockTenant;
  connection: (typename: string, records: MockRecord[], args: Args) => unknown;
}

/** Steps saved once by the owner, by company: `location` and `tax`. Services and team count their records. */
type Saved = Set<"location" | "tax">;

/** Keys of the start steps, in their order. The pages take titles and paths from the key. */
export const ONBOARDING_STEPS = ["location", "services", "tax", "team"] as const;

const savedOf = (store: Store) => store.singleton("setup:saved", () => new Set()) as Saved;
const settingsOf = (store: Store) => store.singleton("setup:settings", () => new Map<string, unknown>()) as Map<string, unknown>;

/** Marks the steps that the example company alpha has already done. */
export function markSetupDone(store: Store): void {
  savedOf(store).add("location").add("tax");
}

const MS_PER_DAY = 86_400_000;

const error = (code: string, reason: string | null, message: string, field: string[] | null) => ({ code, reason, message, field, details: null });

function validation(issues: z.core.$ZodIssue[], prefix: string[]) {
  return issues.map((issue) => {
    const user = toUserError(issue);
    return { ...user, field: [...prefix, ...(user.field ?? [])], details: null };
  });
}

const isService = (record: MockRecord) => record.kind === "SERVICE";
const isActive = (record: MockRecord) => !record.archivedAt;

function hasTeam(store: Store): boolean {
  return store.all("Employee").some((employee) => {
    const membership = employee.membership as { role?: { name?: string } } | null;
    return membership?.role?.name !== "Owner";
  });
}

/** The resolvers of the setup. */
export function setupResolvers({ storeOf, tenantOf, connection }: SetupDeps): { Query: Record<string, Resolver>; Mutation: Record<string, Resolver> } {
  return {
    Query: {
      onboarding: (_parent, _args, context) => {
        const session = allowed(context, "tenant.read");
        const store = storeOf(session.tenantId);
        const saved = savedOf(store);
        const tenant = tenantOf(session.tenantId);
        const done = {
          location: saved.has("location"),
          services: store.all("CatalogItem").some((item) => isService(item) && isActive(item)),
          tax: saved.has("tax"),
          team: hasTeam(store),
        };
        const paths = { location: "/settings/locations", services: "/services", tax: "/settings/tax", team: "/team/employees" };
        const titles = { location: "Address and opening hours", services: "Services and prices", tax: "Tax", team: "Team" };
        return ONBOARDING_STEPS.map((key) => ({ key, title: titles[key], done: done[key], url: `/t/${tenant.slug}${paths[key]}` }));
      },
      settings: (_parent, _args, context) => {
        const session = allowed(context, "tenant.read");
        const stored = settingsOf(storeOf(session.tenantId));
        return Object.entries(SETTINGS).map(([key, setting]) => ({ key, value: stored.has(key) ? stored.get(key) : setting.default }));
      },
      locations: (_parent, args, context) => {
        const session = allowed(context, "location.read");
        const active = storeOf(session.tenantId).all("Location").filter(isActive);
        return connection("LocationConnection", active.sort((a, b) => String(a.name).localeCompare(String(b.name))), args);
      },
      catalogItems: (_parent, args, context) => {
        const session = allowed(context, "catalog.read");
        const search = typeof args.search === "string" ? args.search.trim().toLowerCase() : "";
        const items = storeOf(session.tenantId)
          .all("CatalogItem")
          .filter((item) => (!args.kind || item.kind === args.kind) && (!search || String(item.name).toLowerCase().includes(search)))
          .sort((a, b) => String(a.name).localeCompare(String(b.name)) || a.id.localeCompare(b.id));
        return connection("CatalogItemConnection", items, args);
      },
      catalogItem: (_parent, args, context) => {
        const session = allowed(context, "catalog.read");
        return storeOf(session.tenantId).get("CatalogItem", String(args.id));
      },
      taxRates: (_parent, _args, context) => {
        const session = allowed(context, "catalog.read");
        return storeOf(session.tenantId)
          .all("TaxRate")
          .sort((a, b) => String(b.validFrom).localeCompare(String(a.validFrom)));
      },
      appointments: (_parent, args, context) => {
        const session = allowed(context, "schedule.read");
        const period = args.period as { from: Date | string; to: Date | string };
        const from = new Date(period.from).getTime();
        const to = new Date(period.to).getTime();
        const statuses = (args.status as string[] | null | undefined) ?? null;
        const visits = storeOf(session.tenantId)
          .all("Appointment")
          .filter((visit) => {
            const starts = Date.parse(String(visit.startsAt));
            const location = visit.location as { id?: string } | null;
            return starts >= from && starts < to && (!args.locationId || location?.id === args.locationId) && (!statuses || statuses.includes(String(visit.status)));
          })
          .sort((a, b) => String(a.startsAt).localeCompare(String(b.startsAt)));
        return connection("AppointmentConnection", visits, args);
      },
    },
    Mutation: {
      tenantSettingSet: (_parent, args, context) => {
        const session = allowed(context, "tenant.manage");
        const key = String(args.key);
        if (!isSettingKey(key)) return { tenantSetting: null, errors: [error("VALIDATION", "invalid", `The setting ${key} does not exist.`, ["key"])] };
        const parsed = SETTINGS[key].value.safeParse(args.value);
        if (!parsed.success) return { tenantSetting: null, errors: [error("VALIDATION", "invalid", `The value does not fit the setting ${key}.`, ["value"])] };
        settingsOf(storeOf(session.tenantId)).set(key, parsed.data);
        return { tenantSetting: { key, value: parsed.data }, errors: [] };
      },
      locationSave: (_parent, args, context) => {
        const session = allowed(context, "location.manage");
        const store = storeOf(session.tenantId);
        const parsed = locationInput.safeParse(args.input);
        if (!parsed.success) return { location: null, errors: validation(parsed.error.issues, ["input"]) };
        const input = parsed.data;
        const id = typeof args.id === "string" ? args.id : null;
        if (store.all("Location").some((other) => other.id !== id && isActive(other) && other.name === input.name)) {
          return { location: null, errors: [error("VALIDATION", "taken", "Another location has this name.", ["input", "name"])] };
        }
        const fields = {
          name: input.name,
          address: { __typename: "Address", line2: null, latitude: null, longitude: null, ...input.address },
          timeZone: input.timeZone,
          businessHours: input.businessHours,
        };
        const now = store.now();
        savedOf(store).add("location");
        if (!id) {
          return { location: store.put({ __typename: "Location", id: newId(), createdAt: now, updatedAt: now, version: 1, archivedAt: null, ...fields }), errors: [] };
        }
        const current = store.get("Location", id);
        if (!current) return { location: null, errors: [error("NOT_FOUND", null, "No location has this id.", ["id"])] };
        if (typeof args.version === "number" && args.version !== current.version) {
          return { location: current, errors: [error("CONFLICT", "version_old", "The location was changed in the meantime.", null)] };
        }
        Object.assign(current, fields, { updatedAt: now, version: Number(current.version) + 1 });
        return { location: current, errors: [] };
      },
      locationArchive: (_parent, args, context) => {
        const session = allowed(context, "location.manage");
        const store = storeOf(session.tenantId);
        const current = store.get("Location", String(args.id));
        if (!current) return { location: null, errors: [error("NOT_FOUND", null, "No location has this id.", ["id"])] };
        if (typeof args.version === "number" && args.version !== current.version) {
          return { location: current, errors: [error("CONFLICT", "version_old", "The location was changed in the meantime.", null)] };
        }
        if (current.archivedAt) return { location: current, errors: [] };
        if (store.all("Location").filter(isActive).length <= 1) {
          return { location: current, errors: [error("GUARD_FAILED", "last_location", "The last location cannot be archived.", null)] };
        }
        Object.assign(current, { archivedAt: store.now(), updatedAt: store.now(), version: Number(current.version) + 1 });
        return { location: current, errors: [] };
      },
      catalogItemSave: (_parent, args, context) => {
        const session = allowed(context, "catalog.manage");
        const store = storeOf(session.tenantId);
        const tenant = tenantOf(session.tenantId);
        const input = args.input as { kind: string; name: string; unit: string; durationMinutes?: number | null; price?: { amount: bigint | string; currency: string } | null; sku?: string | null; taxCategory?: string | null };
        const errors = [];
        const name = input.name.trim();
        const unit = input.unit.trim();
        if (!name) errors.push(error("VALIDATION", "required", "Enter the name.", ["input", "name"]));
        else if (name.length > SERVICE_TEXT_MAX) errors.push(error("VALIDATION", "too_long", "The name is too long.", ["input", "name"]));
        if (!unit) errors.push(error("VALIDATION", "required", "Enter the unit.", ["input", "unit"]));
        else if (unit.length > SERVICE_TEXT_MAX) errors.push(error("VALIDATION", "too_long", "The unit is too long.", ["input", "unit"]));
        // Only services can be ordered in the MVP.
        if (input.kind !== "SERVICE") errors.push(error("VALIDATION", "invalid", "Only services exist in the MVP.", ["input", "kind"]));
        if (input.durationMinutes == null) errors.push(error("VALIDATION", "required", "Enter the duration.", ["input", "durationMinutes"]));
        else if (input.durationMinutes < 1) errors.push(error("VALIDATION", "invalid", "The duration must be at least one minute.", ["input", "durationMinutes"]));
        if (!input.price) errors.push(error("VALIDATION", "required", "Enter the price.", ["input", "price"]));
        else if (BigInt(input.price.amount) < BigInt(0)) errors.push(error("VALIDATION", "invalid", "The price cannot be negative.", ["input", "price"]));
        else if (input.price.currency !== tenant.currency) errors.push(error("VALIDATION", "invalid", "The price must be in the currency of the company.", ["input", "price"]));
        if (errors.length > 0) return { catalogItem: null, errors };

        const fields = {
          kind: "SERVICE",
          name,
          unit,
          sku: input.sku?.trim() || null,
          durationMinutes: input.durationMinutes,
          trackStock: false,
          taxCategory: input.taxCategory ?? STANDARD_TAX_CATEGORY,
          // MVP-B6: the price goes into the price list "Standard", which is the base price.
          basePrice: { __typename: "Money", amount: String(input.price!.amount), currency: input.price!.currency },
        };
        const now = store.now();
        const id = typeof args.id === "string" ? args.id : null;
        if (!id) {
          return { catalogItem: store.put({ __typename: "CatalogItem", id: newId(), createdAt: now, updatedAt: now, version: 1, archivedAt: null, ...fields }), errors: [] };
        }
        const current = store.get("CatalogItem", id);
        if (!current) return { catalogItem: null, errors: [error("NOT_FOUND", null, "No service has this id.", ["id"])] };
        if (typeof args.version === "number" && args.version !== current.version) {
          return { catalogItem: current, errors: [error("CONFLICT", "version_old", "The service was changed in the meantime.", null)] };
        }
        Object.assign(current, fields, { updatedAt: now, version: Number(current.version) + 1 });
        return { catalogItem: current, errors: [] };
      },
      catalogItemArchive: (_parent, args, context) => {
        const session = allowed(context, "catalog.manage");
        const store = storeOf(session.tenantId);
        const current = store.get("CatalogItem", String(args.id));
        if (!current) return { catalogItem: null, errors: [error("NOT_FOUND", null, "No service has this id.", ["id"])] };
        if (typeof args.version === "number" && args.version !== current.version) {
          return { catalogItem: current, errors: [error("CONFLICT", "version_old", "The service was changed in the meantime.", null)] };
        }
        if (!current.archivedAt) Object.assign(current, { archivedAt: store.now(), updatedAt: store.now(), version: Number(current.version) + 1 });
        return { catalogItem: current, errors: [] };
      },
      taxRateSave: (_parent, args, context) => {
        const session = allowed(context, "catalog.manage");
        const store = storeOf(session.tenantId);
        const rate = String(args.rate);
        const validFrom = String(args.validFrom);
        // The data model keeps a rate as a fraction from 0 to below 1, with up to 6 decimals.
        if (!/^0(\.\d{1,6})?$/.test(rate) || Number(rate) * 100 >= TAX_PERCENT_LIMIT) {
          return { taxRate: null, errors: [error("VALIDATION", "invalid", "The rate must be from 0 to below 1, with up to 6 decimals.", ["rate"])] };
        }
        const now = store.now();
        const fields = { jurisdiction: String(args.jurisdiction), taxCategory: String(args.taxCategory), rate, validFrom };
        // One rate per first day: saving the same day again replaces it.
        const id = typeof args.id === "string" ? args.id : null;
        const current = id ? store.get("TaxRate", id) : (store.all("TaxRate").find((other) => other.validFrom === validFrom && other.taxCategory === fields.taxCategory) ?? null);
        if (id && !current) return { taxRate: null, errors: [error("NOT_FOUND", null, "No tax rate has this id.", ["id"])] };
        if (current && id && typeof args.version === "number" && args.version !== current.version) {
          return { taxRate: current, errors: [error("CONFLICT", "version_old", "The tax rate was changed in the meantime.", null)] };
        }
        savedOf(store).add("tax");
        if (current) {
          Object.assign(current, fields, { updatedAt: now, version: Number(current.version) + 1 });
          return { taxRate: current, errors: [] };
        }
        return { taxRate: store.put({ __typename: "TaxRate", id: newId(), createdAt: now, updatedAt: now, version: 1, ...fields }), errors: [] };
      },
    },
  };
}

/**
 * Moves the example visits of alpha to today and tomorrow in the zone of its location, so the start page has visits
 * of today and the time zone preview has visits ahead.
 */
export function visitsAroundToday(store: Store, locationId: string, zone: string, toUtc: (date: string, time: string, zone: string) => Date, today: string): void {
  const times = ["09:00", "10:00", "11:30", "13:30", "15:00", "16:00"];
  const visits = store.all("Appointment");
  visits.forEach((visit, index) => {
    const date = index % 2 === 0 ? today : new Date(Date.parse(`${today}T12:00:00Z`) + MS_PER_DAY).toISOString().slice(0, 10);
    const starts = toUtc(date, times[index % times.length], zone);
    const minutes = index % 3 === 0 ? 90 : 60;
    Object.assign(visit, {
      startsAt: starts.toISOString(),
      endsAt: new Date(starts.getTime() + minutes * 60_000).toISOString(),
      location: { __ref: "Location", id: locationId },
    });
  });
}
