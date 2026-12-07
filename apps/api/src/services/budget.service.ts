import 'dotenv/config';
import type { PoolClient } from 'pg';
import { CreditError } from './credit.service';

function positiveNumber(
  name: string,
  fallback: number,
  integer = false
): number {
  const value = Number(
    process.env[name] ?? fallback
  );

  if (
    !Number.isFinite(value) ||
    value <= 0 ||
    (integer && !Number.isSafeInteger(value))
  ) {
    throw new Error(`Invalid ${name}`);
  }

  return value;
}

// ========================================
// GENERATION LIMITS
// ========================================

export const generationLimits = {
  userDailyLimit: positiveNumber(
    'IMAGE_MAX_DAILY_GENERATIONS',
    20,
    true
  ),

  ownerDailyLimit: positiveNumber(
    'IMAGE_OWNER_MAX_DAILY_GENERATIONS',
    100,
    true
  ),

  dailyBudgetUsd: positiveNumber(
    'AI_DAILY_BUDGET_USD',
    1
  ),

  videoUserDailyLimit: positiveNumber(
    'VIDEO_MAX_DAILY_GENERATIONS',
    2,
    true
  ),

  videoOwnerDailyLimit: positiveNumber(
    'VIDEO_OWNER_MAX_DAILY_GENERATIONS',
    5,
    true
  ),

  videoCap: positiveNumber(
    'VIDEO_DAILY_BUDGET_USD',
    2
  )
};

// ========================================
// RESERVE DAILY GENERATION BUDGET
// ========================================

export async function reserveBudget(
  client: PoolClient,
  input: {
    userId: string;
    tool: string;
    owner: boolean;
    estimatedCost: number;
  }
) {
  if (
    !Number.isFinite(input.estimatedCost) ||
    input.estimatedCost <= 0
  ) {
    throw new CreditError(
      'Invalid estimated provider cost',
      400
    );
  }

  const isVideo = input.tool === 'video';

  const dateResult = await client.query(
    `SELECT
       (NOW() AT TIME ZONE 'UTC')::date::text
       AS usage_date`
  );

  const usageDate: string =
    dateResult.rows[0].usage_date;

  // Select the correct daily generation limit.

  const dailyLimit = isVideo
    ? input.owner
      ? generationLimits.videoOwnerDailyLimit
      : generationLimits.videoUserDailyLimit
    : input.owner
      ? generationLimits.ownerDailyLimit
      : generationLimits.userDailyLimit;

  // Separate image and video spending limits.

  const toolBudget = isVideo
    ? generationLimits.videoCap
    : generationLimits.dailyBudgetUsd;

  const combinedBudget =
    generationLimits.dailyBudgetUsd +
    generationLimits.videoCap;

  console.log('AI Budget Debug:', {
    tool: input.tool,
    owner: input.owner,
    estimatedCost: input.estimatedCost,
    dailyLimit,
    toolBudget,
    combinedBudget
  });

  // ========================================
  // RESERVE USER GENERATION COUNT
  // ========================================

  await client.query(
    `INSERT INTO ai_user_daily_usage (
       user_id,
       usage_date,
       tool
     )
     VALUES ($1, $2, $3)
     ON CONFLICT DO NOTHING`,
    [
      input.userId,
      usageDate,
      input.tool
    ]
  );

  const userUsage = await client.query(
    `UPDATE ai_user_daily_usage
     SET generation_count =
       generation_count + 1
     WHERE user_id = $1
     AND usage_date = $2
     AND tool = $3
     AND generation_count < $4
     RETURNING generation_count`,
    [
      input.userId,
      usageDate,
      input.tool,
      dailyLimit
    ]
  );

  if (!userUsage.rowCount) {
    throw new CreditError(
      'Daily generation limit reached',
      429
    );
  }

  // ========================================
  // INITIALIZE GLOBAL DAILY USAGE
  // ========================================

  await client.query(
    `INSERT INTO ai_daily_usage (
       usage_date
     )
     VALUES ($1)
     ON CONFLICT DO NOTHING`,
    [usageDate]
  );

  // Lock the daily budget row to prevent
  // concurrent requests exceeding the budget.

  await client.query(
    `SELECT usage_date
     FROM ai_daily_usage
     WHERE usage_date = $1
     FOR UPDATE`,
    [usageDate]
  );

  // ========================================
  // CHECK TOOL-SPECIFIC SPENDING
  // ========================================

  const toolUsageResult = await client.query(
    `SELECT
       COALESCE(
         SUM(
           CASE
             WHEN status = 'reserved'
               THEN estimated_cost_usd
             WHEN status IN ('completed', 'failed')
               THEN provider_cost_usd
             ELSE 0
           END
         ),
         0
       ) AS total_cost
     FROM generation_jobs
     WHERE budget_date = $1
     AND tool = $2`,
    [
      usageDate,
      input.tool
    ]
  );

  const currentToolCost = Number(
    toolUsageResult.rows[0].total_cost
  );

  if (
    Math.round(
      (currentToolCost + input.estimatedCost) *
      1_000_000
    ) >
    Math.round(toolBudget * 1_000_000)
  ) {
    throw new CreditError(
      'Daily tool budget reached',
      429
    );
  }

  // ========================================
  // RESERVE GLOBAL PROVIDER BUDGET
  // ========================================

  const budget = await client.query(
    `UPDATE ai_daily_usage
     SET
       reserved_usd = reserved_usd + $2,
       generation_count = generation_count + 1,
       updated_at = NOW()
     WHERE usage_date = $1
     AND reserved_usd + spent_usd + $2 <= $3
     RETURNING *`,
    [
      usageDate,
      input.estimatedCost,
      combinedBudget
    ]
  );

  if (!budget.rowCount) {
    throw new CreditError(
      'Daily AI capacity reached. Please try again later.',
      429
    );
  }

  console.log('AI Budget Reserved:', {
    tool: input.tool,
    usageDate,
    estimatedCost: input.estimatedCost,
    reservedUsd: budget.rows[0].reserved_usd,
    spentUsd: budget.rows[0].spent_usd
  });

  return usageDate;
}

// ========================================
// SETTLE RESERVED PROVIDER BUDGET
// ========================================

export async function settleBudget(
  client: PoolClient,
  input: {
    budgetDate: string;
    estimatedCost: number;
    accountedCost: number;
  }
) {
  const result = await client.query(
    `UPDATE ai_daily_usage
     SET
       reserved_usd = reserved_usd - $2,
       spent_usd = spent_usd + $3,
       updated_at = NOW()
     WHERE usage_date = $1
     AND reserved_usd >= $2
     RETURNING usage_date`,
    [
      input.budgetDate,
      input.estimatedCost,
      input.accountedCost
    ]
  );

  if (!result.rowCount) {
    throw new Error(
      'Provider budget reconciliation failed'
    );
  }
}