import {
  CopyObjectCommand,
  CreateBucketCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  NoSuchKey,
  NotFound,
  PutBucketCorsCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { DOWNLOAD_LINK_MINUTES, FileNotFoundError, folderPrefix, UPLOAD_LINK_MINUTES, type FileStore } from "./index";

export interface S3Settings {
  bucket: string;
  region: string;
  /** Address of another S3 service, such as RustFS. Absent for Amazon S3. */
  endpoint?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  forcePathStyle: boolean;
}

function client(settings: S3Settings): S3Client {
  return new S3Client({
    region: settings.region,
    endpoint: settings.endpoint,
    forcePathStyle: settings.forcePathStyle,
    credentials:
      settings.accessKeyId && settings.secretAccessKey
        ? { accessKeyId: settings.accessKeyId, secretAccessKey: settings.secretAccessKey }
        : undefined,
  });
}

/** The HTTP status of a range that starts after the end of the file. */
const RANGE_NOT_SATISFIABLE = 416;

/** File store on S3, or on any service with the S3 interface, such as RustFS. */
export function createS3FileStore(settings: S3Settings): FileStore {
  const s3 = client(settings);
  const bucket = settings.bucket;

  async function size(key: string): Promise<number> {
    try {
      const answer = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
      return answer.ContentLength ?? 0;
    } catch (error) {
      // HeadObject has no body, so a missing file comes as NotFound, not NoSuchKey.
      if (error instanceof NotFound) throw new FileNotFoundError(key, { cause: error });
      throw error;
    }
  }

  return {
    async uploadLink({ key, contentType, size, now }) {
      const seconds = UPLOAD_LINK_MINUTES * 60;
      const url = await getSignedUrl(s3, new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType, ContentLength: size }), {
        expiresIn: seconds,
        signingDate: now,
        // Type and length are part of the signature, so the browser cannot upload another type or a larger file with
        // this link. The browser sets Content-Length itself from the body.
        signableHeaders: new Set(["content-type", "content-length"]),
      });
      return { url, method: "PUT", headers: { "Content-Type": contentType }, expiresAt: new Date(now.getTime() + seconds * 1000) };
    },

    async downloadLink({ key, fileName, now }) {
      const seconds = DOWNLOAD_LINK_MINUTES * 60;
      const disposition = attachmentDisposition(fileName);
      const url = await getSignedUrl(
        s3,
        new GetObjectCommand({ Bucket: bucket, Key: key, ResponseContentDisposition: disposition }),
        { expiresIn: seconds, signingDate: now },
      );
      return { url, method: "GET", headers: {}, expiresAt: new Date(now.getTime() + seconds * 1000) };
    },

    async write({ key, content, contentType }) {
      await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: content, ContentType: contentType }));
    },

    async read(key) {
      try {
        const answer = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        return await answer.Body!.transformToByteArray();
      } catch (error) {
        if (error instanceof NoSuchKey) throw new FileNotFoundError(key, { cause: error });
        throw error;
      }
    },

    size,

    async readStart(key, length) {
      // A range must hold at least one byte: `bytes=0--1` is not one. The size still tells a missing file.
      if (length <= 0) {
        await size(key);
        return new Uint8Array();
      }
      try {
        const answer = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key, Range: `bytes=0-${length - 1}` }));
        return await answer.Body!.transformToByteArray();
      } catch (error) {
        if (error instanceof NoSuchKey) throw new FileNotFoundError(key, { cause: error });
        // An empty file has no first byte, so S3 refuses every range with 416, where the other files return what they have.
        if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === RANGE_NOT_SATISFIABLE) return new Uint8Array();
        throw error;
      }
    },

    async copy({ from, to }) {
      try {
        // CopySource is a path: each part of the key is encoded, the slashes between them stay.
        await s3.send(new CopyObjectCommand({ Bucket: bucket, Key: to, CopySource: `${bucket}/${from.split("/").map(encodeURIComponent).join("/")}` }));
      } catch (error) {
        if (error instanceof NoSuchKey) throw new FileNotFoundError(from, { cause: error });
        throw error;
      }
    },

    async delete(key) {
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },

    async deleteFolder(folder) {
      const prefix = folderPrefix(folder);
      let deleted = 0;
      // A list answers at most 1,000 keys, which is also the most that one DeleteObjects takes. Each round lists again
      // from the start, because the keys of the round before are gone.
      for (;;) {
        const list = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix }));
        const keys = (list.Contents ?? []).map((item) => ({ Key: item.Key! }));
        if (keys.length === 0) return deleted;
        const answer = await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: keys, Quiet: true } }));
        if (answer.Errors?.length) {
          throw new Error(`The file store did not delete ${answer.Errors.length} file(s) under ${prefix}, first: ${answer.Errors[0].Key} ${answer.Errors[0].Code}.`);
        }
        deleted += keys.length;
      }
    },

    async folderEmpty(folder) {
      const list = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: folderPrefix(folder), MaxKeys: 1 }));
      return (list.Contents ?? []).length === 0;
    },
  };
}

/** How long a browser may keep the answer to its CORS question before it asks again. */
const CORS_MAX_AGE_SECONDS = 600;

/**
 * Creates the bucket if it does not exist, and lets the pages at `browserOrigins` upload with the links of `uploadLink`
 * and download with those of `downloadLink`. `npm run dev` and tests use it; online the bucket is made by AWS CDK.
 */
export async function createBucketIfMissing(settings: S3Settings, browserOrigins: string[] = []): Promise<void> {
  const s3 = client(settings);
  try {
    await s3.send(new HeadBucketCommand({ Bucket: settings.bucket }));
  } catch {
    await s3.send(new CreateBucketCommand({ Bucket: settings.bucket }));
  }
  if (browserOrigins.length === 0) return;
  // Without this rule the browser refuses the answer of the PUT to another address, and no photo can be added.
  await s3.send(
    new PutBucketCorsCommand({
      Bucket: settings.bucket,
      CORSConfiguration: { CORSRules: [{ AllowedOrigins: browserOrigins, AllowedMethods: ["PUT", "GET"], AllowedHeaders: ["content-type"], MaxAgeSeconds: CORS_MAX_AGE_SECONDS }] },
    }),
  );
}

/**
 * Content-Disposition of a download with the file's own name. `filename*` (RFC 5987) holds it whole; there `'`, `(`,
 * `)` and `*` must be escaped too, which encodeURIComponent leaves. `filename` is for clients without `filename*`:
 * ASCII only, without quotes or backslashes.
 */
function attachmentDisposition(fileName: string): string {
  const encoded = encodeURIComponent(fileName).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  const ascii = fileName.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
