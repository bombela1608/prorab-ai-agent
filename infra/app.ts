// The CDK app of the MVP online (MVP-I5). Run from infra/: `npx cdk deploy -c domain=… -c alarmEmail=… -c imageTag=…`.
// `npm run release` passes the values; docs/operations.md explains them.
import * as cdk from "aws-cdk-lib";
import { ProrabStack } from "./stack";

/** One environment in the MVP, in this region (MVP-I5, decided). */
const REGION = "us-east-1";

const app = new cdk.App();
const value = (name: string) => {
  const given = app.node.tryGetContext(name) as string | undefined;
  if (!given) throw new Error(`Give -c ${name}=… (see docs/operations.md).`);
  return given;
};

new ProrabStack(app, "Prorab", {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: REGION },
  domain: value("domain"),
  alarmEmail: value("alarmEmail"),
  imageTag: value("imageTag"),
});
