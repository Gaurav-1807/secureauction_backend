import { Router } from 'express';
import { buildOpenApi } from '../config/openapi';

/** All /api/v1 routers mount here. Modules add their routers as they are built. */
const router = Router();

router.get('/', (_req, res) => {
  res.json({ name: 'Secure Auction API', version: 'v1', docs: '/api/v1/openapi.json (coming in Phase 0)' });
});

router.get('/openapi.json', (_req, res) => { res.json(buildOpenApi()); });

router.get('/time', (_req, res) => {
  res.json({ epochMs: Date.now(), iso: new Date().toISOString() });
});

export default router;
