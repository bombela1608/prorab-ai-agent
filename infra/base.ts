// What must exist before the main stack (MVP-I5): the DNS zone of the domain, whose name servers the owner sets at the
// registrar before the certificate of the main stack can be checked, and the image repository, to which
// `npm run release` pushes the first image before the services that run it exist.
import * as cdk from "aws-cdk-lib";
import * as ecr from "aws-cdk-lib/aws-ecr";
import * as route53 from "aws-cdk-lib/aws-route53";
import type { Construct } from "constructs";

/** The name of the repository, by which infra/stack.ts finds it. */
export const REPOSITORY_NAME = "prorab";
/** Images kept in the repository, so an older release can be started again. */
const KEPT_IMAGES = 30;

export interface BaseProps extends cdk.StackProps {
  /** The domain of the platform, `<platform>` in the documents. */
  domain: string;
}

export class BaseStack extends cdk.Stack {
  readonly zone: route53.PublicHostedZone;

  constructor(scope: Construct, id: string, props: BaseProps) {
    super(scope, id, props);
    // Kept if the stack goes: a new zone would get new name servers, which the registrar would need again.
    this.zone = new route53.PublicHostedZone(this, "Zone", { zoneName: props.domain });
    this.zone.applyRemovalPolicy(cdk.RemovalPolicy.RETAIN);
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
