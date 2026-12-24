import { AsyncLocalStorage } from "node:async_hooks";
import { db, type Database, type Transaction } from "@/platform/db";
import { isUuid } from "@/platform/ids";

// How long one transaction of a company may run. Long work is split into jobs of the worker.
export const TENANT_TRANSACTION_TIMEOUT_MS = 30_000;

type Scope = { kind: "tenant"; tenantId: string; readOnly: boolean; tx: Transaction } | { kind: "system"; tx: Transaction } | { kind: "purge"; tenantId: string; tx: Transaction };

const open = new AsyncLocalStorage<Scope>();

/** Set for the whole of a request of a demo session: every withTenant inside it is read-only (PILOT-B11). */
const readOnlyRequest = new AsyncLocalStorage<true>();

/**
 * Runs the function so that every withTenant inside it reads as `app_demo`, as with `readOnly`, also where the code
 * passes no option. A request of a demo session runs in it. Cost: none.
 */
export function readOnlyScope<T>(run: () => T): T {
  return readOnlyRequest.run(true, run);
}

/** The database roles of withTenant (docs/multi-tenancy.md#isolation). */
const RUNTIME_ROLE = "app_runtime";
const DEMO_ROLE = "app_demo";

const scopeName = (scope: Scope): string => ({ tenant: "withTenant", system: "asSystem", purge: "asPurge" })[scope.kind];

/** Thrown when code mixes companies, or mixes company work with system work, in one call chain. A defect. */
export class TenantScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TenantScopeError";
  }
}

export interface ScopeOptions {
  /** The database to use. Tests give their own. */
  database?: Database;
}

export interface TenantOptions extends ScopeOptions {
  /**
   * Reads as `app_demo` in place of `app_runtime`: a demo session (PILOT-B11). The database then answers only for a
   * company with `is_demo`, and refuses every change.
   */
  readOnly?: boolean;
}

/** Does this code run inside a transaction of withTenant, withPlatform or the like? */
export const insideTransaction = (): boolean => open.getStore() !== undefined;

/**
 * Runs the function inside one transaction of the company, as `app_runtime` with `app.tenant_id` set, or as `app_demo`
 * with `readOnly` or inside readOnlyScope. Row-level security limits every query to this company. A call inside another call for the same
 * company uses the same transaction; a call for another company throws, and so does a `readOnly` call inside one that
 * may write. Cost: one transaction and two `set_config` statements.
 */
export async function withTenant<T>(tenantId: string, run: (tx: Transaction) => Promise<T>, options: TenantOptions = {}): Promise<T> {
  const readOnly = options.readOnly === true || readOnlyRequest.getStore() === true;
  const current = open.getStore();
  if (current) {
    if (current.kind === "tenant" && current.tenantId === tenantId) {
      // A read-only call must never inherit the right to write. The other way round is safe: it stays read-only.
      if (readOnly && !current.readOnly) throw new TenantScopeError("withTenant with readOnly was called inside withTenant that may write.");
      return run(current.tx);
    }
    throw new TenantScopeError(
      current.kind === "tenant" ? "withTenant was called for another company inside withTenant." : `withTenant was called inside ${scopeName(current)}.`,
    );
  }
  // The id is checked before it reaches the database, so a wrong value can never select a company.
  if (!isUuid(tenantId)) throw new TenantScopeError("withTenant needs the id of a company as a UUID.");

  const role = readOnly ? DEMO_ROLE : RUNTIME_ROLE;
  return (options.database ?? db()).$transaction(
    async (tx) => {
      await tx.$executeRaw`select set_config('role', ${role}, true), set_config('app.tenant_id', ${tenantId}, true)`;
      return open.run({ kind: "tenant", tenantId, readOnly, tx }, () => run(tx));
    },
    { timeout: TENANT_TRANSACTION_TIMEOUT_MS, maxWait: TENANT_TRANSACTION_TIMEOUT_MS },
  );
}

/**
 * Runs the function inside one transaction as `app_system`: finding companies, creating them, signing people in, reading queues.
 * It cannot read company tables. A call inside asSystem uses the same transaction; inside withTenant it throws.
 */
export async function asSystem<T>(run: (tx: Transaction) => Promise<T>, options: ScopeOptions = {}): Promise<T> {
  const current = open.getStore();
  if (current) {
    if (current.kind === "system") return run(current.tx);
    throw new TenantScopeError(`asSystem was called inside ${scopeName(current)}.`);
  }
  return (options.database ?? db()).$transaction(
    async (tx) => {
      await tx.$executeRaw`select set_config('role', 'app_system', true)`;
      return open.run({ kind: "system", tx }, () => run(tx));
    },
    { timeout: TENANT_TRANSACTION_TIMEOUT_MS, maxWait: TENANT_TRANSACTION_TIMEOUT_MS },
  );
}

