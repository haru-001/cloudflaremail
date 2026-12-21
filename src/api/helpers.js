/**
 * API 辅助函数模块
 * @module api/helpers
 */

import { sha256Hex } from '../utils/common.js';
import { getUserDomains } from '../db/domains.js';

/**
 * 从请求中提取 JWT 载荷
 * @param {Request} request - HTTP 请求对象
 * @param {object} options - 选项对象
 * @returns {object|null} JWT 载荷或 null
 */
export function getJwtPayload(request, options = {}) {
  // 优先使用服务端传入的已解析身份（支持 __root__ 超管）
  if (options && options.authPayload) return options.authPayload;
  try {
    const cookie = request.headers.get('Cookie') || '';
    const token = (cookie.split(';').find(s => s.trim().startsWith('iding-session=')) || '').split('=')[1] || '';
    const parts = token.split('.');
    if (parts.length === 3) {
      const json = atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'));
      return JSON.parse(json);
    }
  } catch (_) { }
  return null;
}

/**
 * 检查是否为严格管理员
 * @param {Request} request - HTTP 请求对象
 * @param {object} options - 选项对象
 * @returns {boolean} 是否为严格管理员
 */
export function isStrictAdmin(request, options = {}) {
  const p = getJwtPayload(request, options);
  if (!p) return false;
  if (p.role !== 'admin') return false;
  // __root__（根管理员）视为严格管理员
  if (String(p.username || '') === '__root__') return true;
  if (options?.adminName) {
    return String(p.username || '').toLowerCase() === String(options.adminName || '').toLowerCase();
  }
  return true;
}

/**
 * 创建标准 JSON 响应
 * @param {any} data - 响应数据
 * @param {number} status - HTTP 状态码
 * @returns {Response} HTTP 响应对象
 */
export function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

/**
 * 创建错误响应
 * @param {string} message - 错误消息
 * @param {number} status - HTTP 状态码
 * @returns {Response} HTTP 响应对象
 */
export function errorResponse(message, status = 400) {
  return new Response(message, { status });
}

/**
 * 规范化邮箱地址，兼容 "Name <user@example.com>" 格式
 */
export function normalizeEmailAddress(address) {
  const s = String(address || '').trim().toLowerCase();
  const m = s.match(/<([^>]+)>/);
  return (m ? m[1] : s).trim();
}

/**
 * 统一提取当前请求身份
 */
export function getAuthContext(request, options = {}) {
  const payload = getJwtPayload(request, options) || {};
  const role = payload.role || '';
  return {
    payload,
    role,
    // 严格管理员 / __root__ / 普通管理员账号 均视为可访问全部邮箱（与本项目原有管理员语义一致）
    isAdmin: isStrictAdmin(request, options) || role === 'admin',
    userId: Number(payload.userId || 0),
    mailboxId: Number(payload.mailboxId || 0),
    mailboxAddress: normalizeEmailAddress(payload.mailboxAddress || '')
  };
}

/**
 * 校验当前身份能否访问指定邮箱（按 id 或地址）
 * @returns {Promise<{exists:boolean, allowed:boolean, mailbox:object|null}>}
 */
export async function getMailboxAccess(db, request, options = {}, { mailboxId = null, address = '' } = {}) {
  const ctx = getAuthContext(request, options);
  let mailbox = null;
  if (mailboxId) {
    mailbox = await db.prepare('SELECT id, address, domain FROM mailboxes WHERE id = ? LIMIT 1').bind(Number(mailboxId)).first();
  } else {
    const normalized = normalizeEmailAddress(address);
    if (normalized) {
      mailbox = await db.prepare('SELECT id, address, domain FROM mailboxes WHERE address = ? LIMIT 1').bind(normalized).first();
    }
  }
  if (!mailbox) return { exists: false, allowed: false, mailbox: null };
  if (ctx.isAdmin) return { exists: true, allowed: true, mailbox };

  if (ctx.role === 'mailbox') {
    const sameId = ctx.mailboxId && Number(mailbox.id) === ctx.mailboxId;
    const sameAddress = ctx.mailboxAddress && normalizeEmailAddress(mailbox.address) === ctx.mailboxAddress;
    return { exists: true, allowed: !!(sameId || sameAddress), mailbox };
  }

  if (ctx.userId) {
    const own = await db.prepare('SELECT 1 FROM user_mailboxes WHERE user_id = ? AND mailbox_id = ? LIMIT 1')
      .bind(ctx.userId, Number(mailbox.id)).first();
    if (own) return { exists: true, allowed: true, mailbox };
    // 被授权了整个域名：该域名下的所有邮箱都可访问
    const domain = String(mailbox.domain || mailbox.address.split('@')[1] || '').toLowerCase();
    const viaDomain = domain ? await db.prepare('SELECT 1 FROM user_domains WHERE user_id = ? AND domain = ? LIMIT 1')
      .bind(ctx.userId, domain).first().catch(() => null) : null;
    return { exists: true, allowed: !!viaDomain, mailbox };
  }
  return { exists: true, allowed: false, mailbox };
}

