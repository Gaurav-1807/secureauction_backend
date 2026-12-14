import type { Request, Response } from 'express';
import { signStepToken } from '../config/tokens';

/** Short-lived ticket the Socket.IO client presents in its handshake auth. */
export async function ticket(req: Request, res: Response) {
  res.json({ ticket: signStepToken(req.user!.uid, 'ws', 60) });
}
