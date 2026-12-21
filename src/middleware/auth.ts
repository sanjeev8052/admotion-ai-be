import crypto from 'crypto';
import jwt, { type JwtPayload } from 'jsonwebtoken';
import type { Request, Response, NextFunction } from 'express';
import { UserRepo } from '../services/storage.js';

const FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');
let warnedAboutFallbackSecret = false;
let warnedAboutWeakSecret = false;

const JWT_EXPIRES_IN = '7d';
const JWT_ISSUER = 'admotion-ai';
export const AUTH_COOKIE_NAME = 'admotion_token';
const AUTH_COOKIE_MAX_AGE_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

const HEX_RE = /^[0-9a-f]+$/i;
const MEDIA_STREAM_ROUTE_RE = /\/(stream|thumbnail|voiceover)$/i;

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET?.trim() || process.env.SESSION_SECRET?.trim();
  if (secret) {
    if (secret.length < 32 && !warnedAboutWeakSecret) {
      warnedAboutWeakSecret = true;
      console.warn(
        '[Auth] JWT_SECRET/SESSION_SECRET is shorter than 32 characters. Use a stronger random secret in production.'
      );
    }
    return secret;
  }

  if (!warnedAboutFallbackSecret) {
    warnedAboutFallbackSecret = true;
    console.warn(
      '[Auth] JWT_SECRET/SESSION_SECRET is not set. Using a temporary secret; tokens will reset on server restart.'
    );
  }
  return FALLBACK_SECRET;
}

export interface AuthTokenPayload {
  userId: string;
  email: string;
  role: 'user' | 'admin';
  sub?: string;
  iat?: number;
  exp?: number;
  iss?: string;
}

export interface AuthenticatedRequest extends Request {
  auth?: AuthTokenPayload;
}

export type VerifyTokenResult =
  | { ok: true; payload: AuthTokenPayload }
  | { ok: false; reason: 'expired' | 'invalid' };

export type ExtractTokenResult =
  | { token: string; source: 'header' | 'cookie' | 'query' }
  | { token: ''; source: 'none' }
  | { token: ''; source: 'header_invalid' };

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  try {
    if (typeof storedHash !== 'string') return false;
    const parts = storedHash.split(':');
    if (parts.length !== 2) return false;
    const [salt, keyHex] = parts;
    if (!salt || !keyHex || keyHex.length % 2 !== 0 || !HEX_RE.test(keyHex)) {
      return false;
    }
    const keyBuf = Buffer.from(keyHex, 'hex');
    const derivedBuf = crypto.scryptSync(password, salt, 64);
    if (keyBuf.length !== derivedBuf.length) return false;
    return crypto.timingSafeEqual(keyBuf, derivedBuf);
  } catch {
    return false;
  }
}

export function signToken(payload: Pick<AuthTokenPayload, 'userId' | 'email' | 'role'>): string {
  return jwt.sign(
    {
      sub: payload.userId,
      userId: payload.userId,
      email: payload.email,
      role: payload.role,
    },
    getJwtSecret(),
    {
      algorithm: 'HS256',
      expiresIn: JWT_EXPIRES_IN,
      issuer: JWT_ISSUER,
    }
  );
}

export function verifyTokenDetailed(token: string): VerifyTokenResult {
  if (!token || typeof token !== 'string' || token.split('.').length !== 3) {
    return { ok: false, reason: 'invalid' };
  }

  try {
    const decoded = jwt.verify(token, getJwtSecret(), {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
    });

    if (!decoded || typeof decoded === 'string') {
      return { ok: false, reason: 'invalid' };
    }

    const claims = decoded as JwtPayload & Partial<AuthTokenPayload>;
    const userId =
      typeof claims.userId === 'string' && claims.userId.trim()
        ? claims.userId.trim()
        : typeof claims.sub === 'string' && claims.sub.trim()
          ? claims.sub.trim()
          : '';
    const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : '';
    const role = claims.role === 'admin' ? 'admin' : claims.role === 'user' ? 'user' : null;

    if (!userId || !email || !role || typeof claims.exp !== 'number') {
      return { ok: false, reason: 'invalid' };
    }

    return {
      ok: true,
      payload: {
        userId,
        email,
        role,
        sub: userId,
        iat: claims.iat,
        exp: claims.exp,
        iss: claims.iss,
      },
    };
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      return { ok: false, reason: 'expired' };
    }
    return { ok: false, reason: 'invalid' };
  }
}

