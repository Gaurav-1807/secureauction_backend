import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import IORedis from 'ioredis';
import { createAdapter } from '@socket.io/redis-adapter';
import { env, corsOrigins } from './env';
import { logger } from './logger';
import { verifyStepToken } from './tokens';

let io: Server | null = null;

export function initSocket(httpServer: HttpServer): Server {
  io = new Server(httpServer, { cors: { origin: corsOrigins, credentials: true }, path: '/socket.io' });
  const pub = new IORedis(env.REDIS_URL, { maxRetriesPerRequest: null });
  const sub = pub.duplicate();
  io.adapter(createAdapter(pub, sub));

  // Authenticate with a short-lived WS ticket; anonymous sockets may still watch public rooms.
  io.use((socket, next) => {
    const ticket = socket.handshake.auth?.ticket as string | undefined;
    if (ticket) {
      try {
        const { uid } = verifyStepToken(ticket, 'ws');
        socket.data.uid = uid;
      } catch {
        /* ignore invalid ticket → anonymous */
      }
    }
    next();
  });

  io.on('connection', (socket) => {
    if (socket.data.uid) socket.join(`user:${socket.data.uid}`);
    socket.on('subscribe', (auctionIds: string[]) => {
      for (const id of (auctionIds ?? []).slice(0, 50)) socket.join(`auction:${id}`);
    });
    socket.on('unsubscribe', (auctionIds: string[]) => {
      for (const id of auctionIds ?? []) socket.leave(`auction:${id}`);
    });
  });

  logger.info('[socket] initialised');
  return io;
}

export function getIO(): Server | null {
  return io;
}
export async function closeSocket(): Promise<void> {
  if (io) {
    await io.close();
    io = null;
  }
}
