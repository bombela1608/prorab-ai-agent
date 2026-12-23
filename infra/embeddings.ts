// The embedding service online (PILOT-B2, docs/milestones/pilot/backend.md#pilot-b2-knowledge): BGE-M3 in
// text-embeddings-inference, one task on ECS Fargate that only the application, the worker and the release task reach.
// infra/stack.ts adds it only while EMBEDDINGS_ONLINE is true; docs/operations.md#the-embedding-service has the cost and
// the steps to switch it on.
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecrAssets from "aws-cdk-lib/aws-ecr-assets";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as logs from "aws-cdk-lib/aws-logs";
import * as servicediscovery from "aws-cdk-lib/aws-servicediscovery";
import { Construct } from "constructs";
import { fileURLToPath } from "node:url";

/**
 * 1 vCPU and 4 GB: the model takes about 2 GB of memory with the limits of docker/embeddings/Dockerfile, and one
 * processor answers a question in well under a second. Ingesting a long document takes longer, in the worker.
 */
export const EMBEDDINGS_CPU = 1024;
export const EMBEDDINGS_MEMORY_MB = 4096;
/** The port of text-embeddings-inference in its image, as in compose.yaml. */
export const EMBEDDINGS_PORT = 80;
/** The private name of the service inside the network: http://embeddings.prorab.internal. */
export const EMBEDDINGS_NAMESPACE = "prorab.internal";
export const EMBEDDINGS_SERVICE = "embeddings";
/** The image: text-embeddings-inference with the model inside (docker/embeddings/Dockerfile). */
const IMAGE_DIR = fileURLToPath(new URL("../docker/embeddings", import.meta.url));

export interface EmbeddingsProps {
  cluster: ecs.ICluster;
  logGroup: logs.ILogGroup;
}

export class Embeddings extends Construct {
  /** The address that EMBEDDINGS_URL gets. */
  readonly url = `http://${EMBEDDINGS_SERVICE}.${EMBEDDINGS_NAMESPACE}`;
  readonly service: ecs.FargateService;

  constructor(scope: Construct, id: string, props: EmbeddingsProps) {
    super(scope, id);
    const { cluster, logGroup } = props;
    // A private DNS name, so the application finds the task wherever ECS starts it. No load balancer: one task.
    const namespace = new servicediscovery.PrivateDnsNamespace(this, "Namespace", { name: EMBEDDINGS_NAMESPACE, vpc: cluster.vpc });
    // The image of text-embeddings-inference exists for amd64 only, unlike the ARM tasks of the application.
    const task = new ecs.FargateTaskDefinition(this, "Task", {
      cpu: EMBEDDINGS_CPU,
      memoryLimitMiB: EMBEDDINGS_MEMORY_MB,
      runtimePlatform: { cpuArchitecture: ecs.CpuArchitecture.X86_64, operatingSystemFamily: ecs.OperatingSystemFamily.LINUX },
    });
    task.addContainer("embeddings", {
      image: ecs.ContainerImage.fromAsset(IMAGE_DIR, { platform: ecrAssets.Platform.LINUX_AMD64 }),
      portMappings: [{ containerPort: EMBEDDINGS_PORT }],
      logging: ecs.LogDrivers.awsLogs({ streamPrefix: "embeddings", logGroup }),
    });
    // A public address only to pull the image and write logs, as the other tasks (no NAT gateway). Nothing comes in
    // except from the groups that allowFrom names.
    this.service = new ecs.FargateService(this, "Service", {
      cluster,
      taskDefinition: task,
      desiredCount: 1,
      assignPublicIp: true,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      cloudMapOptions: { cloudMapNamespace: namespace, name: EMBEDDINGS_SERVICE, dnsRecordType: servicediscovery.DnsRecordType.A },
      minHealthyPercent: 100,
      maxHealthyPercent: 200,
      circuitBreaker: { rollback: true },
    });
  }

  /** Lets one group of tasks ask the service. */
  allowFrom(peer: ec2.IConnectable, description: string) {
    this.service.connections.allowFrom(peer, ec2.Port.tcp(EMBEDDINGS_PORT), description);
  }
}
