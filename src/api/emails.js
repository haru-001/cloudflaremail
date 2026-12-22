/**
 * 邮件 API 模块
 * @module api/emails
 */

import { getJwtPayload, errorResponse, isStrictAdmin, getAuthContext, deleteMessagesWhere, getMailboxAccess, resolveScope, scopeFilter, cleanupMessages, mailSearchCondition } from './helpers.js';
import { buildMockEmails, buildMockEmailDetail } from './mock.js';
import { extractEmail } from '../utils/common.js';
import { getMailboxIdByAddress, getOrCreateMailboxId, recordSentEmail } from '../db/index.js';
import { parseEmailBody, extractVerificationCode, htmlToText } from '../email/parser.js';

/**
 * 转成与 received_at（D1 CURRENT_TIMESTAMP）一致的 "YYYY-MM-DD HH:MM:SS" UTC 格式。
 * 原代码用 toISOString()（中间是 T）做字符串比较，空格 < T，会把阈值当天的邮件误判为过期。
 */
function toSqlTime(value) {
  return new Date(value).toISOString().replace('T', ' ').slice(0, 19);
}

/** since 参数：毫秒时间戳 / 秒时间戳 / ISO 字符串 */
function parseSince(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  let ms = /^\d+$/.test(raw) ? Number(raw) : Date.parse(raw);
  if (/^\d{10}$/.test(raw)) ms *= 1000;
  return Number.isFinite(ms) && ms > 0 ? toSqlTime(ms) : '';
}

/**
 * 读取原始邮件头：只取 R2 中 .eml 的前 64KB，按 RFC 5322 展开折行
 * @returns {Promise<{headers: Array<{name:string,value:string}>, raw: string}>}
 */
async function readRawHeaders(r2, key) {
  if (!r2 || !key) return { headers: [], raw: '' };
  const obj = await r2.get(key, { range: { offset: 0, length: 65536 } });
  if (!obj) return { headers: [], raw: '' };
  const text = new TextDecoder('utf-8', { fatal: false }).decode(await obj.arrayBuffer());
  const end = text.search(/\r?\n\r?\n/);
  const raw = end >= 0 ? text.slice(0, end) : text;
  const headers = [];
  for (const line of raw.split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && headers.length) {
      headers[headers.length - 1].value += ' ' + line.trim();
    } else {
      const idx = line.indexOf(':');
      if (idx > 0) headers.push({ name: line.slice(0, idx).trim(), value: line.slice(idx + 1).trim() });
    }
  }
  return { headers, raw };
}

/**
 * 解析退订方式（RFC 2369 List-Unsubscribe + RFC 8058 一键退订）
 * @returns {{oneClick: boolean, url: string, mailto: string}|null}
 */