export function verifyToken(token: string): AuthTokenPayload | null {
  const result = verifyTokenDetailed(token);
  return result.ok ? result.payload : null;
}

function parseCookieValue(cookieHeader: string | undefined, name: string): string {
  if (!cookieHeader) return '';
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const eqIdx = pair.indexOf('=');
    if (eqIdx === -1) continue;
    const key = pair.slice(0, eqIdx).trim();
    if (key !== name) continue;
    const rawVal = pair.slice(eqIdx + 1).trim();
    try {
      return decodeURIComponent(rawVal);
    } catch {
      return rawVal;
    }
  }
  return '';
}

function isMediaStreamRequest(req: Request): boolean {
  return req.method === 'GET' && MEDIA_STREAM_ROUTE_RE.test(req.path || '');
}

export function extractTokenDetailed(
  req: Request,
  options: { allowQuery?: boolean } = {}
): ExtractTokenResult {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.trim().length > 0) {
    const match = header.trim().match(/^Bearer\s+(\S+)$/i);
    if (!match?.[1]) {
      return { token: '', source: 'header_invalid' };
    }
    return { token: match[1].trim(), source: 'header' };
  }

  const cookieToken = parseCookieValue(req.headers.cookie, AUTH_COOKIE_NAME);
  if (cookieToken) {
    return { token: cookieToken, source: 'cookie' };
  }

  const allowQuery = options.allowQuery ?? isMediaStreamRequest(req);
  if (allowQuery && typeof req.query.token === 'string' && req.query.token.trim()) {
    return { token: req.query.token.trim(), source: 'query' };
  }

  return { token: '', source: 'none' };
}

export function extractToken(req: Request, options: { allowQuery?: boolean } = {}): string {
  return extractTokenDetailed(req, options).token;
}

function shouldUseSecureCookie(req: Request): boolean {
  if (process.env.COOKIE_SECURE === 'true') return true;
  if (process.env.COOKIE_SECURE === 'false') return false;
  if (process.env.NODE_ENV !== 'production') return false;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim() === 'https') {
    return true;
  }
  return Boolean(req.secure);
}

function getCookieOptions(req: Request): {
  httpOnly: true;
  sameSite: 'none' | 'lax';
  secure: boolean;
  path: '/';
} {
  const secure = shouldUseSecureCookie(req);
  // Cross-site deployments (e.g. Vercel -> Render) require SameSite=None; Secure
  const sameSite: 'none' | 'lax' = secure ? 'none' : 'lax';
  return {
    httpOnly: true,
    sameSite,
    secure,
    path: '/',
  };
}

export function setAuthCookie(req: Request, res: Response, token: string): void {
  res.cookie(AUTH_COOKIE_NAME, token, {
    ...getCookieOptions(req),
    maxAge: AUTH_COOKIE_MAX_AGE_MS,
  });
}

export function clearAuthCookie(req: Request, res: Response): void {
  res.clearCookie(AUTH_COOKIE_NAME, getCookieOptions(req));
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const extracted = extractTokenDetailed(req);

  if (extracted.source === 'header_invalid') {
    res.status(401).json({
      error: 'Malformed Authorization header. Expected: Bearer <token>.',
      code: 'INVALID_TOKEN',
    });
    return;
  }

  if (!extracted.token) {
    res.status(401).json({
      error: 'Authentication required. Please sign in.',
      code: 'MISSING_TOKEN',
    });
    return;
  }

  const verified = verifyTokenDetailed(extracted.token);
  if (!verified.ok) {
    if (extracted.source === 'cookie') {
      clearAuthCookie(req, res);
    }
    res.status(401).json({
      error:
        verified.reason === 'expired'
          ? 'Session expired. Please sign in again.'
          : 'Invalid authentication token. Please sign in again.',
      code: verified.reason === 'expired' ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN',
    });
    return;
  }

  try {
    const existingUser = await UserRepo.findById(verified.payload.userId);
    if (!existingUser) {
      if (extracted.source === 'cookie') {
        clearAuthCookie(req, res);
      }
      res.status(401).json({
        error: 'User account no longer exists. Please sign in again.',
        code: 'USER_NOT_FOUND',
      });
      return;
    }

    req.auth = {
      ...verified.payload,
      email: existingUser.email,
      role: existingUser.role,
    };
    next();
  } catch (err) {
    console.error('[Auth] Failed to verify user record:', err);
    res.status(500).json({ error: 'Unable to verify authentication session.' });
  }
}
