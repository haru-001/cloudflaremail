/**
 * 邮箱标签和备注
 *
 * 存储：mailboxes.tags = ",GPT,TWTR,"（前后带逗号，方便 LIKE '%,GPT,%' 精确筛选），mailboxes.note = 文本
 * 权限：管理员可改任意邮箱；普通用户只能改名下邮箱和被授权域名下的邮箱；邮箱用户不能改
 *
 * POST /api/mailboxes/labels
 *   { addresses: string[], addTags?: string[], removeTags?: string[], setTags?: string[],
 *     note?: string, noteMode?: 'keep' | 'set' | 'append' }
 * GET  /api/mailboxes/tags   → { tags: [{ tag, count }] }（当前范围内用到的标签，按使用数排序）
 * @module api/labels
 */

import { errorResponse, isStrictAdmin, resolveScope } from './helpers.js';

export const MAX_TAG_LENGTH = 12;
export const MAX_TAGS_PER_MAILBOX = 8;
export const MAX_NOTE_LENGTH = 200;

/** 规范化一个标签：去空白、英文转大写、只留字母数字中文和 - _ . */
export function normalizeTag(value) {
  const tag = String(value || '')
    .trim()
    .replace(/^#+/, '')
    .toUpperCase()
    .replace(/[^0-9A-Z\u4e00-\u9fff._-]/g, '')
    .slice(0, MAX_TAG_LENGTH);
  return tag;
}

export function normalizeTags(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    // 允许一次传 "GPT, TWTR X"
    for (const piece of String(item || '').split(/[\s,，;；、]+/)) {
      const tag = normalizeTag(piece);
      if (tag && !out.includes(tag)) out.push(tag);
    }
  }
  return out;
}

/** ",GPT,TWTR," → ['GPT','TWTR'] */
export function parseStoredTags(value) {
  return String(value || '').split(',').map((s) => s.trim()).filter(Boolean);
}

export function serializeTags(tags) {
  return tags.length ? `,${tags.join(',')},` : null;
}

/** 当前请求能改哪些邮箱：返回 SQL 条件（作用在 mailboxes m 上） */
async function editableFilter(db, request, options) {
  if (isStrictAdmin(request, options)) return { sql: '1', binds: [] };
  const scope = await resolveScope(db, request, options, null);
  if (scope.type !== 'user') return null;
  const parts = ['m.id IN (SELECT mailbox_id FROM user_mailboxes WHERE user_id = ?)'];
  const binds = [scope.uid];
  if (scope.domains?.length) {
    parts.push(`m.domain IN (${scope.domains.map(() => '?').join(',')})`);
    binds.push(...scope.domains);
  }
  return { sql: `(${parts.join(' OR ')})`, binds };
}

export async function handleLabelsApi(request, db, url, path, options) {
  if (path === '/api/mailboxes/labels' && request.method === 'POST') {
    if (options.mockOnly) return errorResponse('演示模式不可操作', 403);
    let body = {};
    try { body = await request.json(); } catch (_) { body = {}; }
    const addresses = [...new Set((Array.isArray(body?.addresses) ? body.addresses : [])
      .map((a) => String(a || '').trim().toLowerCase()).filter(Boolean))];
    if (!addresses.length) return errorResponse('缺少邮箱地址', 400);
    if (addresses.length > 1000) return errorResponse('单次最多 1000 个邮箱', 400);

    const setTags = Array.isArray(body?.setTags) ? normalizeTags(body.setTags) : null;
    const addTags = normalizeTags(body?.addTags);
    const removeTags = normalizeTags(body?.removeTags);
    const noteMode = ['set', 'append'].includes(body?.noteMode) ? body.noteMode : 'keep';
    const noteText = String(body?.note ?? '').trim().slice(0, MAX_NOTE_LENGTH);
    if (!setTags && !addTags.length && !removeTags.length && noteMode === 'keep') {
      return errorResponse('没有要修改的内容', 400);
    }

    const filter = await editableFilter(db, request, options);
    if (!filter) return errorResponse('无权修改邮箱', 403);

    const rows = [];
    for (let i = 0; i < addresses.length; i += 90) {
      const chunk = addresses.slice(i, i + 90);
      const { results } = await db.prepare(`
        SELECT m.id, m.address, m.tags, m.note FROM mailboxes m
        WHERE m.address IN (${chunk.map(() => '?').join(',')}) AND ${filter.sql}
      `).bind(...chunk, ...filter.binds).all();
      rows.push(...(results || []));
    }

    const statements = [];
    let truncated = 0;
    for (const row of rows) {
      let tags = setTags ? [...setTags] : parseStoredTags(row.tags);
      for (const tag of addTags) if (!tags.includes(tag)) tags.push(tag);
      tags = tags.filter((tag) => !removeTags.includes(tag));
      if (tags.length > MAX_TAGS_PER_MAILBOX) {
        tags = tags.slice(0, MAX_TAGS_PER_MAILBOX);
        truncated += 1;
      }
      let note = row.note ?? null;
      if (noteMode === 'set') note = noteText || null;
      else if (noteMode === 'append' && noteText) {
        note = (note ? `${note}\n${noteText}` : noteText).slice(0, MAX_NOTE_LENGTH);
      }
      statements.push(db.prepare('UPDATE mailboxes SET tags = ?, note = ? WHERE id = ?').bind(serializeTags(tags), note, row.id));
    }
    if (statements.length) {
      if (typeof db.batch === 'function') {
        for (let i = 0; i < statements.length; i += 100) await db.batch(statements.slice(i, i + 100));
      } else {
        for (const stmt of statements) await stmt.run();
      }
    }
    const found = new Set(rows.map((row) => row.address));
    return Response.json({
      success: true,
      updated: rows.length,
      skipped: addresses.filter((address) => !found.has(address)),
      truncated,
    });
  }

  if (path === '/api/mailboxes/tags' && request.method === 'GET') {
    if (options.mockOnly) return Response.json({ tags: [] });
    const scope = await resolveScope(db, request, options, url);
    if (scope.type === 'none' || scope.type === 'mailbox') return Response.json({ tags: [] });
    let where = "m.tags IS NOT NULL AND m.tags <> ''";
    const binds = [];
    if (scope.type === 'user') {
      const parts = ['m.id IN (SELECT mailbox_id FROM user_mailboxes WHERE user_id = ?)'];
      binds.push(scope.uid);
      if (scope.domains.length) {
        parts.push(`m.domain IN (${scope.domains.map(() => '?').join(',')})`);
        binds.push(...scope.domains);
      }
      where += ` AND (${parts.join(' OR ')})`;
    }
    const { results } = await db.prepare(`SELECT m.tags FROM mailboxes m WHERE ${where} LIMIT 20000`).bind(...binds).all();
    const counts = new Map();
    for (const row of results || []) {
      for (const tag of parseStoredTags(row.tags)) counts.set(tag, (counts.get(tag) || 0) + 1);
    }
    const tags = [...counts.entries()]
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
    return Response.json({ tags });
  }

  return null;
}
