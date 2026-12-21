import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type { Response } from 'express';
import { CompanyRepo } from '../services/storage.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import type { BrandFont, IBrandingConfig, LogoPosition } from '../types/models.js';

export const LOGOS_DIR = process.env.UPLOADS_LOGOS_DIR?.trim()
  ? path.resolve(process.env.UPLOADS_LOGOS_DIR.trim())
  : path.resolve(process.cwd(), 'uploads', 'logos');

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const ALLOWED_FONTS: BrandFont[] = ['Modern Sans', 'Editorial Serif', 'Condensed Display', 'Technical Mono'];
const ALLOWED_POSITIONS: LogoPosition[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'center'];

function ensureLogosDir(): void {
  if (!fs.existsSync(LOGOS_DIR)) {
    fs.mkdirSync(LOGOS_DIR, { recursive: true });
  }
}

function detectImageExtension(buffer: Buffer): 'png' | 'jpg' | 'webp' | null {
  if (buffer.length < 12) return null;
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return 'png';
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpg';
  }
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

function sanitizeBranding(raw: unknown, fallback?: IBrandingConfig): IBrandingConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const base: IBrandingConfig = fallback || {
    primaryColor: '#1E40AF',
    secondaryColor: '#0F172A',
    font: 'Modern Sans',
    logoPosition: 'top-left',
  };

  const primaryColor =
    typeof obj.primaryColor === 'string' && HEX_COLOR_RE.test(obj.primaryColor)
      ? obj.primaryColor
      : base.primaryColor;
  const secondaryColor =
    typeof obj.secondaryColor === 'string' && HEX_COLOR_RE.test(obj.secondaryColor)
      ? obj.secondaryColor
      : base.secondaryColor;
  const font =
    typeof obj.font === 'string' && ALLOWED_FONTS.includes(obj.font as BrandFont)
      ? (obj.font as BrandFont)
      : base.font;
  const logoPosition =
    typeof obj.logoPosition === 'string' && ALLOWED_POSITIONS.includes(obj.logoPosition as LogoPosition)
      ? (obj.logoPosition as LogoPosition)
      : base.logoPosition;

  return { primaryColor, secondaryColor, font, logoPosition };
}

function safeWebsite(input: unknown): string {
  if (typeof input !== 'string') return '';
  const trimmed = input.trim().slice(0, 240);
  if (!trimmed) return '';
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withProto);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

export async function listCompanies(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const companies = await CompanyRepo.listByOwner(req.auth!.userId);
    res.json({ companies });
  } catch (err) {
    console.error('[Company] List error:', err);
    res.status(500).json({ error: 'Unable to load company profiles.' });
  }
}

export async function createCompany(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const industry = typeof req.body?.industry === 'string' ? req.body.industry.trim() : '';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 1500) : '';
    const tagline = typeof req.body?.tagline === 'string' ? req.body.tagline.trim().slice(0, 160) : '';
    const website = safeWebsite(req.body?.website);

    if (name.length < 2 || name.length > 120) {
      res.status(400).json({ error: 'Company name must be between 2 and 120 characters.' });
      return;
    }
    if (!industry) {
      res.status(400).json({ error: 'Please select an industry.' });
      return;
    }

    const branding = sanitizeBranding(req.body?.branding);
    const company = await CompanyRepo.create({
      ownerId: req.auth!.userId,
      name,
      industry: industry.slice(0, 100),
      description,
      tagline,
      website,
      logoUrl: '',
      branding,
    });
    res.status(201).json({ company });
  } catch (err) {
    console.error('[Company] Create error:', err);
    res.status(500).json({ error: 'Unable to create company profile.' });
  }
}

export async function updateCompany(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const companyId = String(req.params.id || '');
    const existing = await CompanyRepo.findByIdAndOwner(companyId, req.auth!.userId);
    if (!existing) {
      res.status(404).json({ error: 'Company profile not found.' });
      return;
    }

    const patch: Record<string, unknown> = {};
    if (typeof req.body?.name === 'string') {
      const n = req.body.name.trim();
      if (n.length < 2 || n.length > 120) {
        res.status(400).json({ error: 'Company name must be between 2 and 120 characters.' });
        return;
      }
      patch.name = n;
    }
    if (typeof req.body?.industry === 'string' && req.body.industry.trim()) {
      patch.industry = req.body.industry.trim().slice(0, 100);
    }
    if (typeof req.body?.description === 'string') {
      patch.description = req.body.description.trim().slice(0, 1500);
    }
    if (typeof req.body?.tagline === 'string') {
      patch.tagline = req.body.tagline.trim().slice(0, 160);
    }
    if (req.body?.website !== undefined) {
      patch.website = safeWebsite(req.body.website);
    }
    if (req.body?.branding !== undefined) {
      patch.branding = sanitizeBranding(req.body.branding, existing.branding);
    }

    const updated = await CompanyRepo.update(companyId, req.auth!.userId, patch);
    res.json({ company: updated });
  } catch (err) {
    console.error('[Company] Update error:', err);
    res.status(500).json({ error: 'Unable to update company profile.' });
  }
}

export async function uploadCompanyLogo(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const companyId = String(req.params.id || '');
    const existing = await CompanyRepo.findByIdAndOwner(companyId, req.auth!.userId);
    if (!existing) {
      res.status(404).json({ error: 'Company profile not found.' });
      return;
    }

    const file = req.file;
    if (!file || !file.buffer) {
      res.status(400).json({ error: 'Please upload a PNG, JPEG, or WebP logo file.' });
      return;
    }

    const ext = detectImageExtension(file.buffer);
    if (!ext) {
      res.status(400).json({ error: 'Unsupported image format. Please use PNG, JPEG, or WebP.' });
      return;
    }

    ensureLogosDir();
    const filename = `${crypto.randomUUID()}.${ext}`;
    const targetPath = path.resolve(LOGOS_DIR, filename);
    if (!targetPath.startsWith(LOGOS_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid upload path.' });
      return;
    }

    fs.writeFileSync(targetPath, file.buffer);

    if (existing.logoUrl && existing.logoUrl.startsWith('/uploads/logos/')) {
      const oldName = path.basename(existing.logoUrl);
      const oldPath = path.resolve(LOGOS_DIR, oldName);
      if (oldPath.startsWith(LOGOS_DIR + path.sep) && fs.existsSync(oldPath)) {
        fs.unlinkSync(oldPath);
      }
    }

    const logoUrl = `/uploads/logos/${filename}`;
    const updated = await CompanyRepo.update(companyId, req.auth!.userId, { logoUrl });
    res.json({ company: updated, logoUrl });
  } catch (err) {
    console.error('[Company] Logo upload error:', err);
    res.status(500).json({ error: 'Failed to save logo file.' });
  }
}

export async function deleteCompany(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const companyId = String(req.params.id || '');
    const existing = await CompanyRepo.findByIdAndOwner(companyId, req.auth!.userId);
    if (!existing) {
      res.status(404).json({ error: 'Company profile not found.' });
      return;
    }

    if (existing.logoUrl && existing.logoUrl.startsWith('/uploads/logos/')) {
      const oldName = path.basename(existing.logoUrl);
      const oldPath = path.resolve(LOGOS_DIR, oldName);
      if (oldPath.startsWith(LOGOS_DIR + path.sep) && fs.existsSync(oldPath)) {
        fs.unlinkSync(oldPath);
      }
    }

    await CompanyRepo.delete(companyId, req.auth!.userId);
    res.json({ deleted: true });
  } catch (err) {
    console.error('[Company] Delete error:', err);
    res.status(500).json({ error: 'Unable to delete company profile.' });
  }
}
