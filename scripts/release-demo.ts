// The last part of `npm run release:database` in the release task: a fresh copy of the demo company for each release
// (PILOT-B11). It runs after the migrations and the logins, as the build uses the login of the application. A failed
// build does not stop the release.
import { spawnSync } from "node:child_process";
import { buildDemoCopy, DEMO_BUILD_COMMAND } from "./release-task";

const [command, ...args] = DEMO_BUILD_COMMAND;
buildDemoCopy(() => spawnSync(command, args, { stdio: "inherit" }).status, console.warn);
