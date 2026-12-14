import { Router } from 'express';
import { health, readiness } from '../controllers/health.controller';

const router = Router();
router.get('/health', health);
router.get('/readyz', readiness);
export default router;
