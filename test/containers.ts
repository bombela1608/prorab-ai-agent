import { GenericContainer, Wait, type StartedTestContainer } from "testcontainers";

// The Docker socket inside the Docker machine. Colima and Docker Desktop on a Mac need it for the cleanup container of Testcontainers.
process.env.TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE ??= "/var/run/docker.sock";

/**
 * Images of compose.yaml, so tests run against the same versions as `npm run dev`.
 * They come from registries that need no login: anonymous Docker Hub pulls fail in CI with "unauthorized" (#339).
 * mirror.gcr.io is Google's copy of Docker Hub; ghcr.io is where RustFS, Mailpit and Testcontainers publish too. Same tags, same digests.
 */
export const IMAGES = {
  postgres: "mirror.gcr.io/pgvector/pgvector:1.0.0-pg17",
  files: "ghcr.io/rustfs/rustfs:1.0.7",
  mail: "ghcr.io/axllent/mailpit:v1.35.1",
} as const;

/** The cleanup container Testcontainers starts by itself. Its version is the one the installed Testcontainers asks for. */
export const RYUK_IMAGE = "ghcr.io/testcontainers/ryuk:0.14.0";
process.env.RYUK_CONTAINER_IMAGE ??= RYUK_IMAGE;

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
