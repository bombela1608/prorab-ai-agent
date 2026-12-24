// The CDK app of the MVP online (MVP-I5). `npm run release` deploys it; docs/operations.md explains the values.
import * as cdk from "aws-cdk-lib";
import { BaseStack } from "./base";
import { GitHubReleaseStack } from "./github";
import { BASE_STACK, GITHUB_STACK, MAIN_STACK, REGION } from "./names";
import { ProrabStack } from "./stack";

const app = new cdk.App();
const env = { account: process.env.CDK_DEFAULT_ACCOUNT, region: REGION };
const value = (name: string) => app.node.tryGetContext(name) as string | undefined;
// The domain is in infra/cdk.json; the others come from `npm run release`.
const domain = value("domain");
if (!domain) throw new Error("infra/cdk.json has no domain.");
// The values that Vercel gave the website project for the domain, also in infra/cdk.json.
const websiteVerification = app.node.tryGetContext("websiteVerification") as string[] | undefined;
const base = new BaseStack(app, BASE_STACK, { env, domain, websiteVerification });
// Deployed by hand: npx cdk deploy ProrabGitHub (docs/operations.md). The release deploys only the other two.
// The repositories that may release are in infra/cdk.json (githubRepositories), so a move of the repository is a reviewed change.
const githubRepositories = app.node.tryGetContext("githubRepositories") as string[] | undefined;
new GitHubReleaseStack(app, GITHUB_STACK, { env, repositories: githubRepositories });

// The main stack needs its values only when it is deployed or shown, not when only the base stack is deployed.
const [alarmEmail, imageTag] = [value("alarmEmail"), value("imageTag")];
if (alarmEmail && imageTag) {
  new ProrabStack(app, MAIN_STACK, { env, domain, zone: base.zone, emailFeedback: base.emailFeedback, alarmEmail, imageTag, running: value("running") !== "false" });
}
