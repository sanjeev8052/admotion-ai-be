import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import {
  listProjects,
  getProject,
  previewScript,
  createAndRenderProject,
  retryRender,
  regenerateProject,
  deleteProject,
  streamVideo,
  serveThumbnail,
  serveVoiceover,
} from '../controllers/videoController.js';

const router = Router();

router.use(requireAuth);
router.get('/', listProjects);
router.get('/:id', getProject);
router.post('/script', previewScript);
router.post('/', createAndRenderProject);
router.post('/:id/retry', retryRender);
router.post('/:id/regenerate', regenerateProject);
router.delete('/:id', deleteProject);
router.get('/:id/stream', streamVideo);
router.get('/:id/thumbnail', serveThumbnail);
router.get('/:id/voiceover', serveVoiceover);

export default router;
