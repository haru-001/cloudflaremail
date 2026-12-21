/**
 * 定时清理（由 wrangler.toml 的 [triggers] crons 触发）
 * 1. 删除超过 MAIL_RETENTION_DAYS 天的邮件（含 R2 原始文件）；未配置或为 0 时不删除
 *    删除超过 CODE_RETENTION_DAYS 天的验证码邮件；未配置或为 0 时不删除
 * 2. 回收过期超过宽限期的邮箱（EXPIRED_MAILBOX_GRACE_HOURS，默认 72 小时）：删除其邮件、R2 文件、用户关联和邮箱本身
 *    宽限期内邮箱保留，可以在「我的邮箱」里续期
 * 每次运行有上限，避免单次执行超时；积压会在后续运行中逐步清完
 * @module db/cleanup
 */

import { deleteR2Objects, cleanupMessages } from '../api/helpers.js';

/**
 * 过期邮箱的宽限小时数：过期后保留这么久可续期，之后清空全部数据
 * @param {object} env
 * @returns {number}
 */
export function getExpiredGraceHours(env) {
  const raw = env?.EXPIRED_MAILBOX_GRACE_HOURS;
  const n = Number(raw);
  if (raw === undefined || raw === null || String(raw).trim() === '' || !Number.isFinite(n) || n < 0) return 72;
  return Math.floor(n);
}

const BATCH_SIZE = 200;
const MAX_BATCHES = 10;

function toSqlTime(ms) {
  return new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
}

async function deleteMessageBatch(db, r2, where, binds) {
  const { results } = await db.prepare(
    `SELECT id, r2_object_key FROM messages WHERE ${where} ORDER BY id LIMIT ${BATCH_SIZE}`
  ).bind(...binds).all();
  const rows = results || [];
  if (!rows.length) return 0;
  const ids = rows.map((row) => row.id);
  const placeholders = ids.map(() => '?').join(',');
  await db.prepare(`DELETE FROM messages WHERE id IN (${placeholders})`).bind(...ids).run();
  await deleteR2Objects(r2, rows.map((row) => row.r2_object_key));
  return rows.length;
}

/**
 * 执行一次清理
 * @param {object} db - D1
 * @param {object} env - Worker 环境变量
 * @returns {Promise<{messages:number, mailboxes:number}>}
 */
export async function runScheduledCleanup(db, env) {
  const r2 = env.MAIL_EML || null;
  const stats = { messages: 0, mailboxes: 0 };

  // 1) 按保留天数删除旧邮件
  const retentionDays = Math.floor(Number(env.MAIL_RETENTION_DAYS || 0));
  if (retentionDays > 0) {
    const threshold = toSqlTime(Date.now() - retentionDays * 24 * 3600 * 1000);
    for (let i = 0; i < MAX_BATCHES; i += 1) {
      const n = await deleteMessageBatch(db, r2, 'received_at < ?', [threshold]);
      stats.messages += n;
      if (n < BATCH_SIZE) break;
    }
  }

  // 1.5) 按 CODE_RETENTION_DAYS 删除识别出验证码的旧邮件（验证码过几分钟就失效，留着没用）；未配置或为 0 时不删除
  const codeDays = Math.floor(Number(env.CODE_RETENTION_DAYS || 0));
  if (codeDays > 0) {
    // 包含账号信息的验证码邮件（注册成功、带初始密码等）自动清理时跳过，只能手动确认后删除
    const threshold = toSqlTime(Date.now() - codeDays * 24 * 3600 * 1000);
    const result = await cleanupMessages(db, r2,
      "m.received_at < ? AND m.verification_code IS NOT NULL AND m.verification_code <> ''", [threshold], { keepAccount: true });
    stats.messages += result.deleted;
    stats.codeMessages = result.deleted;
    stats.keptAccountMessages = result.kept;
  }

  // 2) 回收过期超过宽限期的邮箱（expires_at 由创建/续期时写入，ISO 格式）
  const now = new Date(Date.now() - getExpiredGraceHours(env) * 3600 * 1000).toISOString();
  const { results } = await db.prepare(
    "SELECT id, address FROM mailboxes WHERE expires_at IS NOT NULL AND expires_at <> '' AND expires_at < ? LIMIT 50"
  ).bind(now).all();
  for (const mailbox of results || []) {
    for (let i = 0; i < MAX_BATCHES; i += 1) {
      const n = await deleteMessageBatch(db, r2, 'mailbox_id = ?', [mailbox.id]);
      stats.messages += n;
      if (n < BATCH_SIZE) break;
    }
    const left = await db.prepare('SELECT 1 FROM messages WHERE mailbox_id = ? LIMIT 1').bind(mailbox.id).first();
    if (left) continue; // 邮件太多本次没删完，下次再回收邮箱本身
    await db.prepare('DELETE FROM user_mailboxes WHERE mailbox_id = ?').bind(mailbox.id).run();
    await db.prepare('DELETE FROM mailboxes WHERE id = ?').bind(mailbox.id).run();
    stats.mailboxes += 1;
  }

  return stats;
}
