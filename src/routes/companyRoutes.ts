import { Router } from 'express';
import multer from 'multer';
import { requireAuth } from '../middleware/auth.js';
import {
  listCompanies,
  createCompany,
  updateCompany,
  uploadCompanyLogo,
  deleteCompany,
} from '../controllers/companyController.js';

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024 },
});

router.use(requireAuth);
router.get('/', listCompanies);
router.post('/', createCompany);
router.patch('/:id', updateCompany);
router.post('/:id/logo', upload.single('logo'), uploadCompanyLogo);
router.delete('/:id', deleteCompany);

export default router;