/**
 * 校验当前身份能否访问指定收件
 */
export async function getMessageAccess(db, request, options = {}, messageId) {
  const id = Number(messageId || 0);
  if (!id) return { exists: false, allowed: false, message: null };
  const message = await db.prepare('SELECT id, mailbox_id FROM messages WHERE id = ? LIMIT 1').bind(id).first();
  if (!message) return { exists: false, allowed: false, message: null };
  const access = await getMailboxAccess(db, request, options, { mailboxId: message.mailbox_id });
  return { exists: true, allowed: access.allowed, message };
}

/**
 * 校验当前身份能否访问指定发件记录（by: 'id' | 'resend_id'）
 */
export async function getSentEmailAccess(db, request, options = {}, identifier, by = 'id') {
  const column = by === 'resend_id' ? 'resend_id' : 'id';
  const value = by === 'resend_id' ? String(identifier || '') : Number(identifier || 0);
  if (!value) return { exists: false, allowed: false, sent: null };
  const sent = await db.prepare(`SELECT id, from_addr FROM sent_emails WHERE ${column} = ? LIMIT 1`).bind(value).first();
  if (!sent) return { exists: false, allowed: false, sent: null };
  if (getAuthContext(request, options).isAdmin) return { exists: true, allowed: true, sent };
  const access = await getMailboxAccess(db, request, options, { address: sent.from_addr });
  return { exists: true, allowed: access.allowed, sent };
}

export { sha256Hex };

/**
 * 批量删除 R2 对象（R2 单次最多 1000 个 key）。失败只记日志，不影响数据库删除结果。
 * @param {object|null} r2 - R2 bucket 绑定
 * @param {string[]} keys - 对象 key 列表
 */
export async function deleteR2Objects(r2, keys = []) {
  const list = [...new Set((keys || []).filter(Boolean))];
  if (!r2 || !list.length) return 0;
  let removed = 0;
  for (let i = 0; i < list.length; i += 1000) {
    const chunk = list.slice(i, i + 1000);
    try {
      await r2.delete(chunk);
      removed += chunk.length;
    } catch (e) {
      console.error('R2 删除失败:', e?.message || e);
    }
  }
  return removed;
}

/**
 * 删除符合条件的收件，并同步清理 R2 里的原始 EML（原实现只删 D1 记录，R2 文件永久残留）
 * @param {object} db - D1
 * @param {object|null} r2 - R2 bucket
 * @param {string} where - WHERE 子句（不含 WHERE 关键字）
 * @param {Array} binds - 绑定参数
 * @returns {Promise<number>} 删除的邮件数
 */
export async function deleteMessagesWhere(db, r2, where, binds = []) {
  let keys = [];
  if (r2) {
    try {
      const { results } = await db.prepare(`SELECT r2_object_key FROM messages WHERE ${where}`).bind(...binds).all();
      keys = (results || []).map((row) => row.r2_object_key).filter(Boolean);
    } catch (_) { }
  }
  const result = await db.prepare(`DELETE FROM messages WHERE ${where}`).bind(...binds).run();
  await deleteR2Objects(r2, keys);
  return result?.meta?.changes || 0;
}

