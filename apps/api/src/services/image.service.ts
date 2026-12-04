
import { randomUUID } from 'node:crypto';

import { db } from '../db';

import {
  CreditError,
  getCreditBalance
} from './credit.service';

import {
  reserveImageGeneration,
  settleImageGeneration
} from './image-credit.service';

import {
  IMAGE_MODEL,
  IMAGE_STYLES,
  IMAGE_SIZES,
  ImageGenerationInput,
  submitImageGeneration,
  getImageGenerationStatus,
  getImageGenerationResult
} from '../providers/fal.provider';

import {
  storeProviderImage,
  getPreviewUrl,
  getDownloadUrl
} from './storage.service';

import {
  generationLimits
} from './budget.service';


// ========================================
// CONFIGURATION
// ========================================

export function imageGenerationEnabled() {

  return (
    process.env.ENABLE_IMAGE_GENERATION === 'true'
  );
}


export async function getImageConfig() {

  const result = await db.query(
    `SELECT credits, enabled
     FROM credit_prices
     WHERE tool = 'image'`
  );

  return {
    enabled:
      imageGenerationEnabled() &&
      Boolean(result.rows[0]?.enabled),

    model: IMAGE_MODEL,

    credits: Number(
      result.rows[0]?.credits ?? 10
    ),

    styles: Object.keys(IMAGE_STYLES),

    aspectRatios: IMAGE_SIZES,

    dailyUserLimit:
      generationLimits.userDailyLimit
  };
}


// ========================================
// PUBLIC JOB REPRESENTATION
// ========================================

function publicJob(job: any) {

  return {
    id: job.id,

    status: job.status,

    submissionState:
      job.submission_state,

    quotedCredits:
      Number(job.quoted_credits),

    reservedCredits:
      Number(job.reserved_credits),

    chargedCredits:
      Number(job.charged_credits),

    ownerBypass:
      job.owner_bypass,

    prompt:
      job.request_payload?.prompt,

    style:
      job.request_payload?.style,

    aspectRatio:
      job.request_payload?.aspectRatio,

    error:
      job.status === 'failed'
        ? job.error_message
        : null,

    requiresReview:
      job.submission_state === 'unknown' ||
      (job.status === 'reserved' && Number(job.recovery_attempts) >= 10),

    createdAt: job.created_at,

    completedAt: job.completed_at
  };
}


// ========================================
// CREATE IMAGE GENERATION REQUEST
// ========================================

export async function createImageJob(
  input: ImageGenerationInput & {
    userId: string;
    idempotencyKey: string;
  }
) {

  if (!imageGenerationEnabled()) {
    throw new CreditError(
      'Image generation is currently disabled',
      503
    );
  }

  if (
    !process.env.FAL_KEY ||
    !process.env.R2_ACCOUNT_ID ||
    !process.env.R2_ACCESS_KEY_ID ||
    !process.env.R2_SECRET_ACCESS_KEY ||
    !process.env.R2_BUCKET_NAME
  ) {
    throw new CreditError(
      'Image generation is not configured',
      503
    );
  }

  const result =
    await reserveImageGeneration(input);

  return {
    message: result.reused
      ? 'Existing generation returned'
      : 'Image generation queued',

    reused: result.reused,

    job: publicJob(result.job),

    wallet: await getCreditBalance(
      input.userId
    )
  };
}


// ========================================
// CLAIM A JOB FOR PROCESSING
// ========================================

export async function claimImageJob() {

  const leaseToken = randomUUID();

  const result = await db.query(
    `WITH candidate AS (
       SELECT id
       FROM generation_jobs
       WHERE tool = 'image'
       AND budget_date IS NOT NULL
       AND status = 'reserved'
       AND submission_state IN (
         'not_submitted',
         'submitting',
         'submitted'
       )
       AND (
         next_retry_at IS NULL
         OR next_retry_at <= NOW()
       )
       AND (
         lease_expires_at IS NULL
         OR lease_expires_at < NOW()
       )
       ORDER BY created_at
       LIMIT 1
       FOR UPDATE SKIP LOCKED
     )
     UPDATE generation_jobs j
     SET
       lease_token = $1,
       lease_expires_at =
         NOW() + INTERVAL '120 seconds',
       updated_at = NOW()
     FROM candidate
     WHERE j.id = candidate.id
     RETURNING j.*`,
    [leaseToken]
  );

  return result.rows[0] || null;
}


