import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import * as cdk from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { beforeAll, describe, expect, it } from "vitest";
import { BaseStack, DMARC, REPOSITORY_NAME, VERCEL_ROOT_ADDRESS, VERCEL_WWW_TARGET } from "./base";
import { GITHUB_ENVIRONMENT, GITHUB_REPOSITORY, GitHubReleaseStack, RELEASE_ROLE_NAME, trustedSubjects } from "./github";
import { EMBEDDINGS_CPU, EMBEDDINGS_MEMORY_MB, EMBEDDINGS_NAMESPACE, EMBEDDINGS_PORT } from "./embeddings";
import { DEMO_ENABLED, EMBEDDINGS_ONLINE, DEMO_PURGE_COMMAND, EVENT_WAIT_MS, KEEP_DAYS, NOT_IN_ADDRESS, ProrabStack, SIGN_UP_OPEN, SITE_DOWN_MINUTES, START_GRACE } from "./stack";

// MVP-I5: the rules of "Behaviour" as the template states them. No AWS account is needed.

const { smtpPassword } = createRequire(import.meta.url)("./smtp-password/index.js") as { smtpPassword: (key: string, region: string) => string };
let template: Template;

beforeAll(() => {
  template = Template.fromStack(stackWith(true));
});

const env = { region: "us-east-1" };
function stackWith(running: boolean, embeddings?: boolean) {
  const app = new cdk.App();
  const base = new BaseStack(app, "Base", { env, domain: "example.com" });
  return new ProrabStack(app, "Test", { env, domain: "example.com", zone: base.zone, emailFeedback: base.emailFeedback, alarmEmail: "alarms@example.com", imageTag: "abc123", running, embeddings });
}

type Resource = { Properties: Record<string, unknown> };
const containers = () =>
  Object.values(template.findResources("AWS::ECS::TaskDefinition") as Record<string, Resource>).map(
    (task) => (task.Properties.ContainerDefinitions as { Name: string; Environment: { Name: string }[]; Secrets: { Name: string }[] }[])[0],
  );
const names = (container: { Environment: { Name: string }[]; Secrets: { Name: string }[] }) => [...container.Environment, ...container.Secrets].map((entry) => entry.Name);

describe("the database", () => {
  it("is PostgreSQL inside the network, saved every day and kept for 7 days, and cannot be deleted by mistake", () => {
    template.hasResourceProperties("AWS::RDS::DBInstance", {
      Engine: "postgres",
      BackupRetentionPeriod: KEEP_DAYS,
      DeletionProtection: true,
      PubliclyAccessible: false,
      StorageEncrypted: true,
    });
  });

  it("has passwords that can stand in a database address without escaping", () => {
    for (const character of "%#?&/@:") expect(NOT_IN_ADDRESS).toContain(character);
    template.hasResourceProperties("AWS::SecretsManager::Secret", {
      GenerateSecretString: Match.objectLike({ SecretStringTemplate: '{"username":"prorab"}', ExcludeCharacters: NOT_IN_ADDRESS }),
    });
    template.hasResourceProperties("AWS::SecretsManager::Secret", {
      GenerateSecretString: Match.objectLike({ SecretStringTemplate: '{"username":"prorab_app"}', ExcludePunctuation: true }),
    });
    template.hasResourceProperties("AWS::SecretsManager::Secret", {
      GenerateSecretString: Match.objectLike({ SecretStringTemplate: '{"username":"prorab_purge"}', ExcludePunctuation: true }),
    });
  });

  it("gives the passwords of the owner and of the purge only to the release task", () => {
    const byName = Object.fromEntries(containers().map((container) => [container.Name, names(container)]));
    expect(byName.release).toContain("DATABASE_OWNER_PASSWORD");
    expect(byName.release).toContain("DATABASE_PURGE_PASSWORD");
    for (const name of ["web", "worker"]) {
      expect(byName[name]).toContain("DATABASE_APP_PASSWORD");
      expect(byName[name]).not.toContain("DATABASE_OWNER_PASSWORD");
      expect(byName[name]).not.toContain("DATABASE_PURGE_PASSWORD");
    }
  });
});