/**
 * 根管理员令牌（__root__，无 userId）调用时，找到（必要时创建）管理员账号的 userId，
 * 让通过 API 创建的邮箱也挂在管理员名下，能在界面里看到。
 */
export async function resolveAdminUserId(db, options = {}) {
  const uname = String(options?.adminName || 'admin').toLowerCase();
  const row = await db.prepare('SELECT id FROM users WHERE username = ? LIMIT 1').bind(uname).first();
  if (row?.id) return Number(row.id);
  await db.prepare("INSERT INTO users (username, role, can_send, mailbox_limit) VALUES (?, 'admin', 1, 9999)").bind(uname).run();
  const again = await db.prepare('SELECT id FROM users WHERE username = ? LIMIT 1').bind(uname).first();
  return Number(again?.id || 0);
}

/**
 * 当前请求能看到哪些邮箱的邮件
 * - 邮箱登录：只有自己这个邮箱
 * - 管理员：默认只看自己名下的邮箱；带 scope=all（「总览」）时看全站
 * - 普通用户：名下邮箱 + 被授权域名下的全部邮箱
 * @returns {Promise<{type:'all'}|{type:'mailbox', mailboxId:number}|{type:'user', uid:number, domains:string[]}|{type:'none'}>}
 */
export async function resolveScope(db, request, options = {}, url = null) {
  const ctx = getAuthContext(request, options);
  if (options.mailboxOnly || ctx.role === 'mailbox') {
    return ctx.mailboxId ? { type: 'mailbox', mailboxId: ctx.mailboxId } : { type: 'none' };
  }
  const scopeParam = String(url?.searchParams?.get('scope') || '').toLowerCase();
  if (ctx.isAdmin && (scopeParam === 'all' || scopeParam === 'overview')) return { type: 'all' };
  let uid = ctx.userId;
  if (!uid && isStrictAdmin(request, options)) uid = await resolveAdminUserId(db, options);
  if (!uid) return { type: 'none' };
  const domains = await getUserDomains(db, uid);
  return { type: 'user', uid, domains };
}

/**
 * 把 scope 转成 SQL 条件（作用在邮件的 mailbox_id 列上）
 * @param {object} scope - resolveScope 的返回值
 * @param {string} column - 例如 'm.mailbox_id' 或 'mb.id'
 * @returns {{sql:string, binds:Array}}
 */
export function scopeFilter(scope, column = 'm.mailbox_id') {
  if (!scope || scope.type === 'none') return { sql: '0', binds: [] };
  if (scope.type === 'all') return { sql: '1', binds: [] };
  if (scope.type === 'mailbox') return { sql: `${column} = ?`, binds: [scope.mailboxId] };
  const parts = [`${column} IN (SELECT mailbox_id FROM user_mailboxes WHERE user_id = ?)`];
  const binds = [scope.uid];
  if (scope.domains?.length) {
    parts.push(`${column} IN (SELECT id FROM mailboxes WHERE domain IN (${scope.domains.map(() => '?').join(',')}))`);
    binds.push(...scope.domains);
  }
  return { sql: `(${parts.join(' OR ')})`, binds };
}

/**
 * 分批删除符合条件的邮件（含 R2 文件），避免一次删太多超出 Worker / D1 限制
 * @returns {Promise<{deleted:number, hasMore:boolean}>}
 */
export async function deleteMessagesInBatches(db, r2, where, binds = [], { batchSize = 200, maxBatches = 15 } = {}) {
  let deleted = 0;
  for (let i = 0; i < maxBatches; i += 1) {
    const { results } = await db.prepare(
      `SELECT m.id, m.r2_object_key FROM messages m WHERE ${where} ORDER BY m.id LIMIT ${batchSize}`
    ).bind(...binds).all();
    const rows = results || [];
    if (!rows.length) return { deleted, hasMore: false };
    const ids = rows.map((row) => row.id);
    await db.prepare(`DELETE FROM messages WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).run();
    await deleteR2Objects(r2, rows.map((row) => row.r2_object_key));
    deleted += rows.length;
    if (rows.length < batchSize) return { deleted, hasMore: false };
  }
  return { deleted, hasMore: true };
}
