// What must exist before the main stack (MVP-I5): the DNS zone of the domain, whose name servers the owner sets at the
// registrar before the certificate of the main stack can be checked, and the image repository, to which
// `npm run release` pushes the first image before the services that run it exist.
// The zone already holds every record the domain needs on the day its name servers move here: the website, which
// stays on Vercel, the authorities that may issue certificates, and the email of SES. See docs/operations.md.
import * as cdk from "aws-cdk-lib";
import * as ecr from "aws-cdk-lib/aws-ecr";
import * as route53 from "aws-cdk-lib/aws-route53";
import * as ses from "aws-cdk-lib/aws-ses";
import * as sns from "aws-cdk-lib/aws-sns";
import type { Construct } from "constructs";

/** The name of the repository, by which infra/stack.ts finds it. */
export const REPOSITORY_NAME = "prorab";
/** Images kept in the repository, so an older release can be started again. */
const KEPT_IMAGES = 30;
/**
 * The website at the root and www stays on Vercel; only app.<domain> is on AWS. These are the records that Vercel
 * asks for when the DNS of a domain is elsewhere.
 */
export const VERCEL_ROOT_ADDRESS = "76.76.21.21";
export const VERCEL_WWW_TARGET = "cname.vercel-dns.com";
/**
 * The only authorities that may issue certificates for the domain (CAA): Amazon for the certificate of app.<domain>
 * (docs.aws.amazon.com/acm/latest/userguide/setup-caa.html), and the three that Vercel uses for the website.
 */
export const CERTIFICATE_AUTHORITIES = ["amazon.com", "amazontrust.com", "awstrust.com", "amazonaws.com", "letsencrypt.org", "pki.goog", "sectigo.com"];
/** Mail that fails DKIM and SPF for the domain goes to spam. */
export const DMARC = "v=DMARC1; p=quarantine; adkim=s; aspf=r";
/**
 * The sending events that SES reports to the topic `EmailFeedback`: a returned email, a complaint (marked as spam), and
 * an email that SES refused. AWS asks how these are handled before it grants production access (docs/operations.md).
 */
export const EMAIL_FEEDBACK_EVENTS = [ses.EmailSendingEvent.BOUNCE, ses.EmailSendingEvent.COMPLAINT, ses.EmailSendingEvent.REJECT];
/** The DKIM keys of SES: three CNAME records. */
const DKIM_KEYS = [1, 2, 3] as const;

export interface BaseProps extends cdk.StackProps {
  /** The domain of the platform, `<platform>` in the documents. */
  domain: string;
  /**
   * The values that Vercel asks for in `_vercel.<domain>` to let the project of the website use the root and www, when the
   * domain belongs to another Vercel account (docs/operations.md#the-website).
   */
  websiteVerification?: string[];
}

export class BaseStack extends cdk.Stack {
  readonly zone: route53.PublicHostedZone;
  /** Returned emails and complaints of the domain. The main stack sends them to the alarm address. */
  readonly emailFeedback: sns.Topic;

  constructor(scope: Construct, id: string, props: BaseProps) {
    super(scope, id, props);
    // Kept if the stack goes: a new zone would get new name servers, which the registrar would need again.
    this.zone = new route53.PublicHostedZone(this, "Zone", { zoneName: props.domain });
    this.zone.applyRemovalPolicy(cdk.RemovalPolicy.RETAIN);
    // The main stack uses the id of the zone. A release deploys this stack without the main stack in the app, so the
    // export must not depend on it: CloudFormation refuses to drop an export that another stack uses.
    this.exportValue(this.zone.hostedZoneId);
    const zone = this.zone;

    new route53.ARecord(this, "Website", { zone, target: route53.RecordTarget.fromIpAddresses(VERCEL_ROOT_ADDRESS) });
    new route53.CnameRecord(this, "WebsiteWww", { zone, recordName: "www", domainName: VERCEL_WWW_TARGET });
    if (props.websiteVerification?.length) {
      new route53.TxtRecord(this, "WebsiteVerification", { zone, recordName: `_vercel.${props.domain}`, values: props.websiteVerification });
    }
    new route53.CaaRecord(this, "CertificateAuthorities", {
      zone,
      values: CERTIFICATE_AUTHORITIES.map((value) => ({ flag: 0, tag: route53.CaaTag.ISSUE, value })),
    });

    // Email: the domain with DKIM, MAIL FROM mail.<domain> with SPF, and DMARC. It is here and not in the main stack,
    // so SES can check the domain, and production access can be asked for, before the name servers move.
    this.emailFeedback = new sns.Topic(this, "EmailFeedback", { displayName: "Returned emails and complaints of SES" });
    // The main stack subscribes to it; exported always, for the same reason as the id of the zone.
    this.exportValue(this.emailFeedback.topicArn);
    // Every email of the domain uses this configuration set, also over SMTP, without a header from the application.
    const configurationSet = new ses.ConfigurationSet(this, "EmailEvents", { reputationMetrics: true });
    configurationSet.addEventDestination("Feedback", { destination: ses.EventDestination.snsTopic(this.emailFeedback), events: EMAIL_FEEDBACK_EVENTS });
    const email = new ses.EmailIdentity(this, "EmailDomain", {
      identity: ses.Identity.publicHostedZone(zone),
      mailFromDomain: `mail.${props.domain}`,
      configurationSet,
    });
    new route53.TxtRecord(this, "Dmarc", { zone, recordName: `_dmarc.${props.domain}`, values: [DMARC] });
    const dkim = { 1: [email.dkimDnsTokenName1, email.dkimDnsTokenValue1], 2: [email.dkimDnsTokenName2, email.dkimDnsTokenValue2], 3: [email.dkimDnsTokenName3, email.dkimDnsTokenValue3] };
    for (const key of DKIM_KEYS) {
      const [name, value] = dkim[key];
      new cdk.CfnOutput(this, `DkimRecord${key}`, { value: cdk.Fn.join(" ", [name, "CNAME", value]), description: "Copy to the DNS of the registrar while it is not Route 53." });
    }
    const repository = new ecr.Repository(this, "Images", {
      repositoryName: REPOSITORY_NAME,
      imageScanOnPush: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      lifecycleRules: [{ maxImageCount: KEPT_IMAGES }],
    });
    new cdk.CfnOutput(this, "NameServers", { value: cdk.Fn.join(" ", this.zone.hostedZoneNameServers!), description: "Set these at the registrar of the domain." });
    new cdk.CfnOutput(this, "Repository", { value: repository.repositoryUri });
  }
}
