import {
  getNamedType,
  isEnumType,
  isListType,
  isNonNullType,
  isObjectType,
  isScalarType,
  type GraphQLField,
  type GraphQLObjectType,
  type GraphQLSchema,
} from "graphql";
import type { RequestContext } from "@/platform/context";
import { newId } from "@/platform/ids";
import { MOCK_NOW } from "./fixtures";
import { Generator, isNodeType, isRef, mockId, type Ref } from "./generate";
import { eventsFrom, mvpMachines, nextStatus, pilotMachines, type Machine } from "@/platform/transitions/table";

// The records of the mock, by company and type, and the generic answers for operations without their own mock.
// MVP-I1: no business rules; types, permissions, versions and the MVP transitions only.

export type MockRecord = Record<string, unknown> & { __typename: string; id: string };

type Directives = { auth?: { permission?: string }; transition?: { machine?: string; event?: string } };

export function directivesOf(field: GraphQLField<unknown, unknown>): Directives {
  return ((field.extensions as { directives?: Directives } | undefined)?.directives ?? {}) as Directives;
}

/** A transition operation: its machine, event, permission and the type of its record. */
export interface TransitionOperation {
  field: string;
  machine: string;
  event: string;
  permission: string;
  recordType: string;
}

/**
 * The workflows whose pilot rows the mock already follows, as PILOT_WORKFLOWS of src/platform/transitions/definitions.ts
 * for the server: an order goes on hold and is reworked (PILOT-B6.6, #450).
 */
const MOCK_PILOT_WORKFLOWS = ["sales_order"];

/** The MVP workflows, with the pilot rows of MOCK_PILOT_WORKFLOWS in their place. */
function mockMachines(): Map<string, Machine> {
  const pilot = pilotMachines(MOCK_PILOT_WORKFLOWS);
  return new Map([...mvpMachines()].map(([name, machine]) => [name, MOCK_PILOT_WORKFLOWS.includes(name) ? pilot.get(name)! : machine]));
}

/** What the schema says about records and transitions. Built once per schema. */
export class Catalog {
  readonly machineOfType = new Map<string, Machine>();
  readonly transitions = new Map<string, TransitionOperation>();
  /** For allowedEvents: the permission of each event, by machine. */
  readonly eventPermission = new Map<string, string>();

  constructor(readonly schema: GraphQLSchema) {
    const machines = mockMachines();
    const mutation = schema.getMutationType();
    for (const field of Object.values(mutation?.getFields() ?? {})) {
      const { transition, auth } = directivesOf(field);
      if (!transition?.machine || !transition.event) continue;
      const record = payloadRecord(field)?.type;
      const machine = machines.get(transition.machine);
      // A record without a status, such as the credit note of creditNoteIssue, is not the record of the workflow.
      if (!record || !record.getFields().status || !machine) continue;
      const recordType = record.name;
      this.machineOfType.set(recordType, machine);
      this.transitions.set(field.name, { field: field.name, machine: machine.name, event: transition.event, permission: auth?.permission ?? "", recordType });
      this.eventPermission.set(`${machine.name}:${transition.event}`, auth?.permission ?? "");
    }
  }

  /** Number of example records of a type: one per MVP status of its workflow, at least three. */
  countOf(typeName: string): number {
    const machine = this.machineOfType.get(typeName);
    return machine ? Math.max(machine.statuses.length, 3) : 3;
  }
}

/** The field of a payload that holds the record, such as `salesOrder` of SalesOrderPayload. */
export function payloadRecord(field: GraphQLField<unknown, unknown>): { name: string; type: GraphQLObjectType } | null {
  const payload = getNamedType(field.type);
  if (!isObjectType(payload) || !payload.getFields().errors) return null;
  const record = Object.values(payload.getFields()).find((candidate) => candidate.name !== "errors" && isObjectType(getNamedType(candidate.type)));
  return record ? { name: record.name, type: getNamedType(record.type) as GraphQLObjectType } : null;
}

/** The records of one company. */
export class Store {
  private readonly records = new Map<string, Map<string, MockRecord>>();
  private readonly singletons = new Map<string, unknown>();
  private clock = 0;
  readonly generator: Generator;

  constructor(
    readonly catalog: Catalog,
    /** False for a company without example records, such as beta. */
    withExamples: boolean,
    /** Records written by hand, by type, which replace the generated ones. */
    fixed: Record<string, MockRecord[]> = {},
  ) {
    this.generator = new Generator(
      catalog.schema,
      (typeName) => (fixed[typeName] ? fixed[typeName].length : withExamples ? catalog.countOf(typeName) : 0),
      (typeName, index) => fixed[typeName]?.[index]?.id ?? null,
    );
    for (const type of this.generator.nodes) {
      const map = new Map<string, MockRecord>();
      this.records.set(type.name, map);
      if (fixed[type.name]) {
        for (const record of fixed[type.name]) map.set(record.id, record);
        continue;
      }
      if (!withExamples) continue;
      const machine = catalog.machineOfType.get(type.name);
      const typeIndex = this.generator.typeIndex(type.name);
      for (let index = 0; index < catalog.countOf(type.name); index++) {
        const fixedFields: Record<string, unknown> = { id: mockId(typeIndex, index), version: 1 };
        // One record in every status of the MVP, so each page can be seen in each state.
        if (machine && type.getFields().status) fixedFields.status = machine.statuses[index % machine.statuses.length].toUpperCase();
        map.set(fixedFields.id as string, this.generator.object(type, index, 0, fixedFields) as MockRecord);
      }
    }
  }