// #399: ECS sent SIGTERM to npm, which ended the worker by the signal, so its graceful stop (MVP-B1) never ran.
describe("the containers", () => {
  it("start the worker with node itself, so SIGTERM reaches it", () => {
    const worker = Object.values(template.findResources("AWS::ECS::TaskDefinition") as Record<string, Resource>)
      .map((task) => (task.Properties.ContainerDefinitions as { Name: string; Command?: string[] }[])[0])
      .find((container) => container.Name === "worker");
    expect(worker?.Command).toEqual(["node", "--import", "tsx", "src/worker.ts"]);
  });
});

describe("sign-up", () => {
  it("is open: the app gets no SIGN_UP_CODE, and the code stays stored for closing it again", () => {
    expect(SIGN_UP_OPEN).toBe(true);
    for (const container of containers()) expect(names(container)).not.toContain("SIGN_UP_CODE");
    template.hasResourceProperties("AWS::SecretsManager::Secret", { Description: Match.stringLikeRegexp("SIGN_UP_CODE") });
  });
});

// PILOT-B11, decided by the owner on 2026-12-22: the demo is on, and its old copies are deleted every night.
describe("the demo", () => {
  it("is on in the application, the worker and the release task", () => {
    expect(DEMO_ENABLED).toBe(true);
    type Entry = { Name: string; Value?: string };
    for (const container of containers()) {
      expect((container.Environment as Entry[]).find((entry) => entry.Name === "DEMO_ENABLED")?.Value, container.Name).toBe("true");
    }
  });

  it("deletes its old copies every night with the release task, which alone has the purge login", () => {
    const rules = Object.values(template.findResources("AWS::Events::Rule") as Record<string, Resource>).filter((rule) =>
      JSON.stringify(rule.Properties.Targets).includes("demo:purge"),
    );
    expect(rules).toHaveLength(1);
    const [rule] = rules;
    expect(rule.Properties.ScheduleExpression).toBe("cron(0 12 * * ? *)");
    const [target] = rule.Properties.Targets as { EcsParameters: { TaskDefinitionArn: { Ref: string }; LaunchType: string }; Input: string }[];
    const release = Object.entries(template.findResources("AWS::ECS::TaskDefinition") as Record<string, Resource>).find(
      ([, task]) => (task.Properties.ContainerDefinitions as { Name: string }[])[0].Name === "release",
    )![0];
    expect(target.EcsParameters.TaskDefinitionArn).toEqual({ Ref: release });
    expect(target.EcsParameters.LaunchType).toBe("FARGATE");
    expect(JSON.parse(target.Input)).toEqual({ containerOverrides: [{ name: "release", command: DEMO_PURGE_COMMAND }] });
  });
});

describe("files", () => {
  it("keep deleted and replaced files for 7 days, are private, and accept uploads only from the pages", () => {
    template.hasResourceProperties("AWS::S3::Bucket", {
      VersioningConfiguration: { Status: "Enabled" },
      LifecycleConfiguration: { Rules: Match.arrayWith([Match.objectLike({ NoncurrentVersionExpiration: { NoncurrentDays: KEEP_DAYS }, Status: "Enabled" })]) },
      PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true },
      CorsConfiguration: { CorsRules: [Match.objectLike({ AllowedOrigins: ["https://app.example.com"], AllowedMethods: ["PUT", "GET"] })] },
    });
  });
});

describe("a release", () => {
  it("starts the new application next to the old one, and goes back if it does not answer /health within 2 minutes", () => {
    template.hasResourceProperties("AWS::ECS::Service", {
      LoadBalancers: Match.anyValue(),
      HealthCheckGracePeriodSeconds: START_GRACE.toSeconds(),
      DeploymentConfiguration: Match.objectLike({ MinimumHealthyPercent: 100, MaximumPercent: 200, DeploymentCircuitBreaker: { Enable: true, Rollback: true } }),
    });
    template.hasResourceProperties("AWS::ElasticLoadBalancingV2::TargetGroup", { HealthCheckPath: "/health", Matcher: { HttpCode: "200" } });
  });

  it("runs the image of its commit, which is also the version in error reports", () => {
    for (const container of containers()) {
      expect(JSON.stringify(container)).toContain(":abc123");
      expect(container.Environment).toContainEqual({ Name: "APP_VERSION", Value: "abc123" });
    }
  });
});

