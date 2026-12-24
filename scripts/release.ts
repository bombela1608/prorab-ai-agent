// `npm run release`: puts the current commit online (MVP-I5). A person approves every release (.github/workflows/release.yml).
//   1. the base stack: zone, DNS records, email domain, image repository
//   2. the image of the commit, built for ARM and pushed to the repository
//   3. the migrations, with the new image, before the new version starts (a migration works with the old and the new one)
//   4. the main stack with the new image; ECS starts it next to the old one and goes back if /health does not answer
//   5. the checks of scripts/release-check.ts; if one fails, the version that ran before starts again
//   6. a fresh copy of the demo company, in a release task of the new version; the release waits for it only when it
//      may not list tasks, so the next release could not wait for it
// The first release creates the services without tasks, prepares the database, then starts them.
// `npm run release -- --back <commit>` starts an older image again, without migrations. docs/operations.md has the rest.
// `npm run release -- staging|production` names the target; production is the default (scripts/release-target.ts).
import { execFileSync, spawnSync } from "node:child_process";
import { Resolver } from "node:dns/promises";
import { appendFileSync, readFileSync } from "node:fs";
import { BASE_STACK, MAIN_STACK, REGION } from "../infra/names";
import { IMAGE_TAG_LENGTH, imageTagOf } from "./image-tag";
import {
  DEMO_BUILD_COMMAND,
  DEMO_BUILD_IN_JOB,
  demoBuildMode,
  demoBuildModeLine,
  demoBuildReport,
  demoBuildStarted,
  type DemoBuildMode,
  DEMO_TASK_MARK,
  imageExists as readImageExists,
  MIGRATIONS,
  RELEASE_TASK_MARK,
  runningReleaseTasks,
  TaskStillRunsError,
  waitForDemoBuilds,
  waitForStop,
  type TaskJob,
  type TaskState,
} from "./release-task";
import { productionRefusal, releaseTargetOf, REQUIRE_STAGING_VARIABLE, STAGING_NOT_BUILT, STAGING_STACK, STAGING_VERSION_OUTPUT, stagingRequired } from "./release-target";
import { checkDemo, checkHealth, checkRelease, demoAfterBuildLine, releaseOutcome, reportLines, summary } from "./release-check";
import { readStackOutputs, type Outputs } from "./stack-outputs";

/** The domain of the platform, in one place: infra/cdk.json. */
const DOMAIN = (JSON.parse(readFileSync("infra/cdk.json", "utf8")) as { context: { domain: string } }).context.domain;

/**
 * Public resolvers that ask the name servers of the domain. The computer's own resolver can keep the old name servers
 * for up to 2 days after they moved, which would stop a release that could run.
 */
const PUBLIC_RESOLVERS = ["8.8.8.8", "1.1.1.1"];
/** The release task's container and its command (infra/stack.ts, scripts/release-database.ts). */
const RELEASE_CONTAINER = "release";
const DATABASE_COMMAND = ["npm", "run", "release:database"];
/** The person who gets the alarms; their address stays out of Git. */
const ALARM_EMAIL_VARIABLE = "ALARM_EMAIL";
/** The tasks of ECS run on ARM (infra/stack.ts). */
const IMAGE_PLATFORM = "linux/arm64";
/** Fields of a task definition that ECS sets itself and refuses when a new revision is registered. */
const READ_ONLY_TASK_FIELDS = ["taskDefinitionArn", "revision", "status", "requiresAttributes", "compatibilities", "registeredAt", "registeredBy", "deregisteredAt"];


function run(command: string, args: string[], options: { cwd?: string; input?: string } = {}) {
  const result = spawnSync(command, args, { stdio: [options.input ? "pipe" : "inherit", "inherit", "inherit"], input: options.input, cwd: options.cwd });
  if (result.status !== 0) throw new Error(`${command} ${args.slice(0, 3).join(" ")} failed with exit code ${result.status}.`);
}

