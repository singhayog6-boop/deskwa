import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { getSetting, setSetting } from './db.ts';

// In-memory session store for unlocked Admin PIN sessions
const adminSessions = new Map<string, number>();
const SESSION_TTL_MS = 1000 * 60 * 60 * 4; // 4 hours

export function hashPin(pin: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pin, salt, 64).toString('hex');
  return { hash, salt };
}

export function verifyPin(pin: string, storedHash: string, salt: string): boolean {
  if (!pin || !storedHash || !salt) return false;
  const candidate = crypto.scryptSync(pin, salt, 64);
  const stored = Buffer.from(storedHash, 'hex');
  if (candidate.length !== stored.length) return false;
  return crypto.timingSafeEqual(candidate, stored);
}

export function isPinConfigured(): boolean {
  const hash = getSetting('admin_pin_hash');
  return Boolean(hash && hash.length > 0);
}

export function createAdminSession(): string {
  const token = crypto.randomBytes(32).toString('hex');
  adminSessions.set(token, Date.now() + SESSION_TTL_MS);
  return token;
}

export function revokeAdminSession(token?: string): void {
  if (token) {
    adminSessions.delete(token);
  } else {
    adminSessions.clear();
  }
}

export function extractBearerToken(req: Request): string {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  return '';
}

export function extractSessionToken(req: Request): string {
  const bearer = extractBearerToken(req);
  if (bearer) return bearer;
  const cookieHeader = String(req.headers.cookie || '');
  for (const part of cookieHeader.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === 'deskwa_session') return decodeURIComponent(rest.join('='));
  }
  return '';
}

export function setSessionCookie(res: Response, token: string): void {
  res.setHeader(
    'Set-Cookie',
    `deskwa_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/`
  );
}

export function clearSessionCookie(res: Response): void {
  res.setHeader(
    'Set-Cookie',
    'deskwa_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'
  );
}

export function isAdminUnlocked(req: Request): boolean {
  if (!isPinConfigured()) return true;
  const token = extractSessionToken(req);
  if (!token) return false;
  const expiresAt = adminSessions.get(token);
  if (!expiresAt) return false;
  if (Date.now() > expiresAt) {
    adminSessions.delete(token);
    return false;
  }
  return true;
}

const MAX_FAILED_PIN_ATTEMPTS = 10;
const PIN_LOCK_DURATION_MS = 15 * 60 * 1000; // 15 minutes

export function getPinLockState(): {
  locked: boolean;
  retryAfterSec: number;
  remainingAttempts: number;
} {
  const lockedUntil = Number(getSetting('pin_locked_until') || 0);
  const now = Date.now();
  if (lockedUntil > now) {
    return {
      locked: true,
      retryAfterSec: Math.ceil((lockedUntil - now) / 1000),
      remainingAttempts: 0,
    };
  }
  if (lockedUntil && lockedUntil <= now) {
    setSetting('pin_locked_until', '');
    setSetting('pin_failed_attempts', '0');
  }
  const attempts = Number(getSetting('pin_failed_attempts') || 0);
  return {
    locked: false,
    retryAfterSec: 0,
    remainingAttempts: Math.max(0, MAX_FAILED_PIN_ATTEMPTS - attempts),
  };
}

export function recordPinFailure(): {
  locked: boolean;
  retryAfterSec: number;
  remainingAttempts: number;
} {
  const attempts = Number(getSetting('pin_failed_attempts') || 0) + 1;
  setSetting('pin_failed_attempts', String(attempts));
  if (attempts >= MAX_FAILED_PIN_ATTEMPTS) {
    setSetting('pin_locked_until', String(Date.now() + PIN_LOCK_DURATION_MS));
    return getPinLockState();
  }
  return {
    locked: false,
    retryAfterSec: 0,
    remainingAttempts: Math.max(0, MAX_FAILED_PIN_ATTEMPTS - attempts),
  };
}

export function clearPinFailures(): void {
  setSetting('pin_failed_attempts', '0');
  setSetting('pin_locked_until', '');
}

export function requireAdminPin(req: Request, res: Response, next: NextFunction): void {
  if (isAdminUnlocked(req)) {
    next();
    return;
  }
  res.status(401).json({
    error: 'Dashboard is locked. Enter your Admin PIN to continue.',
    code: 'PIN_REQUIRED',
  });
}

export function maskSecret(value: string): string {
  if (!value) return '';
  if (value.length <= 8) return '********';
  return `${value.slice(0, 4)}********${value.slice(-4)}`;
}

// Neutralize CSV formula injection when exporting contacts
export function sanitizeCsvCell(val: string | number | null | undefined): string {
  const raw = String(val ?? '');
  const trimmed = raw.trimStart();
  const safe = /^[=+\-@\t\r]/.test(trimmed) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function safeCompareStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
