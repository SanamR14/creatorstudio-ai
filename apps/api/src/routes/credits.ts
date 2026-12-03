
import {
  Router,
  RequestHandler
} from 'express';

import { z } from 'zod';

import {
  CreditError,
  getCreditBalance,
  getCreditPrices,
  getCreditHistory,
  getGenerationHistory,
  reserveCredits,
  completeGeneration,
  failGeneration
} from '../services/credit.service';


export function createCreditRouter(
  auth: RequestHandler
) {
  const router = Router();


  // Public pricing information

  router.get('/prices', async (_req, res) => {
    res.json(await getCreditPrices());
  });


  // Current user's balance

  router.get('/balance', auth, async (_req, res) => {
    const userId = res.locals.user.id;

    res.json(await getCreditBalance(userId));
  });


  // Current user's transactions

  router.get('/history', auth, async (_req, res) => {
    const userId = res.locals.user.id;

    res.json(await getCreditHistory(userId));
  });


  // Current user's generation history

  router.get('/jobs', auth, async (_req, res) => {
    const userId = res.locals.user.id;

    res.json(await getGenerationHistory(userId));
  });


  // Development-only simulated generation.
  // Never calls a real AI provider.

  router.post('/simulate', auth, async (req, res) => {

    if (
      process.env.NODE_ENV === 'production' ||
      process.env.ENABLE_CREDIT_SIMULATION !== 'true'
    ) {
      res.status(404).json({
        error: 'Not found'
      });
      return;
    }

    const input = z.object({
      tool: z.string().min(1).max(50),

      outcome: z.enum([
        'success',
        'failure'
      ]),

      idempotencyKey: z.string().uuid()

    }).parse(req.body);

    const userId = res.locals.user.id;

    const reservation = await reserveCredits({
      userId,
      tool: input.tool,
      idempotencyKey: input.idempotencyKey
    });

    const job = reservation.job;

    if (reservation.reused) {
      res.json({
        message: 'Existing generation request',
        reused: true,
        job,
        wallet: await getCreditBalance(userId)
      });
      return;
    }

    // Simulate a provider response.

    if (input.outcome === 'failure') {
      const failedJob = await failGeneration({
        jobId: job.id,
        provider: 'simulation',
        providerCostUsd: 0,
        errorMessage: 'Simulated generation failure'
      });

      res.json({
        message: 'Generation failed. Credits refunded.',
        job: failedJob,
        wallet: await getCreditBalance(userId)
      });

      return;
    }

    const completedJob = await completeGeneration({
      jobId: job.id,
      provider: 'simulation',
      providerCostUsd: 0
    });

    res.json({
      message: 'Generation completed successfully',
      job: completedJob,
      wallet: await getCreditBalance(userId)
    });
  });


  return router;
}