describe("the first release", () => {
  it("creates the services without tasks, so nothing starts before the database is ready", () => {
    const first = Template.fromStack(stackWith(false));
    const counts = Object.values(first.findResources("AWS::ECS::Service") as Record<string, Resource>).map((service) => service.Properties.DesiredCount);
    expect(counts).toEqual([0, 0]);
    const later = Object.values(template.findResources("AWS::ECS::Service") as Record<string, Resource>).map((service) => service.Properties.DesiredCount);
    expect(later).toEqual([1, 1]);
  });

  it("has the name servers and can push its image before the main stack exists, and an older image stays to go back to", () => {
    const images = Template.fromStack(new BaseStack(new cdk.App(), "Base", { env, domain: "example.com" }));
    images.hasResourceProperties("AWS::Route53::HostedZone", { Name: "example.com." });
    images.hasOutput("NameServers", {});
    images.hasResourceProperties("AWS::ECR::Repository", { RepositoryName: REPOSITORY_NAME, ImageScanningConfiguration: { ScanOnPush: true } });
    images.hasResource("AWS::ECR::Repository", { DeletionPolicy: "Retain" });
  });
});

describe("a later release", () => {
  it("keeps the export of the zone when it deploys the base stack alone, as the main stack still uses it", () => {
    // The release deploys the base stack without the values of the main stack, so the app has no main stack then.
    // CloudFormation refuses to drop an export that another stack uses, and the release stops (run 50351378607).
    type Outputs = Record<string, { Export?: { Name: string } }>;
    const alone = Template.fromStack(new BaseStack(new cdk.App(), "Base", { env, domain: "example.com" })).toJSON().Outputs as Outputs;
    const used = Template.fromStack(stackWith(true).node.scope!.node.findChild("Base") as cdk.Stack).toJSON().Outputs as Outputs;
    const exports = (outputs: Outputs) => Object.values(outputs).flatMap((output) => (output.Export ? [output.Export.Name] : []));
    expect(exports(used).length).toBeGreaterThan(0);
    expect(exports(alone)).toEqual(exports(used));
  });
});

describe("traffic", () => {
  it("uses HTTPS, and plain HTTP only leads to it", () => {
    template.hasResourceProperties("AWS::ElasticLoadBalancingV2::Listener", { Port: 443, Protocol: "HTTPS" });
    template.hasResourceProperties("AWS::ElasticLoadBalancingV2::Listener", {
      Port: 80,
      DefaultActions: [Match.objectLike({ Type: "redirect", RedirectConfig: Match.objectLike({ Protocol: "HTTPS", Port: "443" }) })],
    });
    for (const container of containers()) expect(container.Environment).toContainEqual({ Name: "APP_URL", Value: "https://app.example.com" });
  });
});

