
import { randomUUID } from 'node:crypto';

import { db } from '../db';

import { CreditError } from './credit.service';

import {
  reserveBudget,
  settleBudget
} from './budget.service';

import {
  IMAGE_MODEL,
  estimateImageCost,
  ImageGenerationInput
} from '../providers/fal.provider';


// ========================================
// TYPES
// ========================================

type ReserveImageInput = ImageGenerationInput & {
  userId: string;
  idempotencyKey: string;
};

type StoredImage = {
  key: string;
  contentType: string;
  size: number;
  width: number;
  height: number;
};

type SettlementInput = {
  jobId: string;
  leaseToken: string;
  image?: StoredImage;
  errorMessage?: string;
  accountedCost: number;
};


// ========================================
// RESERVE CREDITS AND PROVIDER BUDGET
// ========================================

export async function reserveImageGeneration(
  input: ReserveImageInput
) {

  const client = await db.connect();

  try {

    await client.query('BEGIN');

    const users = await client.query(
      `SELECT id, role
       FROM users
       WHERE id = $1
       AND verified = true
       FOR UPDATE`,
      [input.userId]
    );

    if (!users.rowCount) {
      throw new CreditError(
        'User unavailable',
        401
      );
    }

    const payload = {
      prompt: input.prompt,
      style: input.style,
      aspectRatio: input.aspectRatio
    };


    // Check idempotency before reserving anything.

    const existing = await client.query(
      `SELECT *,
         request_payload = $3::jsonb
           AS same_payload
       FROM generation_jobs
       WHERE user_id = $1
       AND idempotency_key = $2`,
      [
        input.userId,
        input.idempotencyKey,
        JSON.stringify(payload)
      ]
    );

    if (existing.rowCount) {

      const job = existing.rows[0];

      if (
        job.tool !== 'image' ||
        !job.budget_date ||
        !job.same_payload
      ) {
        throw new CreditError(
          'Idempotency key already used',
          409
        );
      }

      await client.query('COMMIT');

      return {
        job,
        reused: true
      };
    }


    const priceResult = await client.query(
      `SELECT credits
       FROM credit_prices
       WHERE tool = 'image'
       AND enabled = true`
    );

    if (!priceResult.rowCount) {
      throw new CreditError(
        'Image generator is unavailable',
        503
      );
    }

    const quotedCredits = Number(
      priceResult.rows[0].credits
    );

    const owner =
      users.rows[0].role === 'owner';

    const reservedCredits = owner
      ? 0
      : quotedCredits;

    const jobId = randomUUID();

    const estimatedCost =
      estimateImageCost(input.aspectRatio);


    // Reserve the user's credits.

    if (!owner) {

      const wallet = await client.query(
        `UPDATE wallets
         SET balance = balance - $2
         WHERE user_id = $1
         AND balance >= $2
         RETURNING balance`,
        [
          input.userId,
          reservedCredits
        ]
      );

      if (!wallet.rowCount) {
        throw new CreditError(
          'Insufficient credits',
          402
        );
      }

      await client.query(
        `INSERT INTO credit_ledger (
           user_id,
           amount,
           reason,
           reference
         )
         VALUES (
           $1,
           $2,
           'generation_reserve',
           $3
         )`,
        [
          input.userId,
          -reservedCredits,
          `reserve:${jobId}`
        ]
      );
    }


    // Reserve the daily provider budget.

    const budgetDate = await reserveBudget(
      client,
      {
        userId: input.userId,
        tool: 'image',
        owner,
        estimatedCost
      }
    );


    // Create a persistent generation job.

    const result = await client.query(
      `INSERT INTO generation_jobs (
         id,
         user_id,
         tool,
         idempotency_key,
         quoted_credits,
         reserved_credits,
         owner_bypass,
         status,
         provider,
         model,
         request_payload,
         submission_state,
         estimated_cost_usd,
         budget_date,
         next_retry_at
       )
       VALUES (
         $1,$2,'image',$3,$4,$5,$6,
         'reserved','fal.ai',$7,$8,
         'not_submitted',$9,$10,NOW()
       )
       RETURNING *`,
      [
        jobId,
        input.userId,
        input.idempotencyKey,
        quotedCredits,
        reservedCredits,
        owner,
        IMAGE_MODEL,
        JSON.stringify(payload),
        estimatedCost,
        budgetDate
      ]
    );

    await client.query('COMMIT');

    return {
      job: result.rows[0],
      reused: false
    };

  } catch (error) {

    await client.query('ROLLBACK');
    throw error;

  } finally {

    client.release();
  }
}