  now(): string {
    return new Date(Date.parse(MOCK_NOW) + ++this.clock * 1000).toISOString();
  }

  all(typeName: string): MockRecord[] {
    return [...(this.records.get(typeName)?.values() ?? [])];
  }

  get(typeName: string, id: string): MockRecord | null {
    return this.records.get(typeName)?.get(id) ?? null;
  }

  put(record: MockRecord): MockRecord {
    if (!this.records.has(record.__typename)) this.records.set(record.__typename, new Map());
    this.records.get(record.__typename)!.set(record.id, record);
    return record;
  }

  remove(typeName: string, id: string): void {
    this.records.get(typeName)?.delete(id);
  }

  /** A record behind a link, or the value itself. */
  deref(value: unknown): unknown {
    if (Array.isArray(value)) return value.map((entry) => this.deref(entry)).filter((entry) => entry !== null);
    if (isRef(value)) return this.get(value.__ref, value.id);
    return value;
  }

  /** A fixed example object for a root field that is not a record, such as `onboarding` or `pricing`. */
  singleton(key: string, make: () => unknown): unknown {
    if (!this.singletons.has(key)) this.singletons.set(key, make());
    return this.singletons.get(key);
  }

  /** A new record of a type: example values, then the given fields. */
  create(type: GraphQLObjectType, fields: Record<string, unknown>): MockRecord {
    const now = this.now();
    const base = this.generator.object(type, this.all(type.name).length, 0, { id: newId(), version: 1, createdAt: now, updatedAt: now });
    return this.put({ ...base, ...fields } as MockRecord);
  }
}

/** The events this person can send now: from the MVP transitions of the status, and the permissions. */
export function allowedEvents(catalog: Catalog, record: MockRecord, session: RequestContext | null): string[] {
  const machine = catalog.machineOfType.get(record.__typename);
  if (!machine || typeof record.status !== "string") return [];
  return eventsFrom(machine, record.status.toLowerCase()).filter((event) => {
    const permission = catalog.eventPermission.get(`${machine.name}:${event}`);
    // As src/modules/schedule: "On my way" is offered only for a visit at an address, as appointmentDepart allows (#253).
    if (record.__typename === "Appointment" && event === "departed" && record.kind !== "ON_SITE") return false;
    // Events without an operation of their own, such as timers and provider messages, are not offered to people.
    return permission !== undefined && (session?.can(permission) ?? false);
  });
}

/** The next status of a record for an event, or null when the MVP transitions do not allow it. */
export function transitionTo(catalog: Catalog, record: MockRecord, event: string): string | null {
  const machine = catalog.machineOfType.get(record.__typename);
  if (!machine || typeof record.status !== "string") return null;
  return nextStatus(machine, record.status.toLowerCase(), event)?.toUpperCase() ?? null;
}

/**
 * Copies the values of an input onto a record: fields of the same name, and `<name>Id` or `<name>Ids` as links.
 * Nested inputs of other shapes are left out; the mock keeps no rules about them.
 */
export function applyInput(store: Store, type: GraphQLObjectType, record: MockRecord, input: Record<string, unknown>): void {
  const fields = type.getFields();
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || key === "id" || key === "version") continue;
    const direct = fields[key];
    if (direct) {
      const named = getNamedType(direct.type);
      if (isScalarType(named) || isEnumType(named)) record[key] = value;
      else if (isObjectType(named) && !named.getInterfaces().some((face) => face.name === "Node") && typeof value === "object" && value !== null) {
        // Example values first, so that fields the input does not carry, such as the item of a line, are filled.
        const fill = (entry: object, index: number) => ({ ...store.generator.object(named, index, 1), ...entry });
        record[key] = Array.isArray(value) ? value.map(fill) : fill(value, 0);
      }
      continue;
    }
    const link = /^(\w+?)(Id|Ids)$/.exec(key);
    const target = link ? fields[link[1]] ?? fields[`${link[1]}s`] : undefined;
    if (!target || value === null) {
      if (target) record[target.name] = null;
      continue;
    }
    const named = getNamedType(target.type);
    if (!isNodeType(named)) continue;
    const ref = (id: unknown): Ref => ({ __ref: named.name, id: String(id) });
    record[target.name] = isListType(isNonNullType(target.type) ? target.type.ofType : target.type) ? (value as unknown[]).map(ref) : ref(value);
  }
}
