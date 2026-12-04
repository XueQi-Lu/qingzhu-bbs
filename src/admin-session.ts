/**
 * 服务端管理员会话（B5.3）。
 *
 * Cookie 只带 session_id、过期时刻和 HMAC；是否有效、是否被撤销、公开站长模式
 * 都已落到 admin_sessions。这样退出登录不是“让浏览器删 cookie”，而是服务端撤销。
 */
import type { D1Database } from '@cloudflare/workers-types';
import type { Env } from './env';
import { adminEnabled, secureCookies } from './config';
import { OWNER_NAME } from './owner-identity';
import {
  ADMIN_COOKIE,
  OWNER_COOKIE,
  adminCookie,
  adminCookieClear,
  constantTimeEqual,
  hmacHex,
  ownerCookie,
  ownerCookieClear,
  readCookie,
} from './security';

export const SESSION_TTL_SECONDS = 8 * 3600;

export interface AdminSession {
  id: string;
  expiresAt: number;
  ownerMode: boolean;
  ipHash: string;
}

interface ParsedCookie {
  sessionId: string;
  exp: number;
  mac: string;
}

function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function parseCookie(raw: string | null): ParsedCookie | null {
  if (!raw) return null;
  const parts = raw.split('.');
  if (parts.length !== 3) return null;
  const [sessionId, exp, mac] = parts;
  if (!/^[0-9a-f]{32}$/.test(sessionId ?? '')) return null;
  if (!/^\d{1,20}$/.test(exp ?? '')) return null;
  if (!/^[0-9a-f]{64}$/.test(mac ?? '')) return null;
  return { sessionId: sessionId as string, exp: Number(exp), mac: mac as string };
}

async function sign(secret: string, kind: 'admin' | 'owner', sessionId: string, exp: number): Promise<string> {
  return hmacHex(secret, `${kind}|${sessionId}|${exp}`);
}

export async function newAdminSession(
  db: D1Database,
  ipHash: string,
  now = new Date(),
): Promise<AdminSession & { expiresAtIso: string }> {
  const id = randomHex(16);
  const exp = Math.floor(now.getTime() / 1000) + SESSION_TTL_SECONDS;
  const expiresAtIso = new Date(exp * 1000).toISOString();
  await db
    .prepare(
      `INSERT INTO admin_sessions (session_id, created_at, expires_at, revoked_at, owner_mode, ip_hash)
       VALUES (?1, ?2, ?3, NULL, 0, ?4)`,
    )
    .bind(id, now.toISOString(), expiresAtIso, ipHash)
    .run();
  return { id, expiresAt: exp, expiresAtIso, ownerMode: false, ipHash };
}

export async function adminCookieValue(secret: string, session: AdminSession, secure: boolean): Promise<string> {
  const mac = await sign(secret, 'admin', session.id, session.expiresAt);
  const maxAge = Math.max(0, session.expiresAt - Math.floor(Date.now() / 1000));
  return adminCookie(`${session.id}.${session.expiresAt}.${mac}`, secure, maxAge);
}

export async function ownerCookieValue(secret: string, session: AdminSession, secure: boolean): Promise<string> {
  const mac = await sign(secret, 'owner', session.id, session.expiresAt);
  const maxAge = Math.max(0, session.expiresAt - Math.floor(Date.now() / 1000));
  return ownerCookie(`${session.id}.${session.expiresAt}.${mac}`, secure, maxAge);
}

function secure(env: Env, request: Request): boolean {
  return secureCookies(env, request);
}

export function adminCookieFor(env: Env, request: Request, session: AdminSession): Promise<string> {
  return adminCookieValue(env.ADMIN_KEY as string, session, secure(env, request));
}

export function ownerCookieFor(env: Env, request: Request, session: AdminSession): Promise<string> {
  return ownerCookieValue(env.ADMIN_KEY as string, session, secure(env, request));
}

export function adminCookieClearFor(env: Env, request: Request): string {
  return adminCookieClear(secure(env, request));
}

export function ownerCookieClearFor(env: Env, request: Request): string {
  return ownerCookieClear(secure(env, request));
}

async function activeRow(env: Env, sessionId: string, ownerOnly: boolean): Promise<Record<string, unknown> | null> {
  const row = await env.BBS_DB.prepare(
    `SELECT session_id, expires_at, revoked_at, owner_mode, ip_hash
       FROM admin_sessions WHERE session_id = ?1`,
  )
    .bind(sessionId)
    .first<Record<string, unknown>>();
  if (!row) return null;
  if (row.revoked_at) return null;
  const expiresAt = Date.parse(String(row.expires_at ?? ''));
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null;
  if (ownerOnly && Number(row.owner_mode) !== 1) return null;
  return row;
}

/** 后台权限：只认 bbs_admin + 服务端未撤销会话。 */
export async function getAdminSession(env: Env, request: Request): Promise<AdminSession | null> {
  if (!adminEnabled(env).open) return null;
  const parsed = parseCookie(readCookie(request.headers.get('Cookie'), ADMIN_COOKIE));
  if (!parsed || parsed.exp * 1000 <= Date.now()) return null;
  if (!constantTimeEqual(parsed.mac, await sign(env.ADMIN_KEY as string, 'admin', parsed.sessionId, parsed.exp))) return null;
  const row = await activeRow(env, parsed.sessionId, false);
  if (!row) return null;
  return {
    id: parsed.sessionId,
    expiresAt: Math.floor(Date.parse(String(row.expires_at)) / 1000),
    ownerMode: Number(row.owner_mode) === 1,
    ipHash: String(row.ip_hash ?? ''),
  };
}

/** 公开站长身份：必须同时满足 bbs_owner 签名、未过期会话、owner_mode=1。 */
export async function getOwnerSession(env: Env, request: Request): Promise<AdminSession | null> {
  if (!adminEnabled(env).open) return null;
  const parsed = parseCookie(readCookie(request.headers.get('Cookie'), OWNER_COOKIE));
  if (!parsed || parsed.exp * 1000 <= Date.now()) return null;
  if (!constantTimeEqual(parsed.mac, await sign(env.ADMIN_KEY as string, 'owner', parsed.sessionId, parsed.exp))) return null;
  const row = await activeRow(env, parsed.sessionId, true);
  if (!row) return null;
  return {
    id: parsed.sessionId,
    expiresAt: Math.floor(Date.parse(String(row.expires_at)) / 1000),
    ownerMode: true,
    ipHash: String(row.ip_hash ?? ''),
  };
}

export async function revokeAdminSession(db: D1Database, sessionId: string, nowIso: string): Promise<void> {
  await db
    .prepare(`UPDATE admin_sessions SET revoked_at = ?1 WHERE session_id = ?2 AND revoked_at IS NULL`)
    .bind(nowIso, sessionId)
    .run();
}

export async function setOwnerMode(db: D1Database, sessionId: string, on: boolean): Promise<void> {
  await db.prepare(`UPDATE admin_sessions SET owner_mode = ?1 WHERE session_id = ?2 AND revoked_at IS NULL`).bind(on ? 1 : 0, sessionId).run();
}

export const ADMIN_ACTOR_NAME = OWNER_NAME;
