// The MVP online (MVP-I5, docs/architecture.md#online): one container each for the application and the worker on ECS
// Fargate, one small PostgreSQL on RDS with daily backups, S3, sending with SES, secrets and DNS, and the alarms.
// Region us-east-1. The zone and the email domain are in infra/base.ts.
import * as cdk from "aws-cdk-lib";
import * as acm from "aws-cdk-lib/aws-certificatemanager";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as actions from "aws-cdk-lib/aws-cloudwatch-actions";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecr from "aws-cdk-lib/aws-ecr";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as events from "aws-cdk-lib/aws-events";
import * as eventTargets from "aws-cdk-lib/aws-events-targets";
import * as patterns from "aws-cdk-lib/aws-ecs-patterns";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as logs from "aws-cdk-lib/aws-logs";
import * as rds from "aws-cdk-lib/aws-rds";
import * as route53 from "aws-cdk-lib/aws-route53";
import * as route53targets from "aws-cdk-lib/aws-route53-targets";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as secrets from "aws-cdk-lib/aws-secretsmanager";
import * as sns from "aws-cdk-lib/aws-sns";
import * as subscriptions from "aws-cdk-lib/aws-sns-subscriptions";
import * as cr from "aws-cdk-lib/custom-resources";
import type { Construct } from "constructs";
import { fileURLToPath } from "node:url";
import { REPOSITORY_NAME } from "./base";
import { Embeddings } from "./embeddings";

/**
 * Sign-up online without the code of MVP-I5. The owner opened it on 2026-12-19: a code the owner hands out by hand was a
 * bad start for new owners. A new owner still needs a verified email. False closes it again with the stored code.
 */
export const SIGN_UP_OPEN = true;

/**
 * The embedding service of PILOT-B2 (infra/embeddings.ts), off until the owner approves its cost
 * (docs/operations.md#the-embedding-service). Off, search uses words only and uploaded documents fail, as locally
 * without the profile `embeddings`. True adds the service and sets EMBEDDINGS_ADAPTER for the application and worker.
 */
export const EMBEDDINGS_ONLINE = false;

export interface ProrabProps extends cdk.StackProps {
  /** The domain of the platform, `<platform>` in the documents. The application is at app.<domain>. */
  domain: string;
  /** The DNS zone of the domain, from infra/base.ts. */
  zone: route53.IHostedZone;
  /** Returned emails and complaints of SES, from infra/base.ts. They go to the alarm address. */
  emailFeedback: sns.ITopic;
  /** Email of the person who reacts to an alarm. */
  alarmEmail: string;
  /** Tag of the image in the repository: the Git commit that `npm run release` built. */
  imageTag: string;
  /**
   * False only for the first release: the services exist but start no task, as the database has no tables and no
   * login of the application yet. The release task makes them, then the release starts the services.
   */
  running: boolean;
  /** The embedding service; EMBEDDINGS_ONLINE when not given. */
  embeddings?: boolean;
}

