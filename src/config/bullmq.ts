import { Queue, Worker, type ConnectionOptions } from 'bullmq';
import IORedis from 'ioredis';
import { env } from './env';
import { logger } from './logger';

let connection: IORedis | null = null;
export function bullConnection(): ConnectionOptions {
  if (!connection) connection = new IORedis(env.REDIS_URL, { maxRetriesPerRequest: null });
  return connection as unknown as ConnectionOptions;
}

const queues = new Map<string, Queue>();
export function getQueue(name: string): Queue {
  let q = queues.get(name);
  if (!q) {
    q = new Queue(name, { connection: bullConnection(), defaultJobOptions: { removeOnComplete: 1000, removeOnFail: 1000, attempts: 3, backoff: { type: 'exponential', delay: 2000 } } });
    queues.set(name, q);
  }
  return q;
}

const workers: Worker[] = [];
export function registerWorker(w: Worker): void {
  workers.push(w);
}

export async function closeBullMQ(): Promise<void> {
  await Promise.all(workers.map((w) => w.close()));
  await Promise.all([...queues.values()].map((q) => q.close()));
  if (connection) {
    connection.disconnect();
    connection = null;
  }
  logger.info('[bullmq] closed');
}