function output(command: string, args: string[]): string {
  return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

const aws = (args: string[]) => output("aws", [...args, "--region", REGION, "--output", "json"]);

function stackOutputs(stack: string): Outputs | undefined {
  return readStackOutputs(stack, (name) => aws(["cloudformation", "describe-stacks", "--stack-name", name]));
}

function deploy(stack: string, context: Record<string, string> = {}) {
  const flags = Object.entries(context).flatMap(([name, value]) => ["-c", `${name}=${value}`]);
  run("npx", ["cdk", "deploy", stack, "--require-approval", "never", ...flags], { cwd: "infra" });
}

function imageExists(repository: string, tag: string): boolean {
  return readImageExists(() => aws(["ecr", "describe-images", "--repository-name", repository.split("/").pop()!, "--image-ids", `imageTag=${tag}`]));
}

function pushImage(repository: string, tag: string) {
  if (imageExists(repository, tag)) {
    console.log(`The image ${tag} is already in the repository.`);
    return;
  }
  const registry = repository.split("/")[0];
  run("docker", ["login", "--username", "AWS", "--password-stdin", registry], { input: output("aws", ["ecr", "get-login-password", "--region", REGION]) });
  // docker build, without the buildx plugin: --platform needs an ARM machine or emulation in Docker.
  run("docker", ["build", "--platform", IMAGE_PLATFORM, "--build-arg", `APP_VERSION=${tag}`, "--tag", `${repository}:${tag}`, "."]);
  run("docker", ["push", `${repository}:${tag}`]);
}

/** A revision of the release task with the given image, so the migrations run with the new version before it starts. */
function releaseTaskWith(main: Outputs, image: string, tag: string): string {
  const { taskDefinition } = JSON.parse(aws(["ecs", "describe-task-definition", "--task-definition", main.ReleaseTaskDefinition])) as { taskDefinition: Record<string, unknown> };
  for (const field of READ_ONLY_TASK_FIELDS) delete taskDefinition[field];
  const containers = taskDefinition.containerDefinitions as { name: string; image: string; environment: { name: string; value: string }[] }[];
  for (const container of containers) {
    container.image = image;
    container.environment = container.environment.map((entry) => (entry.name === "APP_VERSION" ? { ...entry, value: tag } : entry));
  }
  const registered = JSON.parse(aws(["ecs", "register-task-definition", "--cli-input-json", JSON.stringify(taskDefinition)])) as { taskDefinition: { taskDefinitionArn: string } };
  return registered.taskDefinition.taskDefinitionArn;
}

/** Starts the release task with a command in the network of the database, marked with `mark`, and gives its ARN. */
function startReleaseTask(main: Outputs, taskDefinition: string, command: readonly string[], mark: string): string {
  const network = { awsvpcConfiguration: { subnets: main.ReleaseSubnets.split(","), securityGroups: [main.ReleaseSecurityGroup], assignPublicIp: "ENABLED" } };
  const overrides = { containerOverrides: [{ name: RELEASE_CONTAINER, command }] };
  const started = JSON.parse(
    aws(["ecs", "run-task", "--cluster", main.ClusterName, "--launch-type", "FARGATE", "--started-by", mark, "--task-definition", taskDefinition, "--network-configuration", JSON.stringify(network), "--overrides", JSON.stringify(overrides)]),
  ) as { tasks: { taskArn: string }[] };
  const task = started.tasks[0]?.taskArn;
  if (!task) throw new Error(`The release task for ${command.join(" ")} did not start.`);
  return task;
}

/** The state of a release task, as ECS describes it. */
function describeTask(main: Outputs, task: string): TaskState {
  const { tasks } = JSON.parse(aws(["ecs", "describe-tasks", "--cluster", main.ClusterName, "--tasks", task])) as { tasks: { lastStatus: string; containers: { exitCode?: number }[]; stoppedReason?: string }[] };
  return { lastStatus: tasks[0].lastStatus, exitCode: tasks[0].containers[0]?.exitCode, stoppedReason: tasks[0].stoppedReason };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Starts the release task with a command and waits for its end, or for the wait of `job`. */
async function runReleaseTask(main: Outputs, taskDefinition: string, command: readonly string[], job: TaskJob): Promise<TaskState> {
  const task = startReleaseTask(main, taskDefinition, command, RELEASE_TASK_MARK);
  return waitForStop(() => describeTask(main, task), sleep, Date.now, job);
}

/**
 * Runs the database part of a release and waits for its end. Returns how the release builds its demo copy: in the
 * background only when the release role can list tasks, so the next release can wait for that build.
 */
async function prepareDatabase(main: Outputs, taskDefinition: string): Promise<DemoBuildMode> {
  // The demo build of the release before may still run: no migration runs beside it.
  const listDemo = () => aws(["ecs", "list-tasks", "--cluster", main.ClusterName, "--started-by", DEMO_TASK_MARK, "--desired-status", "RUNNING"]);
  const mode = demoBuildMode(await waitForDemoBuilds(listDemo, (task) => describeTask(main, task), sleep, console.warn));
  // A release task that outlasted the wait of an earlier release may still be migrating: a second one beside it would not be safe.
  const taskArns = runningReleaseTasks(() => aws(["ecs", "list-tasks", "--cluster", main.ClusterName, "--started-by", RELEASE_TASK_MARK, "--desired-status", "RUNNING"]), console.warn) ?? [];
  if (taskArns.length > 0) throw new Error(`A release task still runs (${taskArns.join(", ")}). Wait until it stops, then release again.`);
  console.log("Migrations are running…");
  const stopped = await runReleaseTask(main, taskDefinition, DATABASE_COMMAND, MIGRATIONS);
  if (stopped.exitCode !== 0) throw new Error(`The migrations failed (exit code ${stopped.exitCode ?? "none"}: ${stopped.stoppedReason ?? ""}). See the Release log group in CloudWatch. The old version keeps running.`);
  return mode;
}

/**
 * Builds a fresh copy of the demo company in a release task of the new version, after the update and the checks: the
 * worker of the old version is stopped then, so no worker runs the events of the copy in build except its own (#631).
 * In mode `background` the release starts it and ends (about 9 minutes less): the copy at `demo` serves until the new
 * one is complete, and the next release waits for it before its migrations. In mode `wait` the release waits for it,
 * as the next release could not. A failed or slow build is reported, and the release still ends well.
 */
async function buildDemo(main: Outputs, mode: DemoBuildMode) {
  const modeLine = demoBuildModeLine(mode);
  console.log(modeLine);
  jobSummary(`\n${modeLine}\n`);
  const task = startReleaseTask(main, main.ReleaseTaskDefinition, DEMO_BUILD_COMMAND, DEMO_TASK_MARK);
  if (mode === "background") {
    const line = demoBuildStarted(task);
    console.log(line);
    jobSummary(`\n${line}\n`);
    return;
  }
  console.log("The demo company is being built…");
  const result = await waitForStop(() => describeTask(main, task), sleep, Date.now, DEMO_BUILD_IN_JOB).catch((error: unknown) => {
    if (error instanceof TaskStillRunsError) return error;
    throw error;
  });
  const { line } = demoBuildReport(result);
  console.log(line);
  jobSummary(`\n${line.replace(/^::error title=Demo company::/, "")}\n`);
  // The copy once more, now that the release waited for its build. Reported only: the new version stays online.
  const after = demoAfterBuildLine(await checkDemo(fetch, `https://app.${DOMAIN}`));
  console.log(after);
  jobSummary(`\n${after.replace(/^::error title=Demo company::/, "")}\n`);
}

/** The version that runs now: APP_VERSION of the current release task, which each update sets with the image. */
function runningVersion(main: Outputs): string | undefined {
  const { taskDefinition } = JSON.parse(aws(["ecs", "describe-task-definition", "--task-definition", main.ReleaseTaskDefinition])) as {
    taskDefinition: { containerDefinitions: { environment?: { name: string; value: string }[] }[] };
  };
  return taskDefinition.containerDefinitions[0]?.environment?.find((entry) => entry.name === "APP_VERSION")?.value;
}

/** Adds Markdown to the summary of the job on GitHub. Elsewhere it does nothing. */
function jobSummary(markdown: string) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) appendFileSync(file, markdown);
}

