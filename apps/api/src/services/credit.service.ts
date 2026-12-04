
import { randomUUID } from 'node:crypto';
import { db } from '../db';

export class CreditError extends Error {
  constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
    this.name = 'CreditError';
  }
}

interface ReserveInput {
  userId: string;
  tool: string;
  idempotencyKey: string;
}

interface SettlementInput {
  jobId: string;
  provider?: string;
  providerCostUsd?: number;
  errorMessage?: string;
}


// ========================================
// GET CREDIT BALANCE
// ========================================

export async function getCreditBalance(userId: string) {
  const result = await db.query(
    `SELECT
       u.role,
       COALESCE(w.balance, 0) AS balance
     FROM users u
     LEFT JOIN wallets w ON w.user_id = u.id
     WHERE u.id = $1 AND u.verified = true`,
    [userId]
  );

  if (!result.rowCount) {
    throw new CreditError('User not found', 404);
  }

  const user = result.rows[0];
  const unlimited = user.role === 'owner';

  return {
    balance: unlimited ? null : Number(user.balance),
    unlimited
  };
}


// ========================================
// GET TOOL PRICING
// ========================================

export async function getCreditPrices() {
  const result = await db.query(
    `SELECT tool, display_name, credits
     FROM credit_prices
     WHERE enabled = true
     ORDER BY credits, tool`
  );

  return result.rows;
}


// ========================================
// GET TRANSACTION HISTORY
// ========================================

export async function getCreditHistory(
  userId: string
) {

  const result = await db.query(
    `SELECT
       amount,
       reason,
       reference,
       created_at
     FROM credit_ledger
     WHERE user_id = $1
     ORDER BY created_at DESC
     LIMIT 100`,
    [userId]
  );

  return result.rows;
}


// ========================================
// GET GENERATION HISTORY
// ========================================

export async function getGenerationHistory(
  userId: string
) {
  const result = await db.query(
    `SELECT
       id,
       tool,
       quoted_credits,
       reserved_credits,
       charged_credits,
       owner_bypass,
       status,
       created_at,
       completed_at
     FROM generation_jobs
     WHERE user_id = $1
     ORDER BY created_at DESC
     LIMIT 100`,
    [userId]
  );

  return result.rows;
}


// ========================================
// RESERVE CREDITS
// ========================================

