import { errorReporterContract } from "./contract";
import { createFakeErrorReporter } from "./fake";

const reporter = createFakeErrorReporter({ version: "test-1" });

errorReporterContract("fake", () => ({ reporter, last: () => reporter.reports.at(-1), version: "test-1" }));
