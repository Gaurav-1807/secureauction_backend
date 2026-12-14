import { Worker } from 'bullmq';
import { bullConnection, getQueue, registerWorker } from '../config/bullmq';
import { logger } from '../config/logger';
import { startAuction, closeAuction, sweepAuctions, AUCTIONS_QUEUE } from './auction.jobs';
import { relayOutbox } from '../services/outbox.service';
import { checkLedger } from '../services/reconciliation.service';
import { onPaymentDeadline, onInspectionDeadline } from './order.jobs';
import { purgeExpiredKyc } from '../services/retention.service';
import { decayRiskScores } from '../services/risk.service';

/** Start the auction worker and the repeatable sweeper. Call once at boot (not in test). */
export async function startWorkers(): Promise<void> {
  const worker = new Worker(
    AUCTIONS_QUEUE,
    async (job) => {
      switch (job.name) {
        case 'start':
          await startAuction(job.data.auctionId);
          await relayOutbox();
          return;
        case 'close':
          await closeAuction(job.data.auctionId, job.data.closeVersion);
          await relayOutbox();
          return;
        case 'sweep':
          await sweepAuctions();
          await relayOutbox();
          return;
        case 'reconcile':
          await checkLedger('INR');
          return;
        case 'retention':
          await purgeExpiredKyc();
          return;
        case 'risk-decay':
          await decayRiskScores();
          return;
        case 'order.payment-deadline':
          await onPaymentDeadline(job.data.orderId);
          await relayOutbox();
          return;
        case 'order.inspection-deadline':
          await onInspectionDeadline(job.data.orderId);
          await relayOutbox();
          return;
        default:
          logger.warn('[worker] unknown job', { name: job.name });
      }
    },
    { connection: bullConnection(), concurrency: 5 },
  );
  worker.on('failed', (job, err) => logger.error('[worker] job failed', { name: job?.name, error: err.message }));
  registerWorker(worker);

  // repeatable sweeper every minute
  await getQueue(AUCTIONS_QUEUE).upsertJobScheduler('sweep', { every: 60_000 }, { name: 'sweep', data: {} });
  await getQueue(AUCTIONS_QUEUE).upsertJobScheduler('reconcile', { every: 24 * 3600_000 }, { name: 'reconcile', data: {} });
  await getQueue(AUCTIONS_QUEUE).upsertJobScheduler('retention', { every: 24 * 3600_000 }, { name: 'retention', data: {} });
  await getQueue(AUCTIONS_QUEUE).upsertJobScheduler('risk-decay', { every: 3600_000 }, { name: 'risk-decay', data: {} });
  logger.info('[worker] auction worker + sweeper started');
}