/** Daily backups are kept for 7 days (MVP-I5). Deleted and replaced files are kept as long. */
export const KEEP_DAYS = 7;
/** A new version that does not answer /health within this time is stopped, and the old one keeps running (MVP-I5). */
export const START_GRACE = cdk.Duration.minutes(2);
/** The site alarm comes when no healthy application answered for this many minutes (MVP-I5). */
export const SITE_DOWN_MINUTES = 3;
/** The worker alarm comes when an event waits longer than this (MVP-I5). */
export const EVENT_WAIT_MS = 5 * 60_000;
/** The worker writes the age of the oldest waiting event every minute (QUEUE_REPORT_MS in src/worker.ts). */
const QUEUE_REPORT_PERIOD = cdk.Duration.minutes(1);
/** Secrets that the owner creates by hand, so their values never pass through CDK or Git. The app and the worker read them. */
const WIDGET_TOKEN_KEYS_SECRET = "prorab/widget-token-keys"; // chat visitor tokens (#177)
const LINK_SIGNING_KEYS_SECRET = "prorab/link-signing-keys"; // public links of quotes, invoices and visits (#416)
/** Log lines, and so the collected errors, are kept for a month. */
const LOG_RETENTION = logs.RetentionDays.ONE_MONTH;
/** The engine of the local database is PostgreSQL 17 with pgvector (compose.yaml). */
const POSTGRES = rds.PostgresEngineVersion.VER_17_9;
/** Sizes for the first companies; each can grow without a new database. */
const DATABASE_GB = 20;
const DATABASE_MAX_GB = 100;
const TASK_CPU = 512;
const TASK_MEMORY_MB = 1024;
const APP_PORT = 3000;
/** How long the browser may keep the answer to its CORS question, as in src/platform/files/s3.ts. */
const CORS_MAX_AGE_SECONDS = 600;
/** SES over SMTP with TLS from the first byte. */
const SMTP_PORT = 465;
/** Name of the login of the application in PostgreSQL, as in docker/postgres/init.sql. */
const APP_LOGIN = "prorab_app";
/** The public demo (PILOT-B11) is on: the owner decided it on 2026-12-22. False closes /demo and ends demo sessions. */
export const DEMO_ENABLED = true;
/** The command that deletes the old copies of the demo company (docs/operations.md#the-demo-company). */
export const DEMO_PURGE_COMMAND = ["npm", "run", "demo:purge"];
/**
 * Every night at 12:00 UTC, 04:00 or 05:00 in Los Angeles: after the nightly copy of the demo, which the worker builds
 * from 03:00 there, so the copy it replaced is already old. EventBridge rules count in UTC.
 */
export const DEMO_PURGE_SCHEDULE = { minute: "0", hour: "12" };

/** The login of the purge job, which deletes a company on request (docs/multi-tenancy.md). Only the release task has it. */
const PURGE_LOGIN = "prorab_purge";
const DATABASE_NAME = "prorab";
/** The owner of the schema, who runs the migrations, as in compose.yaml. */
const DATABASE_OWNER = "prorab";
/** Characters that a password in a database address would have to escape (docker/entrypoint.sh builds the address). */
export const NOT_IN_ADDRESS = " %+~`#$&*()|[]{}:;<>?!'/@\"\\,=^";
/** The function that derives the SMTP password of SES. */
const SMTP_PASSWORD_DIR = fileURLToPath(new URL("./smtp-password", import.meta.url));
/** Metrics that the alarms read from the log lines of the worker. */
const NAMESPACE = "Prorab";

/**
 * A metric whose missing values count as 0. A stopped site or worker sends no value at all, and CloudWatch judges
 * missing values late: on 2026-12-19 SiteDown and WorkerStopped came about 10 minutes after the stop, not after 3 and 5.
 * With 0 instead, each comes after its own number of minutes.
 */
function zeroWhenMissing(metric: cloudwatch.IMetric): cloudwatch.MathExpression {
  return new cloudwatch.MathExpression({ expression: "FILL(m, 0)", usingMetrics: { m: metric }, period: metric.toMetricConfig().metricStat?.period });
}

export class ProrabStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: ProrabProps) {
    super(scope, id, props);
    const { domain, alarmEmail, imageTag } = props;
    const appHost = `app.${domain}`;
    // The chat widget answers only on its own host (#179), served by the same load balancer and certificate (#177).
    const widgetHost = `widget.${domain}`;
    const appUrl = `https://${appHost}`;

    const { zone } = props;