/**
 * Checks the pages that a person opens first (scripts/release-check.ts). If one fails, it starts `previous` again, the
 * path of `--back`, and throws, so the job fails with the summary. Migrations stay: each works with the old version.
 */
async function checkOrGoBack(tag: string, previous: string | undefined, alarmEmail: string) {
  const app = `https://app.${DOMAIN}`;
  const results = await checkRelease(fetch, app, tag);
  for (const line of reportLines(results)) console.log(line);
  const outcome = releaseOutcome(results, tag, previous);
  if (outcome.ok) {
    jobSummary(summary(results, outcome.text));
    console.log(outcome.text);
    // A problem of the demo copy is an error on the run page, never a reason to go back: the release builds a copy next.
    for (const problem of outcome.demoProblems) console.log(`::error title=Demo company::${problem.name}: ${problem.detail}. The release builds a copy now.`);
    return;
  }
  let text = outcome.text;
  if (outcome.rollbackTo) {
    console.log(text);
    deploy(MAIN_STACK, { alarmEmail, imageTag: outcome.rollbackTo });
    // An older image may answer without a version, so only `ok` counts here.
    const back = await checkHealth(fetch, app, undefined);
    text += back.ok ? ` Version ${outcome.rollbackTo} runs again.` : ` After going back, /health still fails (${back.detail}). Look at ECS now.`;
  }
  jobSummary(summary(results, text));
  throw new Error(`${reportLines(results).filter((line) => line.startsWith("FAIL")).join("\n")}\n${text}`);
}

