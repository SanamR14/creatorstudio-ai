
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

  const dateResult = await client.query(
    `SELECT
       (NOW() AT TIME ZONE 'UTC')::date::text
       AS usage_date`
  );

  const usageDate: string =
    dateResult.rows[0].usage_date;

  const dailyLimit = input.owner
    ? generationLimits.ownerDailyLimit
    : generationLimits.userDailyLimit;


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


  await client.query(
    `INSERT INTO ai_daily_usage (
       usage_date
     )
     VALUES ($1)
     ON CONFLICT DO NOTHING`,
    [usageDate]
  );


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
      generationLimits.dailyBudgetUsd
    ]
  );


  if (!budget.rowCount) {
    throw new CreditError(
      'Daily AI capacity reached. Please try again later.',
      429
    );
  }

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
