import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { config } from "@/platform/config";

export type Database = PrismaClient;

/** A client inside an open transaction. Commands get this one. */
export type Transaction = Omit<PrismaClient, "$connect" | "$disconnect" | "$on" | "$transaction" | "$extends">;

/** Opens a client for the given database. Tests use it with their own database. */
export function createDatabase(url: string, options: { maxConnections?: number } = {}): Database {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: options.maxConnections }) });
}

// One client per process. In development the module is loaded again after each change, so the client is kept on globalThis.
const holder = globalThis as unknown as { prorabDatabase?: Database };

/** Returns the client of this process, made from DATABASE_URL. */
export function db(): Database {
  holder.prorabDatabase ??= createDatabase(config().DATABASE_URL);
  return holder.prorabDatabase;
}
