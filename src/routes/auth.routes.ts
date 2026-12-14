import { Router } from 'express';
import { validate } from '../middleware/validate';
import { authenticate } from '../middleware/authenticate';
import { authRateLimiter } from '../middleware/rate-limiters';
import * as c from '../controllers/auth.controller';
import * as V from '../validators/auth.validators';

const wrap =
  (fn: (req: import('express').Request, res: import('express').Response) => Promise<unknown>) =>
  (req: import('express').Request, res: import('express').Response, next: import('express').NextFunction) =>
    fn(req, res).catch(next);

const router = Router();
router.post('/register', validate(V.registerSchema), wrap(c.register));
router.post('/verify-email', validate(V.verifyEmailSchema), wrap(c.verifyEmail));
router.post('/login', authRateLimiter, validate(V.loginSchema), wrap(c.login));
router.post('/mfa/verify', authRateLimiter, validate(V.mfaLoginSchema), wrap(c.mfaLogin));
router.post('/refresh', wrap(c.refresh));
router.post('/logout', wrap(c.logout));
router.post('/logout-all', authenticate, wrap(c.logoutAll));
router.post('/phone/request-otp', authenticate, validate(V.phoneRequestSchema), wrap(c.requestPhoneOtp));
router.post('/phone/verify-otp', authenticate, validate(V.otpSchema), wrap(c.verifyPhoneOtp));
router.post('/password/forgot', validate(V.forgotSchema), wrap(c.forgotPassword));
router.post('/password/reset', validate(V.resetSchema), wrap(c.resetPassword));
export default router;