/**
 * The certificate of app.<domain> is checked through the zone, so the registrar must already use its name servers.
 * Otherwise the main stack would wait up to 72 hours for the certificate and then fail.
 */
async function nameServersMoved(base: Outputs): Promise<boolean> {
  const wanted = base.NameServers.split(" ").map((server) => server.replace(/\.$/, "").toLowerCase()).sort();
  const resolver = new Resolver();
  resolver.setServers(PUBLIC_RESOLVERS);
  const actual = (await resolver.resolveNs(DOMAIN).catch(() => [] as string[])).map((server) => server.replace(/\.$/, "").toLowerCase()).sort();
  return wanted.length > 0 && wanted.join() === actual.join();
}

function commit(): string {
  if (output("git", ["status", "--porcelain"])) throw new Error("Commit or stash your changes first: the image is named after the commit.");
  return output("git", ["rev-parse", `--short=${IMAGE_TAG_LENGTH}`, "HEAD"]);
}

async function main() {
  if (releaseTargetOf(process.argv.slice(2)) === "staging") throw new Error(STAGING_NOT_BUILT);
  const back = process.argv.indexOf("--back");
  const alarmEmail = process.env[ALARM_EMAIL_VARIABLE];
  if (!alarmEmail) throw new Error(`Set ${ALARM_EMAIL_VARIABLE} to the address that gets the alarms.`);
  console.log(`Account ${JSON.parse(aws(["sts", "get-caller-identity"])).Account}, region ${REGION}.`);

  if (back !== -1) {
    // The full SHA that GitHub shows works too: the image is named after its first IMAGE_TAG_LENGTH characters.
    const tag = imageTagOf(process.argv[back + 1]);
    const base = stackOutputs(BASE_STACK);
    if (!tag || !base || !imageExists(base.Repository, tag)) {
      throw new Error(`Give a commit whose image is in the repository, at least ${IMAGE_TAG_LENGTH} characters of it: npm run release -- --back <commit>.`);
    }
    deploy(MAIN_STACK, { alarmEmail, imageTag: tag });
    // An older image may answer without a version, so only `ok` counts here. Going back never goes back again.
    const health = await checkHealth(fetch, `https://app.${DOMAIN}`, undefined);
    if (!health.ok) throw new Error(`Version ${tag} was started, but /health fails: ${health.detail}. Look at ECS now.`);
    console.log(`Version ${tag} runs again.`);
    return;
  }

  const tag = commit();
  // Going back above starts a version that was released before, so only a new version needs staging.
  const refusal = productionRefusal(tag, stagingRequired(process.env[REQUIRE_STAGING_VARIABLE]), () => {
    const staging = stackOutputs(STAGING_STACK);
    return staging && (staging[STAGING_VERSION_OUTPUT] ?? "");
  });
  if (refusal) throw new Error(refusal);
  deploy(BASE_STACK);
  const base = stackOutputs(BASE_STACK)!;
  if (!(await nameServersMoved(base))) {
    console.log(`The base stack is ready. Set these name servers for ${DOMAIN} at the registrar, then run npm run release again:\n${base.NameServers.split(" ").join("\n")}`);
    console.log("While the domain is elsewhere, copy the DkimRecord outputs of the base stack to its DNS (docs/operations.md).");
    return;
  }
  pushImage(base.Repository, tag);

  let main = stackOutputs(MAIN_STACK);
  // The version to go back to if the checks after the update fail. The first release has none.
  const previous = main ? runningVersion(main) : undefined;
  let mode: DemoBuildMode;
  if (!main) {
    // First release: the services exist without tasks until the database has its tables and the login of the application.
    deploy(MAIN_STACK, { alarmEmail, imageTag: tag, running: "false" });
    main = stackOutputs(MAIN_STACK)!;
    mode = await prepareDatabase(main, main.ReleaseTaskDefinition);
  } else {
    mode = await prepareDatabase(main, releaseTaskWith(main, `${base.Repository}:${tag}`, tag));
  }
  deploy(MAIN_STACK, { alarmEmail, imageTag: tag });
  console.log(`Version ${tag} runs. The sign-up code is in the secret ${main.SignUpCodeSecret}.`);
  // The checks see the copy at demo with the new version. A failed check goes back, and no copy is built.
  await checkOrGoBack(tag, previous, alarmEmail);
  // The outputs again: the update made a new revision of the release task, with the new image.
  await buildDemo(stackOutputs(MAIN_STACK)!, mode);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