// ========================================
// RELEASE JOB FOR LATER PROCESSING
// ========================================

async function releaseJob(
  jobId: string,
  leaseToken: string,
  delaySeconds = 10,
  incrementAttempts = false
) {

  await db.query(
    `UPDATE generation_jobs
     SET
       lease_token = NULL,
       lease_expires_at = NULL,
       next_retry_at =
         NOW() + ($3::int * INTERVAL '1 second'),
       recovery_attempts =
         recovery_attempts +
         CASE WHEN $4::boolean THEN 1 ELSE 0 END,
       updated_at = NOW()
     WHERE id = $1
     AND lease_token = $2
     AND status = 'reserved'`,
    [
      jobId,
      leaseToken,
      delaySeconds,
      incrementAttempts
    ]
  );
}


// ========================================
// MARK AMBIGUOUS PROVIDER SUBMISSION
// ========================================

async function markUnknown(
  jobId: string,
  leaseToken: string
) {

  await db.query(
    `UPDATE generation_jobs
     SET
       submission_state = 'unknown',
       lease_token = NULL,
       lease_expires_at = NULL,
       next_retry_at = NULL,
       error_message =
         'Provider submission requires reconciliation',
       updated_at = NOW()
     WHERE id = $1
     AND lease_token = $2
     AND status = 'reserved'`,
    [jobId, leaseToken]
  );
}


// ========================================
// PROCESS GENERATION JOB
// ========================================

// Log only diagnostic metadata, never provider URLs or credentials.
function logProcessingError(jobId: string, stage: string, error: unknown) {
  const e = error as { name?: string; message?: string; code?: string; status?: number } | null;
  const message = String(e?.message ?? 'Unknown error')
    .replace(/https?:\/\/[^\s]+/gi, '[redacted URL]');
  console.error('[IMAGE] Processing failed', {
    jobId, stage, name: e?.name, code: e?.code,
    status: e?.status, message
  });
}