    // Network: two zones, as a load balancer and a database subnet group need them. No NAT gateway: the tasks have
    // public addresses and accept traffic only from the load balancer; the database has no way out at all.
    const vpc = new ec2.Vpc(this, "Network", {
      maxAzs: 2,
      natGateways: 0,
      subnetConfiguration: [
        { name: "public", subnetType: ec2.SubnetType.PUBLIC },
        { name: "database", subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      ],
    });

    // Database. The owner login runs migrations (release task only); the application uses its own login.
    const database = new rds.DatabaseInstance(this, "Database", {
      engine: rds.DatabaseInstanceEngine.postgres({ version: POSTGRES }),
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.T4G, ec2.InstanceSize.MICRO),
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      credentials: rds.Credentials.fromGeneratedSecret(DATABASE_OWNER, { excludeCharacters: NOT_IN_ADDRESS }),
      databaseName: DATABASE_NAME,
      allocatedStorage: DATABASE_GB,
      maxAllocatedStorage: DATABASE_MAX_GB,
      storageEncrypted: true,
      backupRetention: cdk.Duration.days(KEEP_DAYS),
      deletionProtection: true,
      removalPolicy: cdk.RemovalPolicy.SNAPSHOT,
      publiclyAccessible: false,
    });
    // No punctuation, so it can stand in an address (docker/entrypoint.sh).
    const appLogin = new secrets.Secret(this, "AppLogin", {
      description: `Password of the ${APP_LOGIN} login; the release task sets it in PostgreSQL.`,
      generateSecretString: { secretStringTemplate: JSON.stringify({ username: APP_LOGIN }), generateStringKey: "password", excludePunctuation: true },
    });
    const purgeLogin = new secrets.Secret(this, "PurgeLogin", {
      description: `Password of the ${PURGE_LOGIN} login; the release task sets it in PostgreSQL and the purge uses it.`,
      generateSecretString: { secretStringTemplate: JSON.stringify({ username: PURGE_LOGIN }), generateStringKey: "password", excludePunctuation: true },
    });
    // The code stays in Secrets Manager while sign-up is open, so closing it again only sets SIGN_UP_OPEN to false.
    const signUpCode = new secrets.Secret(this, "SignUpCode", {
      description: "SIGN_UP_CODE: sign-up online needs it while SIGN_UP_OPEN is false (MVP-I5).",
      generateSecretString: { excludePunctuation: true, passwordLength: 24 },
    });

    // Files: deleted and replaced files stay for KEEP_DAYS as older versions. Only the pages may upload from the browser.
    const bucket = new s3.Bucket(this, "Files", {
      versioned: true,
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      lifecycleRules: [{ noncurrentVersionExpiration: cdk.Duration.days(KEEP_DAYS), expiredObjectDeleteMarker: true }],
      cors: [{ allowedOrigins: [appUrl], allowedMethods: [s3.HttpMethods.PUT, s3.HttpMethods.GET], allowedHeaders: ["content-type"], maxAge: CORS_MAX_AGE_SECONDS }],
    });

    // Email: the domain, its DKIM, SPF and DMARC are in infra/base.ts. Sending goes over SMTP (docs/tech-stack.md).
    const smtp = this.smtpLogin(domain);

    // The image that `npm run release` built and pushed (scripts/release.ts).
    const image = ecs.ContainerImage.fromEcrRepository(ecr.Repository.fromRepositoryName(this, "Images", REPOSITORY_NAME), imageTag);
    const tasks = props.running ? 1 : 0;
    const cluster = new ecs.Cluster(this, "Cluster", { vpc });

    const environment: Record<string, string> = {
      APP_URL: appUrl,
      APP_VERSION: imageTag,
      LOG_LEVEL: "info",
      DATABASE_HOST: database.dbInstanceEndpointAddress,
      DATABASE_PORT: database.dbInstanceEndpointPort,
      DATABASE_NAME,
      DATABASE_APP_USER: APP_LOGIN,
      FILES_ADAPTER: "s3",
      FILES_BUCKET: bucket.bucketName,
      FILES_REGION: this.region,
      EMAIL_ADAPTER: "smtp",
      EMAIL_FROM: `noreply@${domain}`,
      SMTP_HOST: `email-smtp.${this.region}.amazonaws.com`,
      SMTP_PORT: String(SMTP_PORT),
      SMTP_SECURE: "true",
      EVENTS_ADAPTER: "postgres",
      LIVE_ADAPTER: "postgres",
      ERRORS_ADAPTER: "log",
      DEMO_ENABLED: String(DEMO_ENABLED),
    };
    const appSecrets: Record<string, ecs.Secret> = {
      DATABASE_APP_PASSWORD: ecs.Secret.fromSecretsManager(appLogin, "password"),
      SMTP_USER: ecs.Secret.fromSecretsManager(smtp, "username"),
      SMTP_PASSWORD: ecs.Secret.fromSecretsManager(smtp, "password"),
      ...(SIGN_UP_OPEN ? {} : { SIGN_UP_CODE: ecs.Secret.fromSecretsManager(signUpCode) }),
      WIDGET_TOKEN_KEYS: ecs.Secret.fromSecretsManager(secrets.Secret.fromSecretNameV2(this, "WidgetTokenKeys", WIDGET_TOKEN_KEYS_SECRET)),
      LINK_SIGNING_KEYS: ecs.Secret.fromSecretsManager(secrets.Secret.fromSecretNameV2(this, "LinkSigningKeys", LINK_SIGNING_KEYS_SECRET)),
    };
    const runtime = { cpuArchitecture: ecs.CpuArchitecture.ARM64, operatingSystemFamily: ecs.OperatingSystemFamily.LINUX };
    const logGroup = (name: string) => new logs.LogGroup(this, `${name}Logs`, { retention: LOG_RETENTION, removalPolicy: cdk.RemovalPolicy.DESTROY });
    const appLogs = logGroup("App");
    const workerLogs = logGroup("Worker");
    const releaseLogs = logGroup("Release");

