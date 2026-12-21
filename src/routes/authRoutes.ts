import { Router } from 'express';
import {
  register,
  login,
  logout,
  getSession,
  startGuestWorkspace,
  getMe,
  updateMe,
} from '../controllers/authController.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

router.post('/register', register);
router.post('/login', login);
router.post('/logout', logout);
router.post('/demo', startGuestWorkspace);
router.get('/session', getSession);
router.get('/me', requireAuth, getMe);
router.patch('/me', requireAuth, updateMe);

export default router;