/**
 * Runs the function inside one transaction as `app_purge` for the company. The database is the purge login's own, which
 * only the purge job has (docs/multi-tenancy.md). Row-level security lets it delete rows of the company only while the
 * company is in `purging`, and read no content. Cost: one transaction and two `set_config` statements.
 */
export async function asPurge<T>(tenantId: string, database: Database, run: (tx: Transaction) => Promise<T>): Promise<T> {
  if (open.getStore()) throw new TenantScopeError("asPurge was called inside withTenant, asSystem or asPurge.");
  if (!isUuid(tenantId)) throw new TenantScopeError("asPurge needs the id of a company as a UUID.");
  return database.$transaction(
    async (tx) => {
      await tx.$executeRaw`select set_config('role', 'app_purge', true), set_config('app.tenant_id', ${tenantId}, true)`;
      // Entered as a scope too, so a withTenant or asSystem inside it throws instead of opening a second transaction (#137).
      return open.run({ kind: "purge", tenantId, tx }, () => run(tx));
    },
    { timeout: TENANT_TRANSACTION_TIMEOUT_MS, maxWait: TENANT_TRANSACTION_TIMEOUT_MS },
  );
}

/**
 * Creates a company in one transaction: first as `app_system`, which may write the row of the company, then as
 * `app_runtime` inside the new company. If any part fails, no row of either remains. Only provisioning uses it.
 * Cost: one transaction and three `set_config` statements.
 */
export async function inNewCompany<T>(
  tenantId: string,
  system: (tx: Transaction) => Promise<void>,
  company: (tx: Transaction) => Promise<T>,
  options: ScopeOptions = {},
): Promise<T> {
  if (open.getStore()) throw new TenantScopeError("inNewCompany was called inside withTenant, asSystem or asPurge.");
  if (readOnlyRequest.getStore()) throw new TenantScopeError("inNewCompany was called inside readOnlyScope.");
  if (!isUuid(tenantId)) throw new TenantScopeError("inNewCompany needs the id of a company as a UUID.");
  return (options.database ?? db()).$transaction(
    async (tx) => {
      await tx.$executeRaw`select set_config('role', 'app_system', true)`;
      await open.run({ kind: "system", tx }, () => system(tx));
      await tx.$executeRaw`select set_config('role', 'app_runtime', true), set_config('app.tenant_id', ${tenantId}, true)`;
      return open.run({ kind: "tenant", tenantId, readOnly: false, tx }, () => company(tx));
    },
    { timeout: TENANT_TRANSACTION_TIMEOUT_MS, maxWait: TENANT_TRANSACTION_TIMEOUT_MS },
  );
}

export interface Company {
  id: string;
  slug: string;
  status: string;
}

/**
 * The status in which a company serves its customers: its chat answers, and emails go to its customers and to people
 * it invites. In `closing` the company is "Not available" to customers, as docs/multi-tenancy.md#life-of-a-company
 * says, since its staff can only read (#325, decided by team in owner's absence).
 */
export const SERVING_STATUS = "active";

/**
 * The statuses in which the records of a company no longer move by themselves: no timer fires and no event is handled,
 * so nothing new is written behind the purge. In every other status, `closing` too, they run, so a company that is
 * kept stays consistent (#325).
 */
export const STOPPED_STATUSES: readonly string[] = ["purging", "deleted"];

/** Returns the company with this slug, or null. Unknown and forbidden companies get the same answer from the caller. */
export async function findCompany(slug: string, options: ScopeOptions = {}): Promise<Company | null> {
  return asSystem((tx) => tx.tenant.findUnique({ where: { slug }, select: { id: true, slug: true, status: true } }), options);
}

/**
 * Holds a share lock on the row of the company until the end of the transaction. Every change that saves an amount, or
 * a record that carries the currency, takes it before it reads the currency; a change of the currency locks the row
 * for update first, so it waits for them and they wait for it, and no amount stays in the old currency (#114).
 * Cost: one statement.
 */
export async function lockCurrency(tx: Transaction, tenantId: string): Promise<void> {
  await tx.$executeRaw`select 1 from tenant where id = ${tenantId}::uuid for share`;
}