export async function processImageJob(job: any) {
  const jobId: string = job.id;
  const leaseToken: string = job.lease_token;
  const estimatedCost = Number(job.estimated_cost_usd);
  let stage = 'initialization';
  let requestId: string | null = job.provider_request_id;

  console.log('[IMAGE] Processing', {
    jobId, submissionState: job.submission_state,
    requestId, recoveryAttempts: job.recovery_attempts
  });

  const heartbeat = setInterval(() => {
    void db.query(
      `UPDATE generation_jobs
       SET lease_expires_at = NOW() + INTERVAL '120 seconds'
       WHERE id = $1 AND lease_token = $2 AND status = 'reserved'`,
      [jobId, leaseToken]
    ).catch(error => logProcessingError(jobId, 'lease renewal', error));
  }, 30000);

  try {
    if (!requestId && job.submission_state !== 'not_submitted') {
      await markUnknown(jobId, leaseToken);
      return;
    }

    // An existing request ID always takes precedence over submission state.
    if (!requestId) {
      if (!imageGenerationEnabled()) {
        await settleImageGeneration({ jobId, leaseToken, accountedCost: 0,
          errorMessage: 'Image generation is disabled' });
        return;
      }
      stage = 'claim submission';
      const claimed = await db.query(
        `UPDATE generation_jobs SET submission_state = 'submitting', updated_at = NOW()
         WHERE id = $1 AND lease_token = $2 AND status = 'reserved'
         AND submission_state = 'not_submitted' AND provider_request_id IS NULL
         RETURNING id`, [jobId, leaseToken]);
      if (!claimed.rowCount) return;
      try {
        stage = 'provider submission';
        const submitted = await submitImageGeneration(job.request_payload);
        requestId = submitted.requestId;
        if (!requestId) throw new Error('Provider returned no request ID');
        stage = 'save provider request ID';
        const saved = await db.query(
          `UPDATE generation_jobs SET provider_request_id = $3,
           submission_state = 'submitted', submitted_at = NOW(), updated_at = NOW()
           WHERE id = $1 AND lease_token = $2 AND status = 'reserved'
           RETURNING id`, [jobId, leaseToken, requestId]);
        if (!saved.rowCount) throw new Error('Submission lease lost');
      } catch (error) {
        logProcessingError(jobId, stage, error);
        console.error('[IMAGE] Submission requires reconciliation', { jobId, requestId });
        await markUnknown(jobId, leaseToken);
        return;
      }
    }

    stage = 'provider status';
    const providerStatus = await getImageGenerationStatus(requestId);
    const status = String(providerStatus.status).trim().toUpperCase();
    console.log('[IMAGE] Provider status', { jobId, status });
    if (status === 'IN_QUEUE' || status === 'IN_PROGRESS') {
      await releaseJob(jobId, leaseToken, 10);
      return;
    }
    if (status === 'FAILED' || status === 'CANCELLED') {
      stage = 'failure settlement';
      await settleImageGeneration({ jobId, leaseToken, accountedCost: estimatedCost,
        errorMessage: 'AI provider could not generate the image' });
      return;
    }
    if (status !== 'COMPLETED') {
      throw new Error(`Unexpected provider status: ${status}`);
    }

    stage = 'provider result';
    let generated;
    try {
      generated = await getImageGenerationResult(requestId);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message === 'Generated image failed safety checks' ||
          message === 'Provider did not return an image') {
        stage = 'failure settlement';
        await settleImageGeneration({ jobId, leaseToken, accountedCost: estimatedCost,
          errorMessage: 'Provider returned no usable image' });
        return;
      }
      throw error;
    }
    console.log('[IMAGE] Provider result received', { jobId });
    stage = 'validate image dimensions';
    const width = Number(generated.image.width);
    const height = Number(generated.image.height);
    if (!Number.isSafeInteger(width) || width <= 0 ||
        !Number.isSafeInteger(height) || height <= 0) {
      throw new Error('Provider returned invalid image dimensions');
    }
    stage = 'R2 upload';
    const stored = await storeProviderImage(generated.image.url, job.user_id, jobId);
    console.log('[IMAGE] R2 upload successful', { jobId, key: stored.key });
    stage = 'database settlement';
    await settleImageGeneration({ jobId, leaseToken, accountedCost: estimatedCost,
      image: { key: stored.key, contentType: stored.contentType,
        size: stored.size, width, height } });
    stage = 'verify settlement';
    const verified = await db.query(
      `SELECT j.status, j.charged_credits, i.id AS image_id
       FROM generation_jobs j LEFT JOIN generated_images i ON i.job_id = j.id
       WHERE j.id = $1`, [jobId]);
    const final = verified.rows[0];
    if (final?.status !== 'completed' || !final.image_id) {
      throw new Error('Settlement did not produce a completed image job');
    }
    console.log('[IMAGE] Generation completed', { jobId,
      imageId: final.image_id, chargedCredits: final.charged_credits });
  } catch (error) {
    logProcessingError(jobId, stage, error);
    const delay = Math.min(300, 10 * 2 ** Math.min(Number(job.recovery_attempts) || 0, 5));
    await releaseJob(jobId, leaseToken, delay, true);
    console.log('[IMAGE] Retry scheduled if job remains reserved', { jobId, delay });
  } finally {
    clearInterval(heartbeat);
  }
}


// ========================================
// PUBLIC IMAGE REPRESENTATION
// ========================================

async function publicImage(image: any) {

  return {
    id: image.id,

    jobId: image.job_id,

    projectId: image.project_id,

    prompt: image.prompt,

    style: image.style,

    aspectRatio: image.aspect_ratio,

    model: image.model,

    width: image.width,

    height: image.height,

    contentType: image.content_type,

    size: Number(image.file_size_bytes),

    createdAt: image.created_at,

    previewUrl: await getPreviewUrl(
      image.storage_key
    )
  };
}