// ========================================
// COMPLETE OR REFUND IMAGE GENERATION
// ========================================

export async function settleImageGeneration(
  input: SettlementInput
) {

  if (
    !Number.isFinite(input.accountedCost) ||
    input.accountedCost < 0
  ) {
    throw new Error('Invalid provider cost');
  }

  const client = await db.connect();

  try {

    await client.query('BEGIN');

    const result = await client.query(
      `SELECT *,
         budget_date::text AS budget_day
       FROM generation_jobs
       WHERE id = $1
       AND tool = 'image'
       AND budget_date IS NOT NULL
       FOR UPDATE`,
      [input.jobId]
    );

    if (!result.rowCount) {
      throw new CreditError(
        'Image job not found',
        404
      );
    }

    const job = result.rows[0];

    if (job.status !== 'reserved') {
      await client.query('COMMIT');
      return job;
    }

    if (job.lease_token !== input.leaseToken) {
      throw new CreditError(
        'Worker lease no longer valid',
        409
      );
    }


    // Successful generation.

    if (input.image) {

      const image = input.image;
      const payload = job.request_payload;

      await client.query(
        `INSERT INTO generated_images (
           id,
           user_id,
           job_id,
           prompt,
           style,
           aspect_ratio,
           model,
           storage_key,
           width,
           height,
           content_type,
           file_size_bytes
         )
         VALUES (
           $1,$2,$3,$4,$5,$6,
           $7,$8,$9,$10,$11,$12
         )`,
        [
          randomUUID(),
          job.user_id,
          job.id,
          payload.prompt,
          payload.style,
          payload.aspectRatio,
          job.model,
          image.key,
          image.width,
          image.height,
          image.contentType,
          image.size
        ]
      );

    } else {

      // Failed generation: refund reserved credits.

      const refund = Number(
        job.reserved_credits
      );

      if (refund > 0) {

        const wallet = await client.query(
          `UPDATE wallets
           SET balance = balance + $2
           WHERE user_id = $1
           RETURNING balance`,
          [job.user_id, refund]
        );

        if (!wallet.rowCount) {
          throw new Error(
            'Wallet unavailable for refund'
          );
        }

        await client.query(
          `INSERT INTO credit_ledger (
             user_id,
             amount,
             reason,
             reference
           )
           VALUES (
             $1,
             $2,
             'generation_refund',
             $3
           )`,
          [
            job.user_id,
            refund,
            `refund:${job.id}`
          ]
        );
      }
    }


    // Settle provider budget in the same transaction.

    await settleBudget(client, {
      budgetDate: job.budget_day,
      estimatedCost: Number(
        job.estimated_cost_usd
      ),
      accountedCost: input.accountedCost
    });


    const updated = await client.query(
      `UPDATE generation_jobs
       SET
         status = $2::text,
         charged_credits =
           CASE
             WHEN $2::text = 'completed'
             THEN reserved_credits
             ELSE 0
           END,
         provider_cost_usd = $3,
         provider_cost_estimated = TRUE,
         error_message = $4,
         completed_at = NOW(),
         updated_at = NOW(),
         lease_token = NULL,
         lease_expires_at = NULL,
         next_retry_at = NULL
       WHERE id = $1
       RETURNING *`,
      [
        job.id,
        input.image
          ? 'completed'
          : 'failed',
        input.accountedCost,
        input.image
          ? null
          : (
              input.errorMessage ||
              'Image generation failed'
            ).slice(0, 500)
      ]
    );

    await client.query('COMMIT');

    return updated.rows[0];

  } catch (error) {

    await client.query('ROLLBACK');
    throw error;

  } finally {

    client.release();
  }
}
