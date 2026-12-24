import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { alphaLocationIdsOf, mockSession, mockStaffSchema, resetMock, type MockSession } from "./api";

// PILOT-F8.3 (#454): the service areas mock answers as saveServiceArea of PILOT-B6.5 (#448) does.

async function run<Data>(query: string, variables: Record<string, unknown> = {}, session: MockSession = mockSession("alpha", "Owner")!) {
  const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://test/"), session, idempotencyKey: null };
  const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue });
  if (result.errors) throw result.errors[0];
  return JSON.parse(JSON.stringify(result.data)) as Data;
}

interface Area {
  id: string;
  version: number;
  name: string;
  location: { id: string; name: string };
  postalCodes: string[];
  travelFee: { amount: string } | null;
}
interface Payload {
  serviceArea: Area | null;
  errors: { code: string; reason: string | null; field: string[] | null; details: { postalCodes?: string[] } | null }[];
}

const FIELDS = "id version name location { id name } postalCodes travelFee { amount }";
const LIST = `{ serviceAreas { ${FIELDS} } }`;
const SAVE = `mutation($id: ID, $name: String!, $locationId: ID!, $postalCodes: [String!]!, $travelFee: MoneyInput, $version: Int) {
  serviceAreaSave(id: $id, name: $name, locationId: $locationId, postalCodes: $postalCodes, travelFee: $travelFee, version: $version) {
    serviceArea { ${FIELDS} } errors { code reason field details }
  }
}`;

const list = async (session?: MockSession) => (await run<{ serviceAreas: Area[] }>(LIST, {}, session)).serviceAreas;
const save = async (variables: Record<string, unknown>, session?: MockSession) => (await run<{ serviceAreaSave: Payload }>(SAVE, variables, session)).serviceAreaSave;
const [NORTH, SOUTH] = ["North", "South"].map((name) => alphaLocationIdsOf([name])![0]);

beforeEach(() => resetMock());

describe("service areas mock", () => {
  it("has the example of alpha: North serves three codes, South none", async () => {
    expect(await list()).toEqual([expect.objectContaining({ name: "North", location: { id: NORTH, name: "North" }, postalCodes: ["90012", "90013", "90014"], travelFee: { amount: "0" } })]);
  });

  it("cleans the codes, gives each once, and keeps a new area and a change", async () => {
    const made = await save({ name: "South", locationId: SOUTH, postalCodes: [" 90802", "90802", "k1a  0b1 "] });
    expect(made.errors).toEqual([]);
    expect(made.serviceArea).toMatchObject({ version: 1, location: { id: SOUTH }, postalCodes: ["90802", "K1A 0B1"] });
    const changed = await save({ id: made.serviceArea!.id, version: 1, name: "South", locationId: SOUTH, postalCodes: [] });
    expect(changed.serviceArea).toMatchObject({ version: 2, postalCodes: [] });
    expect((await list()).map((area) => area.location.name)).toEqual(["North", "South"]);
  });

  it("refuses codes another location lists, naming them, but not those of the same location or an archived one", async () => {
    const taken = await save({ name: "South", locationId: SOUTH, postalCodes: ["90802", "90014", "90012"] });
    expect(taken.serviceArea).toBeNull();
    expect(taken.errors).toEqual([expect.objectContaining({ code: "VALIDATION", reason: "postal_code_taken", field: ["postalCodes"], details: { postalCodes: ["90012", "90014"] } })]);

    expect((await save({ name: "Downtown", locationId: NORTH, postalCodes: ["90012"] })).errors).toEqual([]);

    await run(`mutation($id: ID!) { locationArchive(id: $id) { errors { code } } }`, { id: NORTH });
    expect((await save({ name: "South", locationId: SOUTH, postalCodes: ["90012"] })).errors).toEqual([]);
  });

  it("refuses an empty or long code, a fee, a taken name and an old version", async () => {
    const reasons = async (variables: Record<string, unknown>) => (await save({ name: "South", locationId: SOUTH, postalCodes: [], ...variables })).errors.map((error) => error.reason);
    expect(await reasons({ postalCodes: [" "] })).toEqual(["required"]);
    expect(await reasons({ postalCodes: ["1234567890123"] })).toEqual(["too_long"]);
    expect(await reasons({ travelFee: { amount: "500", currency: "USD" } })).toEqual(["not_supported"]);
    expect(await reasons({ name: " " })).toEqual(["required"]);
    expect(await reasons({ name: "north", locationId: NORTH })).toEqual(["taken"]);
    const [north] = await list();
    expect((await save({ id: north.id, version: 0, name: "North", locationId: NORTH, postalCodes: [] })).errors).toEqual([expect.objectContaining({ code: "CONFLICT", reason: "version_old" })]);
  });

  it("lets a member limited to South read and change South only", async () => {
    const south = { ...mockSession("alpha", "Owner")!, locationIds: [SOUTH] };
    expect(await list(south)).toEqual([]);
    expect((await save({ name: "North", locationId: NORTH, postalCodes: [] }, south)).errors.map((error) => error.field)).toEqual([["locationId"]]);
    const [north] = await list();
    expect((await save({ id: north.id, name: "South", locationId: SOUTH, postalCodes: [] }, south)).errors.map((error) => error.code)).toEqual(["NOT_FOUND"]);
    expect((await save({ name: "South", locationId: SOUTH, postalCodes: ["90802"] }, south)).errors).toEqual([]);
  });
});
