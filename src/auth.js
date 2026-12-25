import crypto from 'node:crypto';
import readline from 'node:readline';

const COOKIE_NAME = 'mdsi_admin_session';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

const IS_PROD = process.env.NODE_ENV === 'production';
const ADMIN_USERNAME = (process.env.ADMIN_USERNAME || 'admin').trim();
const ADMIN_PASSWORD_HASH = (process.env.ADMIN_PASSWORD_HASH || '').trim();
const ADMIN_PASSWORD_PLAIN = (process.env.ADMIN_PASSWORD || (IS_PROD ? '' : 'mdsi-admin-2026')).trim();

const SESSION_SECRET =
  (process.env.SESSION_SECRET || '').trim() ||
  crypto.randomBytes(32).toString('hex');

if (!process.env.SESSION_SECRET && IS_PROD) {
  console.warn('[auth] WARNING: SESSION_SECRET not set in production. Sessions will reset on restart.');
}
if (!ADMIN_PASSWORD_HASH && !ADMIN_PASSWORD_PLAIN) {
  console.warn('[auth] WARNING: Neither ADMIN_PASSWORD_HASH nor ADMIN_PASSWORD is set. Admin login is disabled until configured in .env.');
}

// Lightweight IP rate limiter for login attempts (10 attempts / 15 min)
const loginAttempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;

export function checkLoginRateLimit(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return { allowed: true };
  }
  if (entry.count >= MAX_ATTEMPTS) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  entry.count += 1;
  return { allowed: true };
}

export function resetLoginRateLimit(ip) {
  loginAttempts.delete(ip);
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function verifyScryptHash(password, storedHash) {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexKey] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hexKey, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function safeEqualStrings(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyAdminCredentials(username, password) {
  if (!username || !password) return false;
  if (!safeEqualStrings(username.trim(), ADMIN_USERNAME)) return false;

  if (ADMIN_PASSWORD_HASH) {
    return verifyScryptHash(password, ADMIN_PASSWORD_HASH);
  }
  if (ADMIN_PASSWORD_PLAIN) {
    return safeEqualStrings(password, ADMIN_PASSWORD_PLAIN);
  }
  return false;
}

function signPayload(payloadB64) {
  return crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');
}

export function createSessionToken(username) {
  const payload = {
    u: username,
    iat: Date.now(),
    exp: Date.now() + SESSION_TTL_MS
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = signPayload(payloadB64);
  return `${payloadB64}.${sig}`;
}

export function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const expectedSig = signPayload(payloadB64);
  if (!safeEqualStrings(sig, expectedSig)) return null;

  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!payload || typeof payload.exp !== 'number' || Date.now() > payload.exp) {
      return null;
    }
    return { username: payload.u };
  } catch {
    return null;
  }
}

export function setSessionCookie(res, token, req) {
  const isSecure = IS_PROD && (req.secure || req.headers['x-forwarded-proto'] === 'https');
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecure,
    maxAge: SESSION_TTL_MS,
    path: '/'
  });
}

export function clearSessionCookie(res) {
  res.clearCookie(COOKIE_NAME, { path: '/' });
}

export function getAdminFromRequest(req) {
  const token = req.cookies?.[COOKIE_NAME];
  return verifySessionToken(token);
}

export function requireAdmin(req, res, next) {
  const session = getAdminFromRequest(req);
  if (!session) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  req.admin = session;
  next();
}

export async function cliHashPassword() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.question('Enter new MDSI admin password: ', (pw) => {
    rl.close();
    if (!pw || pw.length < 10) {
      console.error('Please use a password of at least 10 characters.');
      process.exit(1);
    }
    console.log('\nAdd this line to your .env file:\n');
    console.log(`ADMIN_PASSWORD_HASH=${hashPassword(pw)}\n`);
  });
}
