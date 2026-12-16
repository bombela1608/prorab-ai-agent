import { errorReporterContract } from "./contract";
import type { ErrorReport } from "./index";
import { createLogErrorReporter } from "./log";

const written: ErrorReport[] = [];
const reporter = createLogErrorReporter({ version: "test-1", write: (report) => void written.push(report) });

errorReporterContract("log", () => ({ reporter, last: () => written.at(-1), version: "test-1" }));
