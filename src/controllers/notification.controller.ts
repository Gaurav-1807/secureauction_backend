import type { Request, Response } from 'express';
import * as n from '../services/notification.service';
export async function list(req: Request, res: Response) { res.json(await n.list(req.user!.uid, req.query.cursor as string)); }
export async function read(req: Request, res: Response) { res.json(await n.markRead(req.user!.uid, Number(req.params.id))); }
export async function readAll(req: Request, res: Response) { res.json(await n.markAllRead(req.user!.uid)); }
export async function getPrefs(req: Request, res: Response) { res.json({ preferences: await n.getPreferences(req.user!.uid) }); }
export async function setPref(req: Request, res: Response) { res.json(await n.setPreference(req.user!.uid, req.body.channel, req.body.category, req.body.enabled)); }
