import type { Transaction } from "@/platform/db";
import { eventBusContract } from "./contract";
import { createFakeEventBus } from "./fake";

const bus = createFakeEventBus();

eventBusContract("fake", () => ({ bus, committed: (run) => run({} as Transaction) }));