export async function reserveCredits(
  input: ReserveInput
) {
  const { userId, tool, idempotencyKey } = input;

  const client = await db.connect();

  try {
    await client.query('BEGIN');

    // Serialize reservations for this user.
    const userResult = await client.query(
      `SELECT id, role
       FROM users
       WHERE id = $1 AND verified = true
       FOR UPDATE`,
      [userId]
    );

    if (!userResult.rowCount) {
      throw new CreditError('User unavailable', 401);
    }

    const user = userResult.rows[0];

    // Prevent duplicate deductions.
    const existing = await client.query(
      `SELECT *
       FROM generation_jobs
       WHERE user_id = $1
       AND idempotency_key = $2`,
      [userId, idempotencyKey]
    );

    if (existing.rowCount) {
      const job = existing.rows[0];

      if (job.tool !== tool) {
        throw new CreditError(
          'Idempotency key already used for another tool',
          409
        );
      }

      await client.query('COMMIT');

      return {
        job,
        reused: true
      };
    }

    // Never trust credit prices from the frontend.
    const priceResult = await client.query(
      `SELECT credits
       FROM credit_prices
       WHERE tool = $1 AND enabled = true`,
      [tool]
    );

    if (!priceResult.rowCount) {
      throw new CreditError(
        'AI tool is unavailable',
        400
      );
    }

    const quotedCredits =
      Number(priceResult.rows[0].credits);

    const ownerBypass = user.role === 'owner';

    const reservedCredits = ownerBypass
      ? 0
      : quotedCredits;

    const jobId = randomUUID();

    if (!ownerBypass) {
      // Atomic conditional update prevents overspending.
      const walletResult = await client.query(
        `UPDATE wallets
         SET balance = balance - $2
         WHERE user_id = $1
         AND balance >= $2
         RETURNING balance`,
        [userId, reservedCredits]
      );

      if (!walletResult.rowCount) {
        throw new CreditError(
          'Insufficient credits',
          402
        );
      }

      await client.query(
        `INSERT INTO credit_ledger
           (user_id, amount, reason, reference)
         VALUES ($1, $2, $3, $4)`,
        [
          userId,
          -reservedCredits,
          'generation_reserve',
          `reserve:${jobId}`
        ]
      );
    }

    const result = await client.query(
      `INSERT INTO generation_jobs (
         id,
         user_id,
         tool,
         idempotency_key,
         quoted_credits,
         reserved_credits,
         owner_bypass,
         status
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,'reserved')
       RETURNING *`,
      [
        jobId,
        userId,
        tool,
        idempotencyKey,
        quotedCredits,
        reservedCredits,
        ownerBypass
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
// COMPLETE SUCCESSFUL GENERATION
// ========================================

export async function completeGeneration(
  input: SettlementInput
) {
  const cost = input.providerCostUsd ?? 0;

  if (!Number.isFinite(cost) || cost < 0) {
    throw new CreditError('Invalid provider cost', 400);
  }

  const client = await db.connect();

  try {
    await client.query('BEGIN');

    const result = await client.query(
      `SELECT *
       FROM generation_jobs
       WHERE id = $1
       FOR UPDATE`,
      [input.jobId]
    );

    if (!result.rowCount) {
      throw new CreditError(
        'Generation job not found',
        404
      );
    }

    const job = result.rows[0];

    if (job.budget_date) {
  throw new CreditError(
    'This job requires provider-aware settlement',
    409
  );
}

    // Settlement is idempotent.
    if (job.status === 'completed') {
      await client.query('COMMIT');
      return job;
    }

    if (job.status !== 'reserved') {
      throw new CreditError(
        'Generation already settled',
        409
      );
    }

    const updated = await client.query(
      `UPDATE generation_jobs
       SET
         status = 'completed',
         charged_credits = reserved_credits,
         provider = $2,
         provider_cost_usd = $3,
         completed_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [
        input.jobId,
        input.provider ?? 'unknown',
        cost
      ]
    );

    // No additional wallet deduction is required.
    // Credits were already reserved.

    await client.query('COMMIT');

    return updated.rows[0];

  } catch (error) {
    await client.query('ROLLBACK');
    throw error;

  } finally {
    client.release();
  }
}


// ========================================
// REFUND FAILED GENERATION
// ========================================

export async function failGeneration(
  input: SettlementInput
) {
  const cost = input.providerCostUsd ?? 0;

  if (!Number.isFinite(cost) || cost < 0) {
    throw new CreditError('Invalid provider cost', 400);
  }

  const client = await db.connect();

  try {
    await client.query('BEGIN');

    const result = await client.query(
      `SELECT *
       FROM generation_jobs
       WHERE id = $1
       FOR UPDATE`,
      [input.jobId]
    );

    if (!result.rowCount) {
      throw new CreditError(
        'Generation job not found',
        404
      );
    }

    const job = result.rows[0];

    if (job.budget_date) {
  throw new CreditError(
    'This job requires provider-aware settlement',
    409
  );
}

    // Prevent duplicate refunds.
    if (job.status === 'failed') {
      await client.query('COMMIT');
      return job;
    }

    if (job.status !== 'reserved') {
      throw new CreditError(
        'Generation already settled',
        409
      );
    }

    const refund = Number(job.reserved_credits);

    if (refund > 0) {
      const walletResult = await client.query(
        `UPDATE wallets
         SET balance = balance + $2
         WHERE user_id = $1
         RETURNING balance`,
        [job.user_id, refund]
      );

      if (!walletResult.rowCount) {
        throw new CreditError(
          'Wallet unavailable',
          500
        );
      }

      await client.query(
        `INSERT INTO credit_ledger
           (user_id, amount, reason, reference)
         VALUES ($1, $2, $3, $4)`,
        [
          job.user_id,
          refund,
          'generation_refund',
          `refund:${job.id}`
        ]
      );
    }

    const updated = await client.query(
      `UPDATE generation_jobs
       SET
         status = 'failed',
         charged_credits = 0,
         provider = $2,
         provider_cost_usd = $3,
         error_message = $4,
         completed_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [
        input.jobId,
        input.provider ?? 'unknown',
        cost,
        (input.errorMessage ?? 'Generation failed')
          .slice(0, 500)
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