describe("the zone, before the name servers move to it", () => {
  const zone = () => Template.fromStack(new BaseStack(new cdk.App(), "Base", { env, domain: "example.com" }));

  it("keeps the website at the root and www on Vercel", () => {
    const records = zone();
    records.hasResourceProperties("AWS::Route53::RecordSet", { Name: "example.com.", Type: "A", ResourceRecords: [VERCEL_ROOT_ADDRESS] });
    records.hasResourceProperties("AWS::Route53::RecordSet", { Name: "www.example.com.", Type: "CNAME", ResourceRecords: [VERCEL_WWW_TARGET] });
  });

  it("lets the website project of Vercel prove that it may use the domain, only with the values Vercel gave", () => {
    const values = ["vc-domain-verify=example.com,abc", "vc-domain-verify=www.example.com,def"];
    const proved = Template.fromStack(new BaseStack(new cdk.App(), "Base", { env, domain: "example.com", websiteVerification: values }));
    proved.hasResourceProperties("AWS::Route53::RecordSet", { Name: "_vercel.example.com.", Type: "TXT", ResourceRecords: values.map((value) => `"${value}"`) });
    expect(Object.keys(zone().findResources("AWS::Route53::RecordSet", { Properties: { Name: "_vercel.example.com." } }))).toEqual([]);
  });

  it("lets Amazon issue the certificate of app.<domain>, and Vercel the certificates of the website", () => {
    const caa = zone().findResources("AWS::Route53::RecordSet", { Properties: { Type: "CAA" } }) as Record<string, Resource>;
    const values = Object.values(caa).flatMap((record) => record.Properties.ResourceRecords as string[]);
    for (const authority of ["amazon.com", "letsencrypt.org", "pki.goog", "sectigo.com"]) expect(values).toContain(`0 issue "${authority}"`);
  });
});

describe("email", () => {
  it("is sent for the domain with DKIM, SPF on mail.<domain> and DMARC, over SMTP with TLS", () => {
    const base = Template.fromStack(new BaseStack(new cdk.App(), "Base", { env, domain: "example.com" }));
    base.hasResourceProperties("AWS::SES::EmailIdentity", { EmailIdentity: "example.com", MailFromAttributes: { MailFromDomain: "mail.example.com" } });
    // DKIM is on unless switched off; its three keys are published in the zone, and shown to copy while DNS is elsewhere.
    for (const index of [1, 2, 3]) {
      base.hasResourceProperties("AWS::Route53::RecordSet", { Type: "CNAME", Name: { "Fn::GetAtt": [Match.anyValue(), `DkimDNSTokenName${index}`] } });
      base.hasOutput(`DkimRecord${index}`, {});
    }
    base.hasResourceProperties("AWS::Route53::RecordSet", { Name: "mail.example.com.", Type: "TXT", ResourceRecords: ['"v=spf1 include:amazonses.com ~all"'] });
    base.hasResourceProperties("AWS::Route53::RecordSet", { Name: "_dmarc.example.com.", Type: "TXT", ResourceRecords: [`"${DMARC}"`] });
    // Only once: the main stack does not create the email domain again.
    template.resourceCountIs("AWS::SES::EmailIdentity", 0);
    for (const container of containers()) {
      expect(container.Environment).toContainEqual({ Name: "SMTP_PORT", Value: "465" });
      expect(container.Environment).toContainEqual({ Name: "SMTP_SECURE", Value: "true" });
    }
  });

  it("reports every returned email, complaint and refused email of the domain to the alarm address", () => {
    const base = Template.fromStack(new BaseStack(new cdk.App(), "Base", { env, domain: "example.com" }));
    // The domain uses the configuration set by default, so the emails over SMTP need no header of the application.
    const [setId] = Object.keys(base.findResources("AWS::SES::ConfigurationSet"));
    base.hasResourceProperties("AWS::SES::EmailIdentity", { EmailIdentity: "example.com", ConfigurationSetAttributes: { ConfigurationSetName: { Ref: setId } } });
    const [topicId] = Object.keys(base.findResources("AWS::SNS::Topic"));
    base.hasResourceProperties("AWS::SES::ConfigurationSetEventDestination", {
      ConfigurationSetName: { Ref: setId },
      EventDestination: Match.objectLike({ Enabled: true, MatchingEventTypes: ["bounce", "complaint", "reject"], SnsDestination: { TopicARN: { Ref: topicId } } }),
    });
    // SES may publish to the topic only for this configuration set of this account.
    base.hasResourceProperties("AWS::SNS::TopicPolicy", {
      PolicyDocument: {
        Statement: [
          Match.objectLike({
            Action: "sns:Publish",
            Principal: { Service: "ses.amazonaws.com" },
            Condition: { StringEquals: { "AWS:SourceAccount": { Ref: "AWS::AccountId" }, "AWS:SourceArn": Match.anyValue() } },
          }),
        ],
        Version: "2012-10-17",
      },
    });
    template.hasResourceProperties("AWS::SNS::Subscription", { Protocol: "email", Endpoint: "alarms@example.com", TopicArn: { "Fn::ImportValue": Match.stringLikeRegexp("EmailFeedback") } });
    // The base stack has no subscription: a release that deploys it alone would drop it.
    base.resourceCountIs("AWS::SNS::Subscription", 0);
  });

  it("logs in with the SMTP password that SES derives from the secret key", () => {
    // Computed separately with the Python script of docs.aws.amazon.com/ses/latest/dg/smtp-credentials.html.
    expect(smtpPassword("wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", "us-east-1")).toBe("BLBM/9hSUELfq8Gw+rU1YcBjkOxGbhT2XG763xVLGWL9");
  });
});

