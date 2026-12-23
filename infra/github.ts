// Access of the release workflow (.github/workflows/release.yml) to AWS, without keys (MVP-I5).
// GitHub gives each run a short-lived OIDC token; only a job in the environment `production` of this repository can trade it
// for this role. The environment allows only the branch main and waits for a person's approval (docs/operations.md).
// This stack is deployed by hand from an administrator's computer, never by a release, so a release cannot widen its own access.
import * as cdk from "aws-cdk-lib";
import * as iam from "aws-cdk-lib/aws-iam";
import type { Construct } from "constructs";
import { REPOSITORY_NAME } from "./base";
import { BASE_STACK, MAIN_STACK } from "./names";

/**
 * The repository whose workflow may release, unless infra/cdk.json names others in `githubRepositories`. While the
 * repository moves to an organization (docs/operations.md#moving-the-repository-to-an-organization), the list holds the
 * old and the new name; after the move, only the new one.
 */
export const GITHUB_REPOSITORY = "bombela1608/prorab-ai-agent";
/** owner/name, as GitHub writes it in the `sub` of its tokens. */
const REPOSITORY_FORMAT = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;

export interface GitHubReleaseProps extends cdk.StackProps {
  /** The repositories whose environment production may take the role. */
  repositories?: string[];
}

/** The `sub` values of the tokens that may take the role: one per repository. */
export function trustedSubjects(repositories: string[]): string[] {
  if (repositories.length === 0) throw new Error("githubRepositories in infra/cdk.json is empty: no workflow could release.");
  for (const repository of repositories) {
    if (!REPOSITORY_FORMAT.test(repository)) throw new Error(`githubRepositories in infra/cdk.json: "${repository}" is not owner/name.`);
  }
  return [...new Set(repositories)].map((repository) => `repo:${repository}:environment:${GITHUB_ENVIRONMENT}`);
}
/** The GitHub environment of the release job; its rules (branch main, approval) are set in the repository settings. */
export const GITHUB_ENVIRONMENT = "production";
/** The name the workflow uses in the repository variable AWS_RELEASE_ROLE_ARN. */
export const RELEASE_ROLE_NAME = "prorab-github-release";
/** A release takes about 20 minutes; the credentials end after one hour. */
const SESSION = cdk.Duration.hours(1);
/** Issuer and audience of the tokens of GitHub Actions for AWS. */
const GITHUB_ISSUER = "token.actions.githubusercontent.com";
const AUDIENCE = "sts.amazonaws.com";
/** The qualifier of `cdk bootstrap`; the deploy of a stack goes through its roles. */
const CDK_QUALIFIER = "hnb659fds";
const CDK_ROLES = ["deploy", "file-publishing", "lookup"];
/** Names that CloudFormation gives to the release task of infra/stack.ts: family and its two roles. */
const RELEASE_TASK_FAMILY = `${MAIN_STACK}ReleaseTask*`;
const RELEASE_TASK_ROLES = `${MAIN_STACK}-ReleaseTask*`;
const CLUSTER = `${MAIN_STACK}-Cluster*`;

export class GitHubReleaseStack extends cdk.Stack {
  readonly role: iam.Role;

  constructor(scope: Construct, id: string, props: GitHubReleaseProps) {
    super(scope, id, props);
    const subjects = trustedSubjects(props.repositories ?? [GITHUB_REPOSITORY]);
    const provider = new iam.OidcProviderNative(this, "GitHub", { url: `https://${GITHUB_ISSUER}`, clientIds: [AUDIENCE] });

    this.role = new iam.Role(this, "Release", {
      roleName: RELEASE_ROLE_NAME,
      maxSessionDuration: SESSION,
      assumedBy: new iam.WebIdentityPrincipal(provider.oidcProviderArn, {
        StringEquals: { [`${GITHUB_ISSUER}:aud`]: AUDIENCE, [`${GITHUB_ISSUER}:sub`]: subjects.length === 1 ? subjects[0] : subjects },
      }),
    });
    const allow = (actions: string[], resources: string[]) => this.role.addToPolicy(new iam.PolicyStatement({ actions, resources }));

    // npx cdk deploy: the CDK roles do the work; the execution role of CloudFormation is behind them.
    allow(["sts:AssumeRole"], CDK_ROLES.map((role) => `arn:${this.partition}:iam::${this.account}:role/cdk-${CDK_QUALIFIER}-${role}-role-${this.account}-${this.region}`));
    // The outputs of both stacks.
    allow(["cloudformation:DescribeStacks"], [BASE_STACK, MAIN_STACK].map((stack) => `arn:${this.partition}:cloudformation:${this.region}:${this.account}:stack/${stack}/*`));
    // The image: log in, check whether the tag exists, push.
    allow(["ecr:GetAuthorizationToken"], ["*"]);
    allow(
      ["ecr:DescribeImages", "ecr:BatchCheckLayerAvailability", "ecr:InitiateLayerUpload", "ecr:UploadLayerPart", "ecr:CompleteLayerUpload", "ecr:PutImage", "ecr:BatchGetImage"],
      [`arn:${this.partition}:ecr:${this.region}:${this.account}:repository/${REPOSITORY_NAME}`],
    );
    // The migrations: a revision of the release task with the new image, run, wait, read the exit code.
    // ECS allows no narrower resource for these two.
    allow(["ecs:DescribeTaskDefinition", "ecs:RegisterTaskDefinition"], ["*"]);
    allow(["ecs:RunTask"], [`arn:${this.partition}:ecs:${this.region}:${this.account}:task-definition/${RELEASE_TASK_FAMILY}`]);
    allow(["ecs:DescribeTasks"], [`arn:${this.partition}:ecs:${this.region}:${this.account}:task/${CLUSTER}/*`]);
    // A release first looks for a release task that still runs (scripts/release-task.ts). ListTasks is checked on the container instances of the cluster.
    allow(["ecs:ListTasks"], [`arn:${this.partition}:ecs:${this.region}:${this.account}:container-instance/${CLUSTER}/*`]);
    this.role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["iam:PassRole"],
        resources: [`arn:${this.partition}:iam::${this.account}:role/${RELEASE_TASK_ROLES}`],
        conditions: { StringEquals: { "iam:PassedToService": "ecs-tasks.amazonaws.com" } },
      }),
    );

    new cdk.CfnOutput(this, "ReleaseRoleArn", { value: this.role.roleArn });
  }
}