    // The embedding service, only while it is on. The application, the worker and the release task use it.
    const embeddings = (props.embeddings ?? EMBEDDINGS_ONLINE) ? new Embeddings(this, "Embeddings", { cluster, logGroup: logGroup("Embeddings") }) : undefined;
    if (embeddings) Object.assign(environment, { EMBEDDINGS_ADAPTER: "tei", EMBEDDINGS_URL: embeddings.url });

    // Application: the new version starts next to the old one; without /health within START_GRACE it is stopped and
    // the deployment goes back (circuit breaker), so the old one keeps serving.
    const app = new patterns.ApplicationLoadBalancedFargateService(this, "App", {
      cluster,
      cpu: TASK_CPU,
      memoryLimitMiB: TASK_MEMORY_MB,
      runtimePlatform: runtime,
      desiredCount: 1,
      taskImageOptions: { image, containerPort: APP_PORT, environment, secrets: appSecrets, logDriver: ecs.LogDrivers.awsLogs({ streamPrefix: "app", logGroup: appLogs }) },
      publicLoadBalancer: true,
      assignPublicIp: true,
      taskSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      domainName: appHost,
      domainZone: zone,
      certificate: new acm.Certificate(this, "Certificate", {
        domainName: appHost,
        subjectAlternativeNames: [widgetHost],
        validation: acm.CertificateValidation.fromDns(zone),
      }),
      redirectHTTP: true,
      healthCheckGracePeriod: START_GRACE,
      minHealthyPercent: 100,
      maxHealthyPercent: 200,
      circuitBreaker: { rollback: true },
    });
    new route53.ARecord(this, "WidgetRecord", {
      zone,
      recordName: widgetHost,
      target: route53.RecordTarget.fromAlias(new route53targets.LoadBalancerTarget(app.loadBalancer)),
    });
    app.targetGroup.configureHealthCheck({ path: "/health", healthyHttpCodes: "200" });
    // The pattern refuses 0 tasks, which only the first release needs.
    (app.service.node.defaultChild as ecs.CfnService).desiredCount = tasks;

    // Worker: no traffic comes in. Two may run for a moment during a release; they never take the same event.
    const workerTask = new ecs.FargateTaskDefinition(this, "WorkerTask", { cpu: TASK_CPU, memoryLimitMiB: TASK_MEMORY_MB, runtimePlatform: runtime });
    workerTask.addContainer("worker", {
      image,
      // Node itself, not `npm run worker`: npm would take the SIGTERM of ECS and end the worker by the signal, so the
      // worker would not finish its round and jobs before it stops (MVP-B1, #399).
      command: ["node", "--import", "tsx", "src/worker.ts"],
      environment,
      secrets: appSecrets,
      logging: ecs.LogDrivers.awsLogs({ streamPrefix: "worker", logGroup: workerLogs }),
    });
    const worker = new ecs.FargateService(this, "Worker", {
      cluster,
      taskDefinition: workerTask,
      desiredCount: tasks,
      assignPublicIp: true,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      minHealthyPercent: 100,
      maxHealthyPercent: 200,
      circuitBreaker: { rollback: true },
    });

