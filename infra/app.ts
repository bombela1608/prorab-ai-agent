// The CDK app of the MVP online (MVP-I5). `npm run release` deploys it; docs/operations.md explains the values.
import * as cdk from "aws-cdk-lib";
import { BaseStack } from "./base";
import { ProrabStack } from "./stack";

/** One environment in the MVP, in this region (MVP-I5, decided). */
export const REGION = "us-east-1";
/** Names of the stacks, which `npm run release` reads. */
export const BASE_STACK = "ProrabBase";
export const MAIN_STACK = "Prorab";

const app = new cdk.App();
const env = { account: process.env.CDK_DEFAULT_ACCOUNT, region: REGION };
const value = (name: string) => app.node.tryGetContext(name) as string | undefined;
// The domain is in infra/cdk.json; the others come from `npm run release`.
const domain = value("domain");
if (!domain) throw new Error("infra/cdk.json has no domain.");
const base = new BaseStack(app, BASE_STACK, { env, domain });

// The main stack needs its values only when it is deployed or shown, not when only the base stack is deployed.
const [alarmEmail, imageTag] = [value("alarmEmail"), value("imageTag")];
if (alarmEmail && imageTag) {
  new ProrabStack(app, MAIN_STACK, { env, domain, zone: base.zone, alarmEmail, imageTag, running: value("running") !== "false" });
}
