/**
 * 邮箱只读分享
 *
 * 生成一个带签名和有效期的链接，对方不用登录就能查看这个邮箱最近的邮件（只读）。
 * 令牌用 JWT_TOKEN 做 HMAC 签名，不需要新增数据表：
 *   - 到期自动失效（最长 7 天）
 *   - 邮箱被删除或重建后失效（令牌里带了邮箱 id 和创建时间）
 *   - 更换 JWT_TOKEN 会让所有分享链接（以及所有登录会话）失效
 * @module api/share
 */

import { errorResponse, getMailboxAccess } from './helpers.js';
import { readMessageBody } from './emails.js';

const MAX_SHARE_SECONDS = 7 * 24 * 3600;
const MIN_SHARE_SECONDS = 600;
const DEFAULT_SHARE_SECONDS = 24 * 3600;
const SHARE_LIST_LIMIT = 30;

function b64urlEncode(bytes) {
  let binary = '';
  const arr = bytes instanceof Uint8Array ? bytes : new TextEncoder().encode(String(bytes));
  for (let i = 0; i < arr.length; i++) binary += String.fromCharCode(arr[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(str) {
  const pad = '='.repeat((4 - (str.length % 4)) % 4);
  const binary = atob(str.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

async function hmacKey(secret, usage) {
  return crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [usage]);
}

async function signShareToken(secret, payload) {
  const body = b64urlEncode(JSON.stringify({ typ: 'share', ...payload }));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret, 'sign'), new TextEncoder().encode('share.' + body));
  return body + '.' + b64urlEncode(new Uint8Array(sig));
}

async function verifyShareToken(secret, token) {
  if (!secret || !token) return null;
  const parts = String(token).split('.');
  if (parts.length !== 2) return null;
  try {
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret, 'verify'), b64urlDecode(parts[1]), new TextEncoder().encode('share.' + parts[0]));
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[0])));
    if (payload.typ !== 'share' || !payload.mid || !payload.exp) return null;
    if (payload.exp <= Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch (_) {
    return null;
  }
}

/**
 * POST /api/mailboxes/share  { address, expiresIn }
 * 需要登录，且只能分享自己有权限的邮箱
 */
export async function handleShareCreate(request, db, options = {}) {
  if (options.mockOnly) return errorResponse('演示模式不可分享', 403);
  const secret = String(options.shareSecret || '');
  if (!secret) return errorResponse('未配置 JWT_TOKEN，无法生成分享链接', 500);

  let body = {};
  try { body = await request.json(); } catch (_) { }
  const address = String(body.address || '').trim().toLowerCase();
  if (!address) return errorResponse('缺少邮箱地址', 400);

  const access = await getMailboxAccess(db, request, options, { address });
  if (!access.exists) return errorResponse('邮箱不存在', 404);
  if (!access.allowed) return errorResponse('无权分享该邮箱', 403);

  let seconds = Number(body.expiresIn ?? DEFAULT_SHARE_SECONDS);
  if (!Number.isFinite(seconds) || seconds <= 0) seconds = DEFAULT_SHARE_SECONDS;
  seconds = Math.min(MAX_SHARE_SECONDS, Math.max(MIN_SHARE_SECONDS, Math.floor(seconds)));

  const row = await db.prepare('SELECT id, address, created_at FROM mailboxes WHERE id = ?').bind(access.mailbox.id).first();
  const exp = Math.floor(Date.now() / 1000) + seconds;
  const token = await signShareToken(secret, { mid: Number(row.id), mb: row.address, c: String(row.created_at || ''), exp });
  const origin = new URL(request.url).origin;
  return Response.json({
    success: true,
    token,
    url: `${origin}/share/${token}`,
    mailbox: row.address,
    expires_at: new Date(exp * 1000).toISOString(),
  });
}

/** 校验令牌并确认邮箱仍然是签发时的那个邮箱 */
async function resolveShare(db, secret, token) {
  const payload = await verifyShareToken(secret, token);
  if (!payload) return null;
  const row = await db.prepare('SELECT id, address, created_at FROM mailboxes WHERE id = ?').bind(Number(payload.mid)).first();
  if (!row || row.address !== payload.mb || String(row.created_at || '') !== String(payload.c || '')) return null;
  return { mailbox: row, expiresAt: new Date(payload.exp * 1000).toISOString() };
}

/**
 * 公开接口（不需要登录）：
 *   GET /api/share/:token             最近的邮件列表
 *   GET /api/share/:token/email/:id   单封邮件正文
 */
export async function handleSharePublic(request, db, env) {
  if (request.method !== 'GET') return errorResponse('Method Not Allowed', 405);
  const secret = String(env.JWT_TOKEN || env.JWT_SECRET || '').trim();
  const parts = new URL(request.url).pathname.split('/').filter(Boolean); // ['api','share',token,...]
  const token = parts[2] || '';
  const share = await resolveShare(db, secret, token);
  if (!share) return errorResponse('分享链接无效或已过期', 404);

  const noStore = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };

  if (parts.length === 3) {
    const { results } = await db.prepare(`
      SELECT id, sender, subject, verification_code, preview, received_at
      FROM messages WHERE mailbox_id = ? ORDER BY received_at DESC, id DESC LIMIT ?
    `).bind(share.mailbox.id, SHARE_LIST_LIMIT).all();
    return Response.json({ mailbox: share.mailbox.address, expires_at: share.expiresAt, emails: results || [] }, { headers: noStore });
  }

  if (parts.length === 5 && parts[3] === 'email' && /^\d+$/.test(parts[4])) {
    const row = await db.prepare(`
      SELECT id, sender, to_addrs, subject, verification_code, preview, r2_object_key, received_at
      FROM messages WHERE id = ? AND mailbox_id = ?
    `).bind(Number(parts[4]), share.mailbox.id).first();
    if (!row) return errorResponse('未找到邮件', 404);
    const { content, html_content } = await readMessageBody(db, env.MAIL_EML, row);
    const { r2_object_key, ...rest } = row;
    return Response.json({ ...rest, content, html_content }, { headers: noStore });
  }

  return errorResponse('未找到 API 路径', 404);
}