    // Release: `npm run release` runs it with a command, such as the migrations. Only it has the passwords of the owner
    // and of the purge job.
    const releaseTask = new ecs.FargateTaskDefinition(this, "ReleaseTask", { cpu: TASK_CPU, memoryLimitMiB: TASK_MEMORY_MB, runtimePlatform: runtime });
    releaseTask.addContainer("release", {
      image,
      environment: { ...environment, DATABASE_OWNER_USER: DATABASE_OWNER, DATABASE_PURGE_USER: PURGE_LOGIN },
      secrets: {
        ...appSecrets,
        DATABASE_OWNER_PASSWORD: ecs.Secret.fromSecretsManager(database.secret!, "password"),
        DATABASE_PURGE_PASSWORD: ecs.Secret.fromSecretsManager(purgeLogin, "password"),
      },
      logging: ecs.LogDrivers.awsLogs({ streamPrefix: "release", logGroup: releaseLogs }),
    });
    const releaseGroup = new ec2.SecurityGroup(this, "ReleaseGroup", { vpc, description: "One-off tasks of a release" });

    for (const [name, peer] of [
      ["the application", app.service.connections],
      ["the worker", worker.connections],
      ["a release", releaseGroup.connections],
    ] as const) {
      database.connections.allowDefaultPortFrom(peer, `PostgreSQL from ${name}`);
    }
    for (const task of [app.taskDefinition, workerTask, releaseTask]) bucket.grantReadWrite(task.taskRole);
    if (embeddings) {
      embeddings.allowFrom(app.service, "Embeddings for the application");
      embeddings.allowFrom(worker, "Embeddings for the worker");
      embeddings.allowFrom(releaseGroup, "Embeddings for a release task");
    }

    // The old copies of the demo company go every night, with the purge login that only the release task has. A
    // release deploys this rule with the release task of its own version.
    new events.Rule(this, "DemoPurge", {
      description: "Deletes the old copies of the demo company (npm run demo:purge).",
      schedule: events.Schedule.cron(DEMO_PURGE_SCHEDULE),
      targets: [
        new eventTargets.EcsTask({
          cluster,
          taskDefinition: releaseTask,
          launchType: ecs.LaunchType.FARGATE,
          subnetSelection: { subnetType: ec2.SubnetType.PUBLIC },
          assignPublicIp: true,
          securityGroups: [releaseGroup],
          containerOverrides: [{ containerName: "release", command: DEMO_PURGE_COMMAND }],
        }),
      ],
    });

    this.alarms({ alarmEmail, app, workerLogs });
    // SES already stops sending to an address that bounced or complained (suppression list of the account). Until
    // PILOT-B8 marks the contact, a person reads each report: the volume of the pilot is small.
    // Made here, not with addSubscription: that puts it into the base stack, which a release also deploys alone.
    new sns.Subscription(this, "EmailFeedbackToAlarms", { topic: props.emailFeedback, protocol: sns.SubscriptionProtocol.EMAIL, endpoint: alarmEmail });

