import { GenericContainer, Wait, type StartedTestContainer } from "testcontainers";

// The Docker socket inside the Docker machine. Colima and Docker Desktop on a Mac need it for the cleanup container of Testcontainers.
process.env.TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE ??= "/var/run/docker.sock";

/** Images of compose.yaml, so tests run against the same versions as `npm run dev`. */
export const IMAGES = {
  postgres: "pgvector/pgvector:1.0.0-pg17",
  files: "rustfs/rustfs:1.0.7",
  mail: "axllent/mailpit:v1.35.1",
} as const;

export const FILES_KEYS = { accessKeyId: "test-key", secretAccessKey: "test-secret-key" } as const;

const S3_PORT = 9000;
const SMTP_PORT = 1025;
const MAILPIT_API_PORT = 8025;

/** Starts RustFS and returns its address. */
export async function startFiles(): Promise<{ container: StartedTestContainer; endpoint: string }> {
  const container = await new GenericContainer(IMAGES.files)
    .withEnvironment({ RUSTFS_ACCESS_KEY: FILES_KEYS.accessKeyId, RUSTFS_SECRET_KEY: FILES_KEYS.secretAccessKey })
    .withCommand(["/data"])
    .withExposedPorts(S3_PORT)
    .withWaitStrategy(Wait.forListeningPorts())
    .start();
  return { container, endpoint: `http://${container.getHost()}:${container.getMappedPort(S3_PORT)}` };
}

/** Starts Mailpit and returns the SMTP port and the address of its API. */
export async function startMail(): Promise<{ container: StartedTestContainer; host: string; smtpPort: number; api: string }> {
  const container = await new GenericContainer(IMAGES.mail)
    .withExposedPorts(SMTP_PORT, MAILPIT_API_PORT)
    .withWaitStrategy(Wait.forListeningPorts())
    .start();
  const host = container.getHost();
  return {
    container,
    host,
    smtpPort: container.getMappedPort(SMTP_PORT),
    api: `http://${host}:${container.getMappedPort(MAILPIT_API_PORT)}`,
  };
}
