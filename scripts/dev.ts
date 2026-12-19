// `npm run dev`: starts the local stack of compose.yaml, prepares database and bucket, then runs the application and the worker.
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync } from "node:fs";

const ENV_FILE = ".env.local";

function run(command: string, args: string[]) {
  execFileSync(command, args, { stdio: "inherit" });
}

if (!existsSync(ENV_FILE)) {
  copyFileSync(".env.example", ENV_FILE);
  console.log(`Created ${ENV_FILE} from .env.example.`);
}
process.loadEnvFile(ENV_FILE);

run("docker", ["compose", "up", "--detach", "--wait"]);
run("npx", ["prisma", "migrate", "deploy"]);
run("npx", ["tsx", "scripts/create-bucket.ts"]);

const child = spawn(
  "npx",
  [
    "concurrently",
    "--kill-others",
    "--names",
    "app,worker,codegen,widget",
    "next dev",
    "tsx watch src/worker.ts",
    "graphql-codegen --config codegen.ts --watch",
    "tsx scripts/build-widget.ts --watch",
  ],
  { stdio: "inherit" },
);
child.on("exit", (code) => process.exit(code ?? 0));
