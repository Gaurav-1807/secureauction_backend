import type { Request, Response } from 'express';
import { userRepository } from '../repositories/user.repository';
import { roleRepository } from '../repositories/role.repository';
import { sessionRepository } from '../repositories/session.repository';
import { publicUser } from '../services/auth.service';
import { enrollMfa, confirmMfa, disableMfa } from '../services/mfa.service';
import { ApiError } from '../common/problem';
import { myStatus } from '../services/verification.service';
import { listWatch } from '../services/auction.service';
import { listMyBids } from '../services/bidding.service';
import { balances as walletBalances } from '../services/wallet.service';

export async function me(req: Request, res: Response) {
  const user = await userRepository.findById(req.user!.uid);
  if (!user) throw ApiError.notFound('User not found');
  res.json({ ...publicUser(user), roles: req.user!.roles, permissions: req.user!.perms });
}

export async function myBids(req: Request, res: Response) {
  res.json({ bids: await listMyBids(req.user!.uid) });
}

export async function listSessions(req: Request, res: Response) {
  const rows = await sessionRepository.listActiveForUser(req.user!.uid);
  res.json({
    sessions: rows.map((s) => ({ id: s.public_id, device: s.device_label, ip: s.ip, lastUsedAt: s.last_used_at, createdAt: s.created_at })),
  });
}

export async function revokeSession(req: Request, res: Response) {
  const row = await sessionRepository.listActiveForUser(req.user!.uid);
  const target = row.find((s) => s.public_id === req.params.id);
  if (!target) throw ApiError.notFound('Session not found');
  await sessionRepository.update(target.id, { revoked_at: new Date(), revoked_reason: 'user-revoked' });
  res.json({ ok: true });
}

export async function startMfa(req: Request, res: Response) {
  const user = await userRepository.findById(req.user!.uid);
  if (!user) throw ApiError.notFound('User not found');
  const r = await enrollMfa(user.id, user.email);
  res.json({ otpauthUri: r.otpauthUri, secret: r.secret });
}

export async function confirmMfaController(req: Request, res: Response) {
  const codes = await confirmMfa(req.user!.uid, req.body.code);
  res.json({ enabled: true, recoveryCodes: codes });
}

export async function disableMfaController(req: Request, res: Response) {
  await disableMfa(req.user!.uid, req.body.code);
  res.json({ enabled: false });
}

export async function myVerification(req: Request, res: Response) {
  res.json(await myStatus(req.user!.uid));
}

export async function myWatchlist(req: Request, res: Response) {
  res.json({ items: await listWatch(req.user!.uid) });
}

export async function myWallet(req: Request, res: Response) {
  res.json(await walletBalances(req.user!.uid));
}
