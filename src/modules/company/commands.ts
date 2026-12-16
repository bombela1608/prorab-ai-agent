import { z } from "zod";
import { defineCommand, ok, refused, refusedWith } from "@/platform/commands";
import type { Transaction } from "@/platform/db";
import { newId } from "@/platform/ids";
import { businessHoursSchema } from "./business-hours";
import { isSettingKey, SETTINGS } from "./settings";

/** Longest name of a location. See "Texts" in docs/milestones/README.md#values. */
export const LOCATION_NAME_MAX = 200;

const timeZone = z.string().refine((value) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
});

const address = z
  .object({
    line1: z.string().trim().min(1).max(LOCATION_NAME_MAX),
    line2: z.string().trim().max(LOCATION_NAME_MAX).nullish(),
    city: z.string().trim().min(1).max(LOCATION_NAME_MAX),
    region: z.string().trim().min(1).max(LOCATION_NAME_MAX),
    postalCode: z.string().trim().min(1).max(LOCATION_NAME_MAX),
    country: z.string().regex(/^[A-Z]{2}$/),
  })
  .strict();

const locationInput = z
  .object({
    name: z.string().trim().min(1).max(LOCATION_NAME_MAX),
    address,
    timeZone,
    businessHours: businessHoursSchema,
  })
  .strict();

type LocationRow = Awaited<ReturnType<Transaction["location"]["findFirstOrThrow"]>>;

const versionOld = (current: LocationRow) =>
  refusedWith(current, {
    code: "CONFLICT",
    reason: "version_old",
    message: "The location was changed in the meantime.",
  });

const notFound = refused({ code: "NOT_FOUND", message: "No location has this id.", field: ["id"] });

async function nameTaken(tx: Transaction, name: string, exceptId: string | undefined) {
  const other = await tx.location.findFirst({ where: { name, id: exceptId ? { not: exceptId } : undefined }, select: { id: true } });
  return other !== null;
}

/** Creates a location, or changes one. The address is always needed. */
export const saveLocation = defineCommand({
  name: "location.save",
  permission: "location.manage",
  input: z.object({ id: z.uuid().nullish(), input: locationInput, version: z.number().int().nullish() }),
  async run({ tx, tenantId, now }, { id, input, version }) {
    if (await nameTaken(tx, input.name, id ?? undefined)) {
      return refused({ code: "VALIDATION", reason: "taken", message: "Another location has this name.", field: ["input", "name"] });
    }
    const data = { name: input.name, address: input.address, timeZone: input.timeZone, businessHours: input.businessHours };

    if (!id) {
      return ok(await tx.location.create({ data: { id: newId(), tenantId, ...data, createdAt: now, updatedAt: now } }));
    }
    const current = await tx.location.findUnique({ where: { id } });
    if (!current) return notFound;
    if (version != null && version !== current.version) return versionOld(current);
    return ok(await tx.location.update({ where: { id }, data: { ...data, updatedAt: now, version: { increment: 1 } } }));
  },
});

/** Archives a location. The last location of a company stays. */
export const archiveLocation = defineCommand({
  name: "location.archive",
  permission: "location.manage",
  input: z.object({ id: z.uuid(), version: z.number().int().nullish() }),
  async run({ tx, now }, { id, version }) {
    const current = await tx.location.findUnique({ where: { id } });
    if (!current) return notFound;
    if (version != null && version !== current.version) return versionOld(current);
    if (current.archivedAt) return ok(current);
    const active = await tx.location.count({ where: { archivedAt: null } });
    if (active <= 1) {
      return refusedWith(current, {
        code: "GUARD_FAILED",
        reason: "last_location",
        message: "The last location cannot be archived.",
      });
    }
    // MVP-B7 adds the check for open visits, with the table of visits.
    return ok(await tx.location.update({ where: { id }, data: { archivedAt: now, updatedAt: now, version: { increment: 1 } } }));
  },
});

/** Sets one setting of the catalog in settings.ts. */
export const setTenantSetting = defineCommand({
  name: "tenant.setting.set",
  permission: "tenant.manage",
  input: z.object({ key: z.string(), value: z.unknown() }),
  async run({ tx, tenantId, now }, { key, value }) {
    if (!isSettingKey(key)) {
      return refused({ code: "VALIDATION", reason: "invalid", message: `The setting ${key} does not exist.`, field: ["key"] });
    }
    const parsed = SETTINGS[key].value.safeParse(value);
    if (!parsed.success) {
      return refused({ code: "VALIDATION", reason: "invalid", message: `The value does not fit the setting ${key}.`, field: ["value"] });
    }
    await tx.tenantSetting.upsert({
      where: { tenantId_key: { tenantId, key } },
      create: { id: newId(), tenantId, key, value: parsed.data, createdAt: now, updatedAt: now },
      update: { value: parsed.data, updatedAt: now, version: { increment: 1 } },
    });
    return ok({ key, value: parsed.data });
  },
});