function parseUnsubscribe(headers = []) {
  const find = (name) => headers.find((h) => h.name.toLowerCase() === name)?.value || '';
  const list = find('list-unsubscribe');
  if (!list) return null;
  const entries = [...list.matchAll(/<([^>]+)>/g)].map((m) => m[1].trim());
  const url = entries.find((e) => /^https:\/\//i.test(e)) || entries.find((e) => /^http:\/\//i.test(e)) || '';
  const mailto = entries.find((e) => /^mailto:/i.test(e)) || '';
  if (!url && !mailto) return null;
  const oneClick = /One-Click/i.test(find('list-unsubscribe-post')) && /^https:\/\//i.test(url);
  return { oneClick, url, mailto };
}

export async function readMessageBody(db, r2, row) {
  let content = '';
  let html_content = '';
  let subject = '';
  try {
    if (row.r2_object_key && r2) {
      const obj = await r2.get(row.r2_object_key);
      if (obj) {
        const parsed = await parseEmailBody(await obj.arrayBuffer());
        content = parsed.text || '';
        html_content = parsed.html || '';
        subject = parsed.subject || '';
      }
    }
  } catch (_) { }
  if (!content && !html_content) {
    try {
      const fr = await db.prepare('SELECT content, html_content FROM messages WHERE id = ?').bind(row.id).first();
      content = fr?.content || '';
      html_content = fr?.html_content || '';
    } catch (_) { }
  }
  return { content, html_content, subject };
}

/**
 * 读完整正文后按当前规则重新识别验证码；与库里的值不同就顺手更新（修正旧规则或旧版本的误判/漏判），
 * 并把旧版本存下的未解码主题（=?UTF-8?B?...?=）换成解码后的主题。
 * @returns {Promise<{subject:string, verification_code:string|null}>}
 */
async function refreshStoredCode(db, row, body) {
  let subject = row.subject || '';
  if (body.subject && /=\?[^?]+\?[bq]\?/i.test(subject)) subject = body.subject;
  let code = row.verification_code || null;
  if (body.content || body.html_content) {
    try {
      code = extractVerificationCode({ subject, text: body.content, html: body.html_content }) || null;
    } catch (_) { }
  }
  if (code !== (row.verification_code || null) || subject !== row.subject) {
    try {
      await db.prepare('UPDATE messages SET verification_code = ?, subject = ? WHERE id = ?').bind(code, subject, row.id).run();
    } catch (_) { }
  }
  return { subject, verification_code: code };
}

function buildPreview(content = '', htmlContent = '') {
  const plain = String(content || '').trim() || htmlToText(htmlContent || '');
  return plain.replace(/\s+/g, ' ').trim().slice(0, 120);
}

function buildSampleInboxEntries(mailbox) {
  const now = Date.now();
  const textContent = [
    "这是一个纯文本收件示例。",
    "",
    `Mailbox: ${mailbox}`,
    "Verification Code: 481205",
    "",
    "这封邮件用于检查纯文本正文、列表摘要和验证码提取的展示效果。",
  ].join("\n");

  const htmlContent = `
    <div style="font-family:Arial,sans-serif;padding:24px;background:#f5f8ff;color:#10213a;">
      <h2 style="margin:0 0 12px;font-size:24px;">HTML Inbox Sample</h2>
      <p style="margin:0 0 12px;">当前邮箱 <strong>${mailbox}</strong> 已收到一封 HTML 示例邮件。</p>
      <p style="margin:0 0 12px;">本邮件用于验证 iframe 预览、正文铺满和摘要截断效果。</p>
      <div style="padding:12px 14px;border-radius:14px;background:white;border:1px solid #d8e5ff;">
        <div style="font-size:12px;color:#58709a;letter-spacing:.08em;text-transform:uppercase;">Status</div>
        <div style="margin-top:6px;font-size:16px;font-weight:700;">HTML Preview Ready</div>
      </div>
    </div>
  `.trim();

  return [
    {
      sender: "alerts@cloudflaremail.dev",
      subject: "Sample Inbox Text Message",
      verificationCode: "481205",
      content: textContent,
      htmlContent: "",
      preview: buildPreview(textContent, ""),
      receivedAt: new Date(now - 2 * 60 * 1000).toISOString(),
    },
    {
      sender: "design@apple-notify.example",
      subject: "Sample Inbox HTML Message",
      verificationCode: null,
      content: "This is the text fallback for the HTML inbox sample.",
      htmlContent,
      preview: buildPreview("This is the text fallback for the HTML inbox sample.", htmlContent),
      receivedAt: new Date(now - 1 * 60 * 1000).toISOString(),
    },
  ];
}

function buildSampleSentEntries(mailbox) {
  const now = Date.now();
  const sentText = [
    "Hello team,",
    "",
    "This is a plain text sample from the sent mailbox.",
    "It is used to verify the sent detail panel and text rendering.",
    "",
    `From: ${mailbox}`,
  ].join("\n");

  const sentHtml = `
    <div style="font-family:Arial,sans-serif;padding:24px;background:#f7fbff;color:#10213a;">
      <h2 style="margin:0 0 12px;font-size:24px;">HTML Sent Sample</h2>
      <p style="margin:0 0 12px;">This message demonstrates the sent mailbox HTML detail flow.</p>
      <p style="margin:0 0 16px;">From mailbox: <strong>${mailbox}</strong></p>
      <a href="https://example.com" style="display:inline-block;padding:10px 14px;border-radius:12px;background:#295bff;color:#fff;text-decoration:none;">Open Example</a>
    </div>
  `.trim();

  return [
    {
      to: "product@example.com",
      subject: "Sample Sent Text Message",
      text: sentText,
      html: "",
      status: "delivered",
      createdAt: new Date(now - 3 * 60 * 1000).toISOString(),
    },
    {
      to: "design@example.com",
      subject: "Sample Sent HTML Message",
      text: "This is the text fallback for the HTML sent sample.",
      html: sentHtml,
      status: "delivered",
      createdAt: new Date(now - 90 * 1000).toISOString(),
    },
  ];
}

/**
 * 处理邮件相关 API
 * @param {Request} request - HTTP 请求
 * @param {object} db - 数据库连接
 * @param {URL} url - 请求 URL
 * @param {string} path - 请求路径
 * @param {object} options - 选项
 * @returns {Promise<Response|null>} 响应或 null（未匹配）
 */
/** 当前请求对应的用户 id；根令牌（无 userId）时回落到管理员账号 */
export async function handleEmailsApi(request, db, url, path, options) {
  const isMock = !!options.mockOnly;
  const isMailboxOnly = !!options.mailboxOnly;
  const r2 = options.r2;

  if (path === '/api/emails/seed-samples' && request.method === 'POST') {
    if (isMock) return errorResponse('演示模式不可注入示例邮件', 403);
    if (!isStrictAdmin(request, options)) return errorResponse('仅管理员可生成示例邮件', 403);

    try {
      const body = await request.json().catch(() => ({}));
      const mailbox = extractEmail(body?.mailbox || '').trim().toLowerCase();
      if (!mailbox) {
        return errorResponse('缺少 mailbox 参数', 400);
      }

      const mailboxId = await getOrCreateMailboxId(db, mailbox);
      const inboxEntries = buildSampleInboxEntries(mailbox);
      const sentEntries = buildSampleSentEntries(mailbox);

      for (const item of inboxEntries) {
        await db.prepare(`
          INSERT INTO messages (
            mailbox_id, sender, to_addrs, subject, verification_code, preview, content, html_content, r2_bucket, r2_object_key, received_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(
          mailboxId,
          item.sender,
          mailbox,
          item.subject,
          item.verificationCode,
          item.preview,
          item.content,
          item.htmlContent || null,
          'mail-eml',
          '',
          item.receivedAt,
        ).run();
      }

      for (const item of sentEntries) {
        await recordSentEmail(db, {
          resendId: null,
          fromName: 'Sample Mailer',
          from: mailbox,
          to: item.to,
          subject: item.subject,
          html: item.html || null,
          text: item.text || null,
          status: item.status,
          scheduledAt: null,
        });

        await db.prepare(`
          UPDATE sent_emails
          SET created_at = ?, updated_at = ?
          WHERE id = (SELECT MAX(id) FROM sent_emails WHERE from_addr = ?)
        `).bind(item.createdAt, item.createdAt, mailbox).run();
      }

      return Response.json({
        success: true,
        mailbox,
        inboxCreated: inboxEntries.length,
        sentCreated: sentEntries.length,
      });
    } catch (e) {
      console.error('生成示例邮件失败:', e);
      return errorResponse('生成示例邮件失败', 500);
    }
  }

  // 自动化接口：取某个邮箱最新的一封邮件（含正文和验证码）
  // 参数：mailbox（必填）、since（只看这个时间之后到达的）、wait（最长等待秒数 0-25，期间每 2 秒查一次）、content=0 不返回正文
  if (path === '/api/emails/latest' && request.method === 'GET') {
    let mailbox = url.searchParams.get('mailbox') || '';
    if (isMailboxOnly) {
      const payload = getJwtPayload(request, options);
      mailbox = payload?.mailboxAddress || mailbox;
    }
    if (!mailbox) return errorResponse('缺少 mailbox 参数', 400);
    if (isMock) {
      const [first] = buildMockEmails(1);
      return Response.json({ found: true, code: first?.verification_code || '', email: first });
    }
    try {
      const normalized = extractEmail(mailbox).trim().toLowerCase();
      const mailboxId = await getMailboxIdByAddress(db, normalized);
      if (!mailboxId) return errorResponse('邮箱不存在', 404);
      const since = parseSince(url.searchParams.get('since'));
      const wait = Math.max(0, Math.min(25, Number(url.searchParams.get('wait') || 0)));
      const withContent = url.searchParams.get('content') !== '0';
      const conditions = ['mailbox_id = ?'];
      const binds = [mailboxId];
      if (since) { conditions.push('received_at > ?'); binds.push(since); }
      if (isMailboxOnly) { conditions.push('received_at >= ?'); binds.push(toSqlTime(Date.now() - 24 * 60 * 60 * 1000)); }
      const sql = `
        SELECT id, sender, to_addrs, subject, verification_code, preview, r2_object_key, received_at, is_read
        FROM messages WHERE ${conditions.join(' AND ')}
        ORDER BY received_at DESC, id DESC LIMIT 1`;
      const deadline = Date.now() + wait * 1000;
      let row = await db.prepare(sql).bind(...binds).first();
      while (!row && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        row = await db.prepare(sql).bind(...binds).first();
      }
      if (!row) return Response.json({ found: false, code: '', email: null });
      const { r2_object_key, ...email } = row;
      if (withContent) {
        const body = await readMessageBody(db, options.r2, row);
        const fixed = await refreshStoredCode(db, row, body);
        Object.assign(email, { content: body.content, html_content: body.html_content }, fixed);
      }
      email.mailbox = normalized;
      email.download = r2_object_key ? `/api/email/${row.id}/download` : '';
      return Response.json({ found: true, code: email.verification_code || '', email });
    } catch (e) {
      console.error('查询最新邮件失败:', e);
      return errorResponse('查询邮件失败', 500);
    }
  }

  // 以下聚合接口（搜索 / 未读统计 / 一键已读 / 全部收件 / 清理）的范围由 resolveScope 决定：
  // 邮箱登录只看自己；普通用户 = 名下邮箱 + 被授权域名；管理员默认只看自己名下，带 scope=all（总览）看全站

  // 跨邮箱搜索：在范围内按主题 / 发件人 / 摘要 / 验证码 / 收件地址搜索
  if (path === '/api/emails/search' && request.method === 'GET') {
    const q = String(url.searchParams.get('q') || '').trim().slice(0, 100);
    const limit = Math.max(1, Math.min(parseInt(url.searchParams.get('limit') || '50', 10) || 50, 200));
    if (!q) return Response.json([]);
    if (isMock) return Response.json([]);
    const like = `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
    // 搜索范围包含正文（messages.content）
    const field = String(url.searchParams.get('field') || 'all');
    const fieldWhere = mailSearchCondition('m', field);
    const where = field === 'all' ? `(${fieldWhere.sql} OR mb.address LIKE ? ESCAPE '\\')` : fieldWhere.sql;
    try {
      const scope = await resolveScope(db, request, options, url);
      const filter = scopeFilter(scope, 'm.mailbox_id');
      const timeCond = isMailboxOnly ? ' AND m.received_at >= ?' : '';
      const timeBind = isMailboxOnly ? [toSqlTime(Date.now() - 24 * 60 * 60 * 1000)] : [];
      const { results } = await db.prepare(`
        SELECT m.id, m.sender, m.subject, m.received_at, m.is_read, m.preview, m.verification_code, mb.address AS mailbox
        FROM messages m JOIN mailboxes mb ON mb.id = m.mailbox_id
        WHERE ${filter.sql} AND ${where}${timeCond}
        ORDER BY m.received_at DESC LIMIT ?
      `).bind(...filter.binds, ...Array(fieldWhere.count + (field === 'all' ? 1 : 0)).fill(like), ...timeBind, limit).all();
      return Response.json(results || []);
    } catch (e) {
      console.error('搜索邮件失败:', e);
      return errorResponse('搜索失败', 500);
    }
  }

  // 未读统计：范围内每个邮箱的未读数（只返回有未读的邮箱）
  if (path === '/api/emails/unread-counts' && request.method === 'GET') {
    if (isMock) return Response.json([{ mailbox: 'demo@example.com', unread: 2 }]);
    try {
      const scope = await resolveScope(db, request, options, url);
      const filter = scopeFilter(scope, 'm.mailbox_id');
      const { results } = await db.prepare(`
        SELECT mb.address AS mailbox, COUNT(m.id) AS unread
        FROM messages m JOIN mailboxes mb ON mb.id = m.mailbox_id
        WHERE ${filter.sql} AND m.is_read = 0
        GROUP BY mb.address
        ORDER BY unread DESC
        LIMIT 1000
      `).bind(...filter.binds).all();
      return Response.json(results || []);
    } catch (e) {
      console.error('统计未读失败:', e);
      return errorResponse('统计未读失败', 500);
    }
  }

  // 一键已读：body.mailbox 为空时把范围内所有邮箱标为已读，否则只处理这个邮箱
  if (path === '/api/emails/mark-read' && request.method === 'POST') {
    if (isMock) return Response.json({ success: true, updated: 0 });
    try {
      let body = {};
      try { body = await request.json(); } catch (_) { body = {}; }
      const address = String(body?.mailbox || '').trim().toLowerCase();
      if (address) {
        const access = await getMailboxAccess(db, request, options, { address });
        if (!access.exists) return Response.json({ success: true, updated: 0 });
        if (!access.allowed) return errorResponse('无权访问此邮箱', 403);
        const r = await db.prepare('UPDATE messages SET is_read = 1 WHERE mailbox_id = ? AND is_read = 0').bind(access.mailbox.id).run();
        return Response.json({ success: true, updated: r?.meta?.changes || 0 });
      }
      const scope = await resolveScope(db, request, options, url);
      const filter = scopeFilter(scope, 'mailbox_id');
      const r = await db.prepare(`UPDATE messages SET is_read = 1 WHERE is_read = 0 AND ${filter.sql}`).bind(...filter.binds).run();
      return Response.json({ success: true, updated: r?.meta?.changes || 0 });
    } catch (e) {
      console.error('一键已读失败:', e);
      return errorResponse('操作失败', 500);
    }
  }

  // 聚合收件：范围内所有邮箱的最新邮件（每条带 mailbox 地址），供「全部」视图使用
  if (path === '/api/emails/recent' && request.method === 'GET') {
    const limit = Math.max(1, Math.min(parseInt(url.searchParams.get('limit') || '50', 10) || 50, 200));
    if (isMock) {
      return Response.json(buildMockEmails(6).map((item) => ({ ...item, mailbox: 'demo@example.com' })));
    }
    try {
      const scope = await resolveScope(db, request, options, url);
      const filter = scopeFilter(scope, 'm.mailbox_id');
      const timeCond = isMailboxOnly ? ' AND m.received_at >= ?' : '';
      const timeBind = isMailboxOnly ? [toSqlTime(Date.now() - 24 * 60 * 60 * 1000)] : [];
      const { results } = await db.prepare(`
        SELECT m.id, m.sender, m.subject, m.received_at, m.is_read, m.preview, m.verification_code, mb.address AS mailbox
        FROM messages m JOIN mailboxes mb ON mb.id = m.mailbox_id
        WHERE ${filter.sql}${timeCond}
        ORDER BY m.received_at DESC, m.id DESC
        LIMIT ?
      `).bind(...filter.binds, ...timeBind, limit).all();
      return Response.json(results || []);
    } catch (e) {
      console.error('查询聚合收件失败:', e);
      return errorResponse('查询邮件失败', 500);
    }
  }

  // 批量清理邮件 / 验证码（/api/emails/cleanup，旧路径 /api/emails/cleanup-codes 保留兼容）
  // body: {
  //   days = 7          清理 N 天前收到的（0 = 不限时间）
  //   target = 'codes'  'codes' 只处理识别出验证码的邮件；'all' 所有邮件
  //   mode = 'delete'   'delete' 删除邮件（含 R2 原始文件）；'clear' 只清掉验证码标记、保留邮件（仅 target=codes）
  //   mailbox?          只清理这个邮箱
  //   preview?          true 时只预览：返回总数和其中「包含账号信息」的邮件，不删除
  //   keepAccount=true  执行时跳过账号信息邮件；alsoDeleteIds 里的照删（用户在预览里确认过）
  //   cursor?           分批游标：返回 hasMore 时带上返回的 cursor 再调一次
  // }
  if ((path === '/api/emails/cleanup' || path === '/api/emails/cleanup-codes') && request.method === 'POST') {
    if (isMock) return errorResponse('演示模式不可操作', 403);
    try {
      let body = {};
      try { body = await request.json(); } catch (_) { body = {}; }
      const days = Math.floor(Number(body?.days ?? 7));
      if (!Number.isFinite(days) || days < 0 || days > 3650) return errorResponse('days 无效（0 ~ 3650）', 400);
      // 兼容旧参数 all: true
      const target = body?.target === 'all' || body?.all === true ? 'all' : 'codes';
      const mode = body?.mode === 'clear' && target === 'codes' ? 'clear' : 'delete';
      let filter;
      const address = String(body?.mailbox || '').trim().toLowerCase();
      if (address) {
        const access = await getMailboxAccess(db, request, options, { address });
        if (!access.exists) return Response.json({ success: true, total: 0, deleted: 0, cleared: 0, kept: 0, hasMore: false, accountMails: [], accountCount: 0 });
        if (!access.allowed) return errorResponse('无权访问此邮箱', 403);
        filter = { sql: 'm.mailbox_id = ?', binds: [access.mailbox.id] };
      } else {
        filter = scopeFilter(await resolveScope(db, request, options, url), 'm.mailbox_id');
      }
      let where = filter.sql;
      const binds = [...filter.binds];
      if (days > 0) {
        where += ' AND m.received_at < ?';
        binds.push(toSqlTime(Date.now() - days * 24 * 3600 * 1000));
      }
      if (target === 'codes') where += " AND m.verification_code IS NOT NULL AND m.verification_code <> ''";

      if (mode === 'clear') {
        // 只清验证码标记不删邮件，不涉及账号信息
        if (body?.preview) {
          const row = await db.prepare(`SELECT COUNT(*) AS c FROM messages m WHERE ${where}`).bind(...binds).first();
          return Response.json({ success: true, total: Number(row?.c || 0), accountCount: 0, accountMails: [], truncated: false });
        }
        const r = await db.prepare(`UPDATE messages SET verification_code = NULL WHERE id IN (SELECT m.id FROM messages m WHERE ${where})`).bind(...binds).run();
        return Response.json({ success: true, deleted: 0, cleared: r?.meta?.changes || 0, kept: 0, hasMore: false });
      }
      const result = await cleanupMessages(db, options.r2, where, binds, {
        preview: !!body?.preview,
        keepAccount: body?.keepAccount !== false,
        alsoDeleteIds: Array.isArray(body?.alsoDeleteIds) ? body.alsoDeleteIds.slice(0, 1000) : [],
        cursor: body?.cursor,
      });
      return Response.json({ success: true, cleared: 0, ...result });
    } catch (e) {
      console.error('批量清理邮件失败:', e);
      return errorResponse('清理失败', 500);
    }
  }

  // 获取邮件列表
  if (path === '/api/emails' && request.method === 'GET') {
    const mailbox = url.searchParams.get('mailbox');
    if (!mailbox) {
      return errorResponse('缺少 mailbox 参数', 400);
    }
    try {
      if (isMock) {
        return Response.json(buildMockEmails(6));
      }
      const normalized = extractEmail(mailbox).trim().toLowerCase();
      const mailboxId = await getMailboxIdByAddress(db, normalized);
      if (!mailboxId) return Response.json([]);
      
      let timeFilter = '';
      let timeParam = [];
      if (isMailboxOnly) {
        const twentyFourHoursAgo = toSqlTime(Date.now() - 24 * 60 * 60 * 1000);
        timeFilter = ' AND received_at >= ?';
        timeParam = [twentyFourHoursAgo];
      }
      
      const limit = Math.min(parseInt(url.searchParams.get('limit') || '20', 10), 50);
      
      try {
        const { results } = await db.prepare(`
          SELECT id, sender, subject, received_at, is_read, preview, verification_code
          FROM messages 
          WHERE mailbox_id = ?${timeFilter}
          ORDER BY received_at DESC 
          LIMIT ?
        `).bind(mailboxId, ...timeParam, limit).all();
        return Response.json(results);
      } catch (e) {
        const { results } = await db.prepare(`
          SELECT id, sender, subject, received_at, is_read,
                 CASE WHEN content IS NOT NULL AND content <> ''
                      THEN SUBSTR(content, 1, 120)
                      ELSE SUBSTR(COALESCE(html_content, ''), 1, 120)
                 END AS preview
          FROM messages 
          WHERE mailbox_id = ?${timeFilter}
          ORDER BY received_at DESC 
          LIMIT ?
        `).bind(mailboxId, ...timeParam, limit).all();
        return Response.json(results);
      }
    } catch (e) {
      console.error('查询邮件失败:', e);
      return errorResponse('查询邮件失败', 500);
    }
  }

  // 批量查询邮件详情
  if (path === '/api/emails/batch' && request.method === 'GET') {
    try {
      const idsParam = String(url.searchParams.get('ids') || '').trim();
      if (!idsParam) return Response.json([]);
      const ids = idsParam.split(',').map(s => parseInt(s, 10)).filter(n => Number.isInteger(n) && n > 0);
      if (!ids.length) return Response.json([]);
      
      if (ids.length > 50) {
        return errorResponse('单次最多查询50封邮件', 400);
      }
      
      if (isMock) {
        const arr = ids.map(id => buildMockEmailDetail(id));
        return Response.json(arr);
      }
      
      let timeFilter = '';
      let timeParam = [];
      if (isMailboxOnly) {
        const twentyFourHoursAgo = toSqlTime(Date.now() - 24 * 60 * 60 * 1000);
        timeFilter = ' AND received_at >= ?';
        timeParam = [twentyFourHoursAgo];
      }
      
      const placeholders = ids.map(() => '?').join(',');
      try {
        const { results } = await db.prepare(`
          SELECT id, sender, to_addrs, subject, verification_code, preview, r2_bucket, r2_object_key, received_at, is_read
          FROM messages WHERE id IN (${placeholders})${timeFilter}
        `).bind(...ids, ...timeParam).all();
        return Response.json(results || []);
      } catch (e) {
        const { results } = await db.prepare(`
          SELECT id, sender, subject, content, html_content, received_at, is_read
          FROM messages WHERE id IN (${placeholders})${timeFilter}
        `).bind(...ids, ...timeParam).all();
        return Response.json(results || []);
      }
    } catch (e) {
      return errorResponse('批量查询失败', 500);
    }
  }

  // 清空邮箱邮件
  if (request.method === 'DELETE' && path === '/api/emails') {
    if (isMock) return errorResponse('演示模式不可清空', 403);
    const mailbox = url.searchParams.get('mailbox');
    if (!mailbox) {
      return errorResponse('缺少 mailbox 参数', 400);
    }
    try {
      const normalized = extractEmail(mailbox).trim().toLowerCase();
      const mailboxId = await getMailboxIdByAddress(db, normalized);
      if (!mailboxId) {
        return Response.json({ success: true, deletedCount: 0 });
      }
      
      const deletedCount = await deleteMessagesWhere(db, options.r2, 'mailbox_id = ?', [mailboxId]);
      
      return Response.json({
        success: true,
        deletedCount
      });
    } catch (e) {
      console.error('清空邮件失败:', e);
      return errorResponse('清空邮件失败', 500);
    }
  }

  // 原始邮件头（只读取 R2 中 .eml 的前 64KB，不下载整封邮件）- 必须在通用邮件详情处理器之前
  if (request.method === 'GET' && path.startsWith('/api/email/') && path.endsWith('/headers')) {
    const id = path.split('/')[3];
    if (isMock) {
      return Response.json({ headers: [
        { name: 'From', value: 'Demo <demo@example.com>' },
        { name: 'To', value: 'guest@example.com' },
        { name: 'Subject', value: '演示邮件' },
        { name: 'Date', value: new Date().toUTCString() },
      ] });
    }
    const row = await db.prepare('SELECT r2_object_key FROM messages WHERE id = ?').bind(id).first();
    if (!row) return errorResponse('未找到邮件', 404);
    try {
      const { headers, raw } = await readRawHeaders(r2, row.r2_object_key);
      return Response.json({ headers, raw, unsubscribe: parseUnsubscribe(headers) });
    } catch (e) {
      return errorResponse('读取邮件头失败', 500);
    }
  }

  // 一键退订：按 RFC 8058 由服务端代为 POST，不暴露用户 IP；不支持一键时返回退订链接 / mailto 交给前端
  if (request.method === 'POST' && path.startsWith('/api/email/') && path.endsWith('/unsubscribe')) {
    if (isMock) return Response.json({ method: 'one-click', ok: true });
    const id = path.split('/')[3];
    const row = await db.prepare('SELECT r2_object_key FROM messages WHERE id = ?').bind(id).first();
    if (!row) return errorResponse('未找到邮件', 404);
    try {
      const { headers } = await readRawHeaders(r2, row.r2_object_key);
      const unsub = parseUnsubscribe(headers);
      if (!unsub) return Response.json({ method: 'none' });
      if (unsub.oneClick) {
        try {
          const resp = await fetch(unsub.url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: 'List-Unsubscribe=One-Click',
            redirect: 'manual',
            signal: AbortSignal.timeout(8000),
          });
          if (resp.status < 400) return Response.json({ method: 'one-click', ok: true, status: resp.status });
          return Response.json({ method: 'url', ok: false, status: resp.status, url: unsub.url, mailto: unsub.mailto });
        } catch (_) {
          return Response.json({ method: 'url', ok: false, url: unsub.url, mailto: unsub.mailto });
        }
      }
      if (unsub.url) return Response.json({ method: 'url', url: unsub.url, mailto: unsub.mailto });
      return Response.json({ method: 'mailto', mailto: unsub.mailto });
    } catch (e) {
      return errorResponse('退订失败', 500);
    }
  }

  // 下载 EML（从 R2 获取）- 必须在通用邮件详情处理器之前
  if (request.method === 'GET' && path.startsWith('/api/email/') && path.endsWith('/download')) {
    if (options.mockOnly) return errorResponse('演示模式不可下载', 403);
    const id = path.split('/')[3];
    const { results } = await db.prepare('SELECT r2_bucket, r2_object_key FROM messages WHERE id = ?').bind(id).all();
    const row = (results || [])[0];
    if (!row || !row.r2_object_key) return errorResponse('未找到对象', 404);
    try {
      if (!r2) return errorResponse('R2 未绑定', 500);
      const obj = await r2.get(row.r2_object_key);
      if (!obj) return errorResponse('对象不存在', 404);
      const headers = new Headers({ 'Content-Type': 'message/rfc822' });
      headers.set('Content-Disposition', `attachment; filename="${String(row.r2_object_key).split('/').pop()}"`);
      return new Response(obj.body, { headers });
    } catch (e) {
      return errorResponse('下载失败', 500);
    }
  }

  // 获取单封邮件详情
  if (request.method === 'GET' && path.startsWith('/api/email/')) {
    const emailId = path.split('/')[3];
    if (isMock) {
      return Response.json(buildMockEmailDetail(emailId));
    }
    try {
      let timeFilter = '';
      let timeParam = [];
      if (isMailboxOnly) {
        const twentyFourHoursAgo = toSqlTime(Date.now() - 24 * 60 * 60 * 1000);
        timeFilter = ' AND received_at >= ?';
        timeParam = [twentyFourHoursAgo];
      }
      
      const { results } = await db.prepare(`
        SELECT id, sender, to_addrs, subject, verification_code, preview, r2_bucket, r2_object_key, received_at, is_read
        FROM messages WHERE id = ?${timeFilter}
      `).bind(emailId, ...timeParam).all();
      if (results.length === 0) {
        if (isMailboxOnly) {
          return errorResponse('邮件不存在或已超过24小时访问期限', 404);
        }
        return errorResponse('未找到邮件', 404);
      }
      await db.prepare(`UPDATE messages SET is_read = 1 WHERE id = ?`).bind(emailId).run();
      const row = results[0];
      const body = await readMessageBody(db, r2, row);
      const fixed = await refreshStoredCode(db, row, body);

      return Response.json({ ...row, ...fixed, content: body.content, html_content: body.html_content, download: row.r2_object_key ? `/api/email/${emailId}/download` : '' });
    } catch (e) {
      const { results } = await db.prepare(`
        SELECT id, sender, subject, content, html_content, received_at, is_read
        FROM messages WHERE id = ?
      `).bind(emailId).all();
      if (!results || !results.length) return errorResponse('未找到邮件', 404);
      await db.prepare(`UPDATE messages SET is_read = 1 WHERE id = ?`).bind(emailId).run();
      return Response.json(results[0]);
    }
  }

  // 删除单封邮件
  if (request.method === 'DELETE' && path.startsWith('/api/email/')) {
    if (isMock) return errorResponse('演示模式不可删除', 403);
    const emailId = path.split('/')[3];
    
    if (!emailId || !Number.isInteger(parseInt(emailId))) {
      return errorResponse('无效的邮件ID', 400);
    }
    
    try {
      const deleted = (await deleteMessagesWhere(db, options.r2, 'id = ?', [Number(emailId)])) > 0;
      
      return Response.json({
        success: true,
        deleted,
        message: deleted ? '邮件已删除' : '邮件不存在或已被删除'
      });
    } catch (e) {
      console.error('删除邮件失败:', e);
      return errorResponse('删除邮件时发生错误: ' + e.message, 500);
    }
  }

  return null;
}