describe("alarms", () => {
  const alarm = (description: RegExp) => {
    const found = Object.values(template.findResources("AWS::CloudWatch::Alarm") as Record<string, Resource>).filter((resource) =>
      description.test(String(resource.Properties.AlarmDescription)),
    );
    expect(found, `one alarm for ${description}`).toHaveLength(1);
    const properties = found[0].Properties;
    expect(properties.AlarmActions, "the alarm is sent").toHaveLength(1);
    return properties;
  };

  it("are sent to the alarm address", () => {
    template.hasResourceProperties("AWS::SNS::Subscription", { Protocol: "email", Endpoint: "alarms@example.com" });
  });

  /** The alarm counts a missing value as 0, so it comes after its own minutes: CloudWatch judges missing values late. */
  const zeroWhenMissing = (properties: Record<string, unknown>, metricName: string, statistic: string) => {
    const metrics = properties.Metrics as { Expression?: string; ReturnData?: boolean; MetricStat?: { Metric: { MetricName: string }; Stat: string } }[];
    expect(metrics.find((entry) => entry.ReturnData !== false)?.Expression).toBe("FILL(m, 0)");
    expect(metrics.find((entry) => entry.MetricStat)?.MetricStat).toMatchObject({ Metric: { MetricName: metricName }, Stat: statistic });
  };

  it("come when the site has not answered for 3 minutes", () => {
    const site = alarm(/site has not answered/);
    expect(site).toMatchObject({ EvaluationPeriods: SITE_DOWN_MINUTES, Threshold: 1, TreatMissingData: "breaching" });
    zeroWhenMissing(site, "HealthyHostCount", "Minimum");
  });

  it("come when an event waits longer than 5 minutes, or when the worker reports nothing for as long", () => {
    expect(alarm(/event has waited/)).toMatchObject({ MetricName: "OldestEventWaitingMs", Threshold: EVENT_WAIT_MS, ComparisonOperator: "GreaterThanThreshold" });
    const worker = alarm(/worker has reported nothing/);
    expect(worker).toMatchObject({ EvaluationPeriods: 5, TreatMissingData: "breaching" });
    zeroWhenMissing(worker, "OldestEventWaitingMs", "SampleCount");
    template.hasResourceProperties("AWS::Logs::MetricFilter", {
      FilterPattern: '{ $.message = "Event queue" }',
      MetricTransformations: [Match.objectLike({ MetricValue: "$.oldestWaitingMs" })],
    });
  });

  it("come when an event has finally failed", () => {
    expect(alarm(/finally failed/)).toMatchObject({ MetricName: "EventsFailedForGood", Threshold: 1 });
    template.hasResourceProperties("AWS::Logs::MetricFilter", { FilterPattern: '{ $.message = "Event failed for good" }' });
  });
});