// ========================================
// GET GENERATION JOB
// ========================================

export async function getImageJob(
  userId: string,
  jobId: string
) {

  const result = await db.query(
    `SELECT *
     FROM generation_jobs
     WHERE id = $1
     AND user_id = $2
     AND tool = 'image'
     AND budget_date IS NOT NULL`,
    [jobId, userId]
  );

  if (!result.rowCount) {
    throw new CreditError(
      'Generation job not found',
      404
    );
  }

  const job = result.rows[0];

  const images = await db.query(
    `SELECT *
     FROM generated_images
     WHERE job_id = $1
     AND user_id = $2
     AND deleted_at IS NULL`,
    [jobId, userId]
  );

  return {
    ...publicJob(job),

    image: images.rowCount
      ? await publicImage(images.rows[0])
      : null,

    wallet: await getCreditBalance(userId)
  };
}


// ========================================
// GET GENERATION HISTORY
// ========================================

export async function listImageJobs(
  userId: string
) {

  const result = await db.query(
    `SELECT *
     FROM generation_jobs
     WHERE user_id = $1
     AND tool = 'image'
     AND budget_date IS NOT NULL
     ORDER BY created_at DESC
     LIMIT 100`,
    [userId]
  );

  return result.rows.map(publicJob);
}


// ========================================
// GET USER IMAGE GALLERY
// ========================================

export async function listImages(
  userId: string
) {

  const result = await db.query(
    `SELECT *
     FROM generated_images
     WHERE user_id = $1
     AND deleted_at IS NULL
     ORDER BY created_at DESC
     LIMIT 50`,
    [userId]
  );

  return Promise.all(
    result.rows.map(publicImage)
  );
}


// ========================================
// GET OWNED IMAGE
// ========================================

async function getOwnedImage(
  userId: string,
  imageId: string
) {

  const result = await db.query(
    `SELECT *
     FROM generated_images
     WHERE id = $1
     AND user_id = $2
     AND deleted_at IS NULL`,
    [imageId, userId]
  );

  if (!result.rowCount) {
    throw new CreditError(
      'Image not found',
      404
    );
  }

  return result.rows[0];
}


export async function getImage(
  userId: string,
  imageId: string
) {

  const image = await getOwnedImage(
    userId,
    imageId
  );

  return publicImage(image);
}


// ========================================
// DOWNLOAD IMAGE
// ========================================

export async function downloadImage(
  userId: string,
  imageId: string
) {

  const image = await getOwnedImage(
    userId,
    imageId
  );

  const extension =
    image.storage_key.split('.').pop();

  return {
    url: await getDownloadUrl(
      image.storage_key,
      `creatorstudio-${image.id}.${extension}`
    )
  };
}


// ========================================
// ASSOCIATE IMAGE WITH PROJECT
// ========================================

export async function assignImageToProject(
  userId: string,
  imageId: string,
  projectId: string | null
) {

  const result = await db.query(
    `UPDATE generated_images
     SET project_id = $3::uuid
     WHERE id = $1
     AND user_id = $2
     AND deleted_at IS NULL
     AND (
       $3::uuid IS NULL
       OR EXISTS (
         SELECT 1
         FROM projects
         WHERE id = $3::uuid
         AND user_id = $2
         AND kind = 'image'
       )
     )
     RETURNING *`,
    [imageId, userId, projectId]
  );

  if (!result.rowCount) {
    throw new CreditError(
      'Image or project not found',
      404
    );
  }

  return publicImage(result.rows[0]);
}


// ========================================
// SOFT DELETE IMAGE
// ========================================

export async function removeImage(
  userId: string,
  imageId: string
) {

  const result = await db.query(
    `UPDATE generated_images
     SET deleted_at = NOW()
     WHERE id = $1
     AND user_id = $2
     AND deleted_at IS NULL
     RETURNING id`,
    [imageId, userId]
  );

  if (!result.rowCount) {
    throw new CreditError(
      'Image not found',
      404
    );
  }

  return {
    ok: true
  };
}
