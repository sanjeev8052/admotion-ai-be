import { Router } from 'express';
import {
  cancelVersion,
  getEditSession,
  getVersionStatus,
  postChatEdit,
  restoreVersion,
  serveVersionThumbnail,
  serveVersionVoiceover,
  streamVersionVideo,
} from '../controllers/projectController.js';
import { requireAuth } from '../middleware/auth.js';
import { createUserRateLimiter } from '../middleware/rateLimit.js';

const router = Router();

const chatRateLimiter = createUserRateLimiter({
  windowMs: 60_000,
  maxRequests: Math.max(1, Number(process.env.CHAT_RATE_LIMIT_PER_MIN || 15)),
  message: 'Too many edit messages sent. Please wait a moment and try again.',
});

router.use(requireAuth);

router.get('/:id/edit-session', getEditSession);
router.post('/:id/chat', chatRateLimiter, postChatEdit);
router.get('/:id/versions/:versionId/status', getVersionStatus);
router.post('/:id/versions/:versionId/restore', restoreVersion);
router.post('/:id/versions/:versionId/cancel', cancelVersion);
router.get('/:id/versions/:versionId/stream', streamVersionVideo);
router.get('/:id/versions/:versionId/thumbnail', serveVersionThumbnail);
router.get('/:id/versions/:versionId/voiceover', serveVersionVoiceover);

export default router;