describe("the release from GitHub", () => {
  const github = () => Template.fromStack(new GitHubReleaseStack(new cdk.App(), "GitHub", { env: { account: "111111111111", region: "us-east-1" } }));
  type Statement = { Action: string | string[]; Resource: unknown; Condition?: unknown };
  const statements = (template: Template) =>
    Object.values(template.findResources("AWS::IAM::Policy") as Record<string, Resource>).flatMap(
      (policy) => (policy.Properties.PolicyDocument as { Statement: Statement[] }).Statement,
    );

  it("lets only the environment production of this repository take the role, with a token of GitHub and no keys", () => {
    const template = github();
    template.hasResourceProperties("AWS::IAM::OIDCProvider", { Url: "https://token.actions.githubusercontent.com", ClientIdList: ["sts.amazonaws.com"] });
    template.hasResourceProperties("AWS::IAM::Role", {
      RoleName: RELEASE_ROLE_NAME,
      AssumeRolePolicyDocument: {
        Statement: [
          Match.objectLike({
            Action: "sts:AssumeRoleWithWebIdentity",
            Condition: {
              StringEquals: {
                "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
                "token.actions.githubusercontent.com:sub": `repo:${GITHUB_REPOSITORY}:environment:${GITHUB_ENVIRONMENT}`,
              },
            },
          }),
        ],
      },
    });
    template.resourceCountIs("AWS::IAM::AccessKey", 0);
    template.resourceCountIs("AWS::IAM::User", 0);
  });

  it("trusts the old and the new repository while the repository moves to an organization, and nothing else", () => {
    const moving = Template.fromStack(
      new GitHubReleaseStack(new cdk.App(), "GitHub", { env: { account: "111111111111", region: "us-east-1" }, repositories: [GITHUB_REPOSITORY, "prorab-org/prorab-ai-agent"] }),
    );
    moving.hasResourceProperties("AWS::IAM::Role", {
      AssumeRolePolicyDocument: {
        Statement: [
          Match.objectLike({
            Condition: {
              StringEquals: {
                "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
                "token.actions.githubusercontent.com:sub": [`repo:${GITHUB_REPOSITORY}:environment:production`, "repo:prorab-org/prorab-ai-agent:environment:production"],
              },
            },
          }),
        ],
      },
    });
    expect(() => trustedSubjects([])).toThrow(/empty/);
    expect(() => trustedSubjects(["prorab-org/*"])).toThrow(/not owner\/name/);
    expect(() => trustedSubjects(["*"])).toThrow(/not owner\/name/);
  });

  it("names the repositories in infra/cdk.json, today only the current one", () => {
    const context = JSON.parse(readFileSync("infra/cdk.json", "utf8")) as { context: { githubRepositories: string[] } };
    expect(context.context.githubRepositories).toEqual([GITHUB_REPOSITORY]);
  });

  it("allows only what npm run release calls, and passes only the roles of the release task to ECS", () => {
    const all = statements(github());
    const actions = all.flatMap((statement) => [statement.Action].flat()).sort();
    expect(actions).toEqual(
      [
        "cloudformation:DescribeStacks",
        "ecr:BatchCheckLayerAvailability",
        "ecr:BatchGetImage",
        "ecr:CompleteLayerUpload",
        "ecr:DescribeImages",
        "ecr:GetAuthorizationToken",
        "ecr:InitiateLayerUpload",
        "ecr:PutImage",
        "ecr:UploadLayerPart",
        "ecs:DescribeTaskDefinition",
        "ecs:DescribeTasks",
        "ecs:ListTasks",
        "ecs:RegisterTaskDefinition",
        "ecs:RunTask",
        "iam:PassRole",
        "sts:AssumeRole",
      ].sort(),
    );
    expect(actions.some((action) => action.endsWith("*"))).toBe(false);
    const passRole = all.find((statement) => statement.Action === "iam:PassRole")!;
    expect(JSON.stringify(passRole.Resource)).toContain(":role/Prorab-ReleaseTask*");
    expect(passRole.Condition).toEqual({ StringEquals: { "iam:PassedToService": "ecs-tasks.amazonaws.com" } });
    const assume = all.find((statement) => statement.Action === "sts:AssumeRole")!;
    expect(JSON.stringify(assume.Resource)).not.toContain("cfn-exec-role");
  });
});