    new cdk.CfnOutput(this, "ClusterName", { value: cluster.clusterName });
    new cdk.CfnOutput(this, "AppService", { value: app.service.serviceName });
    new cdk.CfnOutput(this, "WorkerService", { value: worker.serviceName });
    new cdk.CfnOutput(this, "ReleaseTaskDefinition", { value: releaseTask.taskDefinitionArn });
    new cdk.CfnOutput(this, "ReleaseSubnets", { value: vpc.publicSubnets.map((subnet) => subnet.subnetId).join(",") });
    new cdk.CfnOutput(this, "ReleaseSecurityGroup", { value: releaseGroup.securityGroupId });
    new cdk.CfnOutput(this, "SignUpCodeSecret", { value: signUpCode.secretName, description: "The code that sign-up asks for." });
  }

  /**
   * A login that may only send email, and its SMTP password for SES. SES derives the password from the secret key
   * (docs.aws.amazon.com/ses/latest/dg/smtp-credentials.html); a small function computes it once and stores it.
   */
  private smtpLogin(domain: string): secrets.ISecret {
    const user = new iam.User(this, "EmailSender");
    user.addToPolicy(new iam.PolicyStatement({ actions: ["ses:SendRawEmail"], resources: ["*"], conditions: { StringLike: { "ses:FromAddress": `*@${domain}` } } }));
    const key = new iam.AccessKey(this, "EmailSenderKey", { user });
    const keySecret = new secrets.Secret(this, "EmailSenderKeySecret", { secretStringValue: key.secretAccessKey });
    const smtp = new secrets.Secret(this, "Smtp", { description: "SMTP login of SES: username and password." });
    const derive = new lambda.Function(this, "SmtpPasswordFunction", {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "index.handler",
      code: lambda.Code.fromAsset(SMTP_PASSWORD_DIR),
      timeout: cdk.Duration.seconds(30),
    });
    keySecret.grantRead(derive);
    smtp.grantWrite(derive);
    const provider = new cr.Provider(this, "SmtpPasswordProvider", { onEventHandler: derive });
    // The key id changes when the key is replaced, and so the password is made again.
    new cdk.CustomResource(this, "SmtpPassword", {
      serviceToken: provider.serviceToken,
      properties: { KeySecretArn: keySecret.secretArn, SmtpSecretArn: smtp.secretArn, Username: key.accessKeyId, Region: this.region },
    });
    return smtp;
  }

  /** The alarms of MVP-I5, sent to the alarm address. */
  private alarms({ alarmEmail, app, workerLogs }: { alarmEmail: string; app: patterns.ApplicationLoadBalancedFargateService; workerLogs: logs.LogGroup }) {
    const topic = new sns.Topic(this, "Alarms");
    topic.addSubscription(new subscriptions.EmailSubscription(alarmEmail));
    const send = new actions.SnsAction(topic);

    // The site does not answer: no healthy application behind the load balancer for SITE_DOWN_MINUTES.
    const site = new cloudwatch.Alarm(this, "SiteDown", {
      alarmDescription: `The site has not answered for ${SITE_DOWN_MINUTES} minutes. See docs/operations.md.`,
      metric: zeroWhenMissing(app.targetGroup.metrics.healthyHostCount({ period: cdk.Duration.minutes(1), statistic: "Minimum" })),
      threshold: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD,
      evaluationPeriods: SITE_DOWN_MINUTES,
      treatMissingData: cloudwatch.TreatMissingData.BREACHING,
    });

    // An event waits too long: the worker is stuck. The worker writes the age every minute, 0 when nothing waits.
    const waiting = new logs.MetricFilter(this, "OldestEventFilter", {
      logGroup: workerLogs,
      filterPattern: logs.FilterPattern.stringValue("$.message", "=", "Event queue"),
      metricNamespace: NAMESPACE,
      metricName: "OldestEventWaitingMs",
      metricValue: "$.oldestWaitingMs",
    }).metric({ period: QUEUE_REPORT_PERIOD, statistic: "Maximum" });
    const eventWaits = new cloudwatch.Alarm(this, "EventWaits", {
      alarmDescription: `An event has waited longer than ${EVENT_WAIT_MS / 60_000} minutes. See docs/operations.md.`,
      metric: waiting,
      threshold: EVENT_WAIT_MS,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    // The worker has stopped: it has written nothing for as long.
    const workerStopped = new cloudwatch.Alarm(this, "WorkerStopped", {
      alarmDescription: `The worker has reported nothing for ${EVENT_WAIT_MS / 60_000} minutes. See docs/operations.md.`,
      metric: zeroWhenMissing(waiting.with({ statistic: "SampleCount" })),
      threshold: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD,
      evaluationPeriods: EVENT_WAIT_MS / QUEUE_REPORT_PERIOD.toMilliseconds(),
      treatMissingData: cloudwatch.TreatMissingData.BREACHING,
    });

    // An event has finally failed (src/platform/events/postgres.ts).
    const failed = new logs.MetricFilter(this, "FailedEventFilter", {
      logGroup: workerLogs,
      filterPattern: logs.FilterPattern.stringValue("$.message", "=", "Event failed for good"),
      metricNamespace: NAMESPACE,
      metricName: "EventsFailedForGood",
      metricValue: "1",
    }).metric({ period: cdk.Duration.minutes(1), statistic: "Sum" });
    const eventFailed = new cloudwatch.Alarm(this, "EventFailed", {
      alarmDescription: "An event has finally failed. See docs/operations.md, repeating a failed event.",
      metric: failed,
      threshold: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });

    for (const alarm of [site, eventWaits, workerStopped, eventFailed]) {
      alarm.addAlarmAction(send);
      alarm.addOkAction(send);
    }
  }
}
