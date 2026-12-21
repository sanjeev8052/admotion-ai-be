import crypto from 'crypto';
import type { Request, Response } from 'express';
import { UserRepo, CompanyRepo } from '../services/storage.js';
import {
  clearAuthCookie,
  extractTokenDetailed,
  hashPassword,
  setAuthCookie,
  signToken,
  verifyPassword,
  verifyTokenDetailed,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import { isUsingPostgres } from '../config/db.js';
import { isPixabayConfigured } from '../services/pixabayService.js';
import { isGeminiConfigured } from '../services/geminiService.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function buildCapabilities() {
  return {
    database: isUsingPostgres() ? 'postgresql' : 'local_json',
    pixabayEnabled: isPixabayConfigured(),
    aiEnabled: isGeminiConfigured(),
  };
}

function isUniqueConstraintError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === 'object' &&
      'code' in err &&
      (err as { code?: string }).code === 'P2002'
  );
}

export async function register(req: Request, res: Response): Promise<void> {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const jobTitle = typeof req.body?.jobTitle === 'string' ? req.body.jobTitle.trim() : '';

    if (name.length < 2 || name.length > 100) {
      res.status(400).json({ error: 'Please enter your full name (2–100 characters).' });
      return;
    }
    if (!EMAIL_RE.test(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      return;
    }

    const existing = await UserRepo.findByEmail(email);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const passwordHash = hashPassword(password);
    const user = await UserRepo.create({
      name,
      email,
      passwordHash,
      jobTitle,
      role: 'user',
    });

    const token = signToken({ userId: user.id, email: user.email, role: user.role });
    setAuthCookie(req, res, token);
    res.status(201).json({ token, user });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }
    console.error('[Auth] Register error:', err);
    res.status(500).json({ error: 'Unable to create account right now.' });
  }
}

export async function login(req: Request, res: Response): Promise<void> {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!EMAIL_RE.test(email) || !password) {
      res.status(400).json({ error: 'Please provide both email and password.' });
      return;
    }

    const userRecord = await UserRepo.findByEmail(email);
    if (!userRecord || !verifyPassword(password, userRecord.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const token = signToken({ userId: userRecord.id, email: userRecord.email, role: userRecord.role });
    setAuthCookie(req, res, token);
    const { passwordHash: _omit, ...safeUser } = userRecord;
    res.json({ token, user: safeUser });
  } catch (err) {
    console.error('[Auth] Login error:', err);
    res.status(500).json({ error: 'Unable to sign in right now.' });
  }
}

export async function logout(req: Request, res: Response): Promise<void> {
  clearAuthCookie(req, res);
  res.json({ ok: true });
}

export async function getSession(req: Request, res: Response): Promise<void> {
  try {
    const extracted = extractTokenDetailed(req, { allowQuery: false });
    if (!extracted.token) {
      res.json({ authenticated: false, user: null, capabilities: buildCapabilities() });
      return;
    }

    const verified = verifyTokenDetailed(extracted.token);
    if (!verified.ok) {
      if (extracted.source === 'cookie') clearAuthCookie(req, res);
      res.json({ authenticated: false, user: null, capabilities: buildCapabilities() });
      return;
    }

    const user = await UserRepo.findById(verified.payload.userId);
    if (!user) {
      if (extracted.source === 'cookie') clearAuthCookie(req, res);
      res.json({ authenticated: false, user: null, capabilities: buildCapabilities() });
      return;
    }

    res.json({
      authenticated: true,
      user,
      capabilities: buildCapabilities(),
    });
  } catch (err) {
    console.error('[Auth] getSession error:', err);
    res.json({ authenticated: false, user: null, capabilities: buildCapabilities() });
  }
}

export async function startGuestWorkspace(req: Request, res: Response): Promise<void> {
  try {
    const guestTag = crypto.randomBytes(4).toString('hex');
    const email = `studio-${guestTag}@admotion.local`;
    const randomPassword = crypto.randomBytes(24).toString('hex');
    const user = await UserRepo.create({
      name: 'Studio Producer',
      email,
      passwordHash: hashPassword(randomPassword),
      jobTitle: 'Creative Lead',
      role: 'user',
      isGuest: true,
    });

    await CompanyRepo.create({
      ownerId: user.id,
      name: 'Northline Labs',
      tagline: 'Precision software for distributed engineering teams.',
      description:
        'Northline Labs builds developer observability and release automation tools used by high-reliability engineering teams across North America and Europe.',
      industry: 'Technology & SaaS',
      website: 'https://northlinelabs.example',
      logoUrl: '',
      branding: {
        primaryColor: '#1E40AF',
        secondaryColor: '#0F172A',
        font: 'Modern Sans',
        logoPosition: 'top-left',
      },
    });

    const token = signToken({ userId: user.id, email: user.email, role: user.role });
    setAuthCookie(req, res, token);
    res.status(201).json({ token, user });
  } catch (err) {
    console.error('[Auth] Guest workspace error:', err);
    res.status(500).json({ error: 'Unable to initialize studio workspace.' });
  }
}

export async function getMe(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const user = await UserRepo.findById(req.auth.userId);
    if (!user) {
      clearAuthCookie(req, res);
      res.status(401).json({ error: 'User account not found.' });
      return;
    }
    res.json({
      user,
      capabilities: buildCapabilities(),
    });
  } catch (err) {
    console.error('[Auth] getMe error:', err);
    res.status(500).json({ error: 'Failed to load profile.' });
  }
}

export async function updateMe(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : undefined;
    const jobTitle = typeof req.body?.jobTitle === 'string' ? req.body.jobTitle.trim() : undefined;
    if (name !== undefined && (name.length < 2 || name.length > 100)) {
      res.status(400).json({ error: 'Name must be between 2 and 100 characters.' });
      return;
    }
    const updated = await UserRepo.update(req.auth.userId, { name, jobTitle });
    if (!updated) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    res.json({ user: updated });
  } catch (err) {
    console.error('[Auth] updateMe error:', err);
    res.status(500).json({ error: 'Failed to update profile.' });
  }
}