describe("the chat widget host (#177, #179)", () => {
  it("is in the certificate of the load balancer and points at it", () => {
    template.hasResourceProperties("AWS::CertificateManager::Certificate", { DomainName: "app.example.com", SubjectAlternativeNames: ["widget.example.com"] });
    template.hasResourceProperties("AWS::Route53::RecordSet", { Name: "widget.example.com.", Type: "A" });
  });
});

describe("the embedding service (PILOT-B2)", () => {
  type Ingress = { IpProtocol: string; FromPort: number; ToPort: number; Description: string; SourceSecurityGroupId?: unknown; CidrIp?: string };
  const environmentOf = (synth: Template, name: string) => {
    const tasks = Object.values(synth.findResources("AWS::ECS::TaskDefinition") as Record<string, Resource>);
    const container = tasks
      .map((task) => (task.Properties.ContainerDefinitions as { Name: string; Environment?: { Name: string; Value: unknown }[] }[])[0])
      .find((one) => one.Name === name)!;
    return Object.fromEntries((container.Environment ?? []).map((entry) => [entry.Name, entry.Value]));
  };

  it("is off until the owner approves its cost: no task, no private name, and no EMBEDDINGS_ADAPTER", () => {
    expect(EMBEDDINGS_ONLINE).toBe(false);
    template.resourceCountIs("AWS::ServiceDiscovery::PrivateDnsNamespace", 0);
    template.resourcePropertiesCountIs("AWS::ECS::TaskDefinition", { RuntimePlatform: { CpuArchitecture: "X86_64" } }, 0);
    for (const name of ["web", "worker", "release"]) {
      const environment = environmentOf(template, name);
      expect(environment).not.toHaveProperty("EMBEDDINGS_ADAPTER");
      expect(environment).not.toHaveProperty("EMBEDDINGS_URL");
    }
  });

  it("switched on, runs BGE-M3 in one amd64 task that the application, the worker and a release task reach by name", () => {
    const on = Template.fromStack(stackWith(true, true));
    on.hasResourceProperties("AWS::ECS::TaskDefinition", {
      Cpu: String(EMBEDDINGS_CPU),
      Memory: String(EMBEDDINGS_MEMORY_MB),
      RuntimePlatform: { CpuArchitecture: "X86_64", OperatingSystemFamily: "LINUX" },
      ContainerDefinitions: [Match.objectLike({ Name: "embeddings", PortMappings: [Match.objectLike({ ContainerPort: EMBEDDINGS_PORT })] })],
    });
    on.hasResourceProperties("AWS::ServiceDiscovery::PrivateDnsNamespace", { Name: EMBEDDINGS_NAMESPACE });
    on.hasResourceProperties("AWS::ECS::Service", { DesiredCount: 1, ServiceRegistries: Match.anyValue() });
    for (const name of ["web", "worker", "release"]) {
      expect(environmentOf(on, name)).toMatchObject({ EMBEDDINGS_ADAPTER: "tei", EMBEDDINGS_URL: `http://embeddings.${EMBEDDINGS_NAMESPACE}` });
    }
    // Only these three groups may ask it, only on its port, and nothing from the internet.
    const ingress = Object.values(on.findResources("AWS::EC2::SecurityGroupIngress") as Record<string, Resource>)
      .map((rule) => rule.Properties as Ingress)
      .filter((rule) => rule.Description.startsWith("Embeddings for"));
    expect(ingress.map((rule) => rule.Description).sort()).toEqual(["Embeddings for a release task", "Embeddings for the application", "Embeddings for the worker"]);
    for (const rule of ingress) expect(rule).toMatchObject({ IpProtocol: "tcp", FromPort: EMBEDDINGS_PORT, ToPort: EMBEDDINGS_PORT });
    const groups = Object.values(on.findResources("AWS::EC2::SecurityGroup") as Record<string, Resource>).map((group) => group.Properties);
    for (const group of groups) {
      for (const rule of (group.SecurityGroupIngress as Ingress[] | undefined) ?? []) {
        if (rule.FromPort === EMBEDDINGS_PORT && rule.CidrIp === "0.0.0.0/0") expect(String(group.GroupDescription)).toMatch(/LB/);
      }
    }
  });
});
