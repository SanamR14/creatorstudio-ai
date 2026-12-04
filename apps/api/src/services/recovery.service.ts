import { db } from '../db';
import { claimImageJob, processImageJob } from './image.service';

let timer: ReturnType<typeof setInterval> | undefined;
let running = false;
let lastDiagnostic = 0;

async function processPendingJobs() {
  if (running) return;
  running = true;
  try {
    for (let i = 0; i < 5; i++) {
      const job = await claimImageJob();
      if (!job) {
        if (i === 0 && Date.now() - lastDiagnostic >= 30000) {
          lastDiagnostic = Date.now();
          const result = await db.query(`SELECT id, submission_state,
            recovery_attempts, next_retry_at, lease_expires_at,
            CASE WHEN budget_date IS NULL THEN 'missing budget date'
              WHEN submission_state NOT IN ('not_submitted','submitting','submitted') THEN 'submission needs review'
              WHEN next_retry_at > NOW() THEN 'waiting for retry'
              WHEN lease_expires_at >= NOW() THEN 'active lease'
              ELSE 'eligible or concurrently claimed' END AS reason
            FROM generation_jobs WHERE tool = 'image' AND status = 'reserved'
            ORDER BY created_at LIMIT 20`);
          console.log('[RECOVERY] No job claimed', result.rows);
        }
        break;
      }
      console.log('[RECOVERY] Claimed job', job.id);
      await processImageJob(job);
    }
  } catch (error) {
    const e = error as { code?: string; message?: string };
    console.error('[RECOVERY] Cycle failed', e.code,
      String(e.message ?? 'Unknown error').replace(/https?:\/\/[^\s]+/gi, '[redacted URL]'));
  } finally {
    running = false;
  }
}

export function startRecoveryWorker() {
  if (timer) return;
  console.log('Image recovery worker started (10-second polling)');
  timer = setInterval(() => { void processPendingJobs(); }, 10000);
  void processPendingJobs();
}

export function stopRecoveryWorker() {
  if (timer) clearInterval(timer);
  timer = undefined;
}
