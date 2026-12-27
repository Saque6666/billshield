// BillShield auth v1.2.0 — real account login, server-side.
// Passwords: scrypt (N=16384, r=8, p=1) with a per-user random salt, stored as
// hex. Sessions: 256-bit random tokens; only the SHA-256 hash is stored.
// The session token travels in an HttpOnly cookie (bs_session), 30 days.
// Honest limits: no email verification, no password reset, no OAuth yet —
// those are Ace steps in docs/BACKEND.md. One account = one workspace.
import crypto from 'node:crypto';
import {hashToken} from './store.mjs';

const SESSION_DAYS = 30;
const COOKIE = 'bs_session';

export function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}
export function verifyPassword(password, user) {
  const h = hashPassword(password, user.salt);
  const a = Buffer.from(h, 'hex');
  const b = Buffer.from(user.passwordHash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function validEmail(e) { return typeof e === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e.trim()); }

export async function signup(store, {email, password, name}) {
  email = String(email || '').trim().toLowerCase();
  if (!validEmail(email)) return {ok: false, error: 'Enter a valid email address.'};
  if (!password || password.length < 8) return {ok: false, error: 'Password must be at least 8 characters.'};
  if (await store.findUserByEmail(email)) return {ok: false, error: 'An account with this email already exists.'};
  const salt = crypto.randomBytes(16).toString('hex');
  const user = {id: 'u_' + crypto.randomBytes(8).toString('hex'), email, name: String(name || '').trim() || email.split('@')[0], passwordHash: hashPassword(password, salt), salt, createdAt: new Date().toISOString()};
  await store.createUser(user);
  return {ok: true, user: publicUser(user)};
}
export async function login(store, {email, password}) {
  email = String(email || '').trim().toLowerCase();
  const user = await store.findUserByEmail(email);
  if (!user || !verifyPassword(String(password || ''), user)) return {ok: false, error: 'Email or password is incorrect.'};
  const token = crypto.randomBytes(32).toString('hex');
  await store.createSession({tokenHash: hashToken(token), userId: user.id, expiresAt: new Date(Date.now() + SESSION_DAYS * 864e5).toISOString()});
  return {ok: true, token, user: publicUser(user)};
}
export async function logout(store, token) {
  if (token) await store.deleteSession(hashToken(token));
  return {ok: true};
}
export function publicUser(u) { return u ? {id: u.id, email: u.email, name: u.name, createdAt: u.createdAt} : null; }

export function parseSessionCookie(req) {
  const raw = req.headers.cookie || '';
  const m = raw.match(new RegExp('(?:^|;\\s*)' + COOKIE + '=([^;]+)'));
  return m ? decodeURIComponent(m[1]) : null;
}
export function sessionCookie(token) {
  const secure = process.env.VERCEL ? '; Secure' : '';
  return `${COOKIE}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`;
}
export function clearSessionCookie() {
  return `${COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`;
}
export async function userFromRequest(store, req) {
  const token = parseSessionCookie(req);
  if (!token) return null;
  const session = await store.findSession(hashToken(token));
  if (!session) return null;
  return store.findUserById(session.userId);
}
