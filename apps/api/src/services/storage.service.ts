
import 'dotenv/config';

import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand
} from '@aws-sdk/client-s3';

import {
  getSignedUrl
} from '@aws-sdk/s3-request-presigner';


// ========================================
// CONFIGURATION
// ========================================

let client: S3Client | undefined;

function getStorageClient(): S3Client {

  if (client) {
    return client;
  }

  const accountId =
    process.env.R2_ACCOUNT_ID;

  const accessKeyId =
    process.env.R2_ACCESS_KEY_ID;

  const secretAccessKey =
    process.env.R2_SECRET_ACCESS_KEY;

  if (
    !accountId ||
    !accessKeyId ||
    !secretAccessKey
  ) {
    throw new Error(
      'Cloudflare R2 credentials are missing'
    );
  }

  client = new S3Client({

    region: 'auto',

    endpoint:
      `https://${accountId}.r2.cloudflarestorage.com`,

    credentials: {
      accessKeyId,
      secretAccessKey
    }
  });

  return client;
}


function getBucket(): string {

  const bucket =
    process.env.R2_BUCKET_NAME;

  if (!bucket) {
    throw new Error(
      'R2_BUCKET_NAME is missing'
    );
  }

  return bucket;
}


// ========================================
// UPLOAD FILE
// ========================================

export async function uploadFile(
  key: string,
  buffer: Buffer,
  contentType: string
) {

  const storage = getStorageClient();

  await storage.send(
    new PutObjectCommand({
      Bucket: getBucket(),
      Key: key,
      Body: buffer,
      ContentType: contentType
    })
  );

  return {
    key,
    contentType,
    size: buffer.length
  };
}


// ========================================
// DOWNLOAD PROVIDER IMAGE AND STORE
// ========================================

export async function storeProviderImage(
  imageUrl: string,
  userId: string,
  jobId: string
) {

  const url = new URL(imageUrl);

  const allowedHost =
    url.hostname === 'fal.media' ||
    url.hostname.endsWith('.fal.media');

  if (
    url.protocol !== 'https:' ||
    !allowedHost ||
    url.username ||
    url.password ||
    url.port
  ) {
    throw new Error(
      'Untrusted provider image URL'
    );
  }

  const response = await fetch(url, {
    signal: AbortSignal.timeout(30000),
    redirect: 'error'
  });

  if (!response.ok) {
    throw new Error(
      `Image download failed: ${response.status}`
    );
  }

  const contentType =
    response.headers
      .get('content-type')
      ?.split(';')[0]
      .trim()
      .toLowerCase();

  const extensions: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp'
  };

  if (
    !contentType ||
    !extensions[contentType]
  ) {
    throw new Error(
      'Unsupported image content type'
    );
  }

  const maxSize = 20 * 1024 * 1024;

  const declaredSize = Number(
    response.headers.get('content-length') || 0
  );

  if (declaredSize > maxSize) {
    throw new Error('Image is too large');
  }

  if (!response.body) {
    throw new Error('Image body is missing');
  }

  const reader = response.body.getReader();

  const chunks: Buffer[] = [];

  let totalSize = 0;

  try {

    while (true) {

      const { done, value } =
        await reader.read();

      if (done) break;

      totalSize += value.byteLength;

      if (totalSize > maxSize) {
        await reader.cancel();
        throw new Error('Image is too large');
      }

      chunks.push(Buffer.from(value));
    }

  } finally {

    reader.releaseLock();
  }

  const buffer = Buffer.concat(chunks);

  if (!buffer.length) {
    throw new Error('Empty image file');
  }

  // Validate common image file signatures.

  const isJpeg =
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff;

  const isPng =
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(
      Buffer.from([
        137, 80, 78, 71,
        13, 10, 26, 10
      ])
    );

  const isWebp =
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP';

  if (
    (contentType === 'image/jpeg' && !isJpeg) ||
    (contentType === 'image/png' && !isPng) ||
    (contentType === 'image/webp' && !isWebp)
  ) {
    throw new Error('Invalid image signature');
  }

  const extension = extensions[contentType];

  // Deterministic key prevents duplicate files
  // when the same job is recovered.

  const key =
    `users/${userId}/images/${jobId}.${extension}`;

  return uploadFile(
    key,
    buffer,
    contentType
  );
}


// ========================================
// CHECK WHETHER FILE EXISTS
// ========================================

export async function fileExists(
  key: string
): Promise<boolean> {

  try {

    await getStorageClient().send(
      new HeadObjectCommand({
        Bucket: getBucket(),
        Key: key
      })
    );

    return true;

  } catch (error) {

    const e = error as {
      name?: string;
      $metadata?: {
        httpStatusCode?: number;
      };
    };

    if (
      e.name === 'NotFound' ||
      e.$metadata?.httpStatusCode === 404
    ) {
      return false;
    }

    throw error;
  }
}


// ========================================
// GENERATE TEMPORARY PREVIEW URL
// ========================================

export async function getPreviewUrl(
  key: string
) {

  return getSignedUrl(
    getStorageClient(),

    new GetObjectCommand({
      Bucket: getBucket(),
      Key: key
    }),

    {
      expiresIn: 900
    }
  );
}


// ========================================
// GENERATE DOWNLOAD URL
// ========================================

export async function getDownloadUrl(
  key: string,
  filename: string
) {

  const safeFilename = filename.replace(
    /[^a-zA-Z0-9._-]/g,
    '_'
  );

  return getSignedUrl(
    getStorageClient(),

    new GetObjectCommand({
      Bucket: getBucket(),
      Key: key,

      ResponseContentDisposition:
        `attachment; filename="${safeFilename}"`
    }),

    {
      expiresIn: 300
    }
  );
}


// ========================================
// DELETE FILE
// ========================================

export async function deleteFile(
  key: string
) {

  await getStorageClient().send(
    new DeleteObjectCommand({
      Bucket: getBucket(),
      Key: key
    })
  );
}
