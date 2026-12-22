/**
 * 邮箱管理 API 模块
 * @module api/mailboxes
 */

import { getJwtPayload, isStrictAdmin, errorResponse, resolveAdminUserId, getAuthContext, resolveScope, mailSearchCondition, toLikePattern } from './helpers.js';
import { getAvailableDomains, getUserDomains, listDomainOverview, setDomainPrivate, grantDomainToUser, revokeDomainFromUser, normalizeDomain } from '../db/domains.js';
import { buildMockMailboxes, MOCK_DOMAINS } from './mock.js';
import { extractEmail, generateRandomId } from '../utils/common.js';
import { getCachedUserQuota, getCachedSystemStat, invalidateUserQuotaCache } from '../utils/cache.js';
import {
  getOrCreateMailboxId,
  toggleMailboxPin,
  getTotalMailboxCount,
  assignMailboxToUser
} from '../db/index.js';
import { handleMailboxAdminApi } from './mailboxAdmin.js';

/** 有效期参数：秒数，60 秒 ~ 365 天；其他值视为永久 */
function parseExpiresIn(value) {
  const n = Math.floor(Number(value || 0));
  if (!Number.isFinite(n) || n < 60) return 0;
  return Math.min(n, 365 * 24 * 3600);
}

/** 选择域名：支持 domain=域名 或 domainIndex=序号 */
function pickDomain(domains, domainIndex, domainName) {
  const name = String(domainName || '').trim().toLowerCase();
  if (name) {
    const hit = domains.find((d) => String(d).toLowerCase() === name);
    if (!hit) return null;
    return hit;
  }
  const idx = Math.max(0, Math.min(domains.length - 1, Number(domainIndex || 0)));
  return domains[idx] || domains[0];
}

/**
 * 当前身份可用的域名：管理员全部；普通用户 = 公开域名 + 被授权域名
 * 注意：domainIndex 是这个过滤后列表里的序号，前端拿到的也是同一个列表，两边一致
 */
async function getDomainsForRequest(db, request, options, mailDomains) {
  const all = Array.isArray(mailDomains) ? mailDomains : [(mailDomains || 'temp.example.com')];
  const ctx = getAuthContext(request, options);
  return getAvailableDomains(db, all, { userId: ctx.userId, isAdmin: ctx.isAdmin || ctx.role === 'mailbox' });
}

/**
 * 把新邮箱登记到当前身份名下，并按需写入有效期
 * 根管理员令牌（API 调用）没有 userId，挂到管理员账号下，界面里也能看到
 */
async function claimMailbox(db, request, options, email, expiresIn) {
  const payload = getJwtPayload(request, options);
  let userId = Number(payload?.userId || 0);
  let exclusive = payload?.role !== 'admin';
  if (!userId && isStrictAdmin(request, options)) {
    userId = await resolveAdminUserId(db, options);
    exclusive = false;
  }
  if (userId) {
    // 被授权了整个域名：该域名下的地址都归他管，不做独占校验、不占配额
    const domain = String(email.split('@')[1] || '').toLowerCase();
    const granted = payload?.role !== 'admin' && (await getUserDomains(db, userId)).includes(domain);
    await assignMailboxToUser(db, { userId, address: email, exclusive: exclusive && !granted, skipQuota: granted });
  } else {
    await getOrCreateMailboxId(db, email);
  }
  if (expiresIn) {
    const expiresAt = new Date(Date.now() + expiresIn * 1000).toISOString();
    await db.prepare('UPDATE mailboxes SET expires_at = ? WHERE address = ?').bind(expiresAt, email).run();
    return expiresAt;
  }
  return null;
}

/**
 * 处理邮箱管理相关 API
 * @param {Request} request - HTTP 请求
 * @param {object} db - 数据库连接
 * @param {Array<string>} mailDomains - 邮件域名列表
 * @param {URL} url - 请求 URL
 * @param {string} path - 请求路径
 * @param {object} options - 选项
 * @returns {Promise<Response|null>} 响应或 null（未匹配）
 */
export async function handleMailboxesApi(request, db, mailDomains, url, path, options) {
  const isMock = !!options.mockOnly;

  // 返回域名列表给前端
  // 普通用户只返回公开域名和被授权的域名；?detail=1 时返回 { domains, granted }
  if (path === '/api/domains' && request.method === 'GET') {
    if (isMock) return Response.json(MOCK_DOMAINS);
    const domains = await getDomainsForRequest(db, request, options, mailDomains);
    if (url.searchParams.get('detail') === '1') return Response.json(domains);
    return Response.json(domains.domains);
  }

  // ================= 域名授权（仅严格管理员） =================
  // GET  /api/admin/domains                 每个域名：是否私有、授权给了谁、邮箱数
  // POST /api/admin/domains/private         { domain, is_private }
  // POST /api/admin/domains/grant|revoke    { domain, username | userId }
  if (path.startsWith('/api/admin/domains')) {
    if (isMock) return errorResponse('演示模式不可操作', 403);
    if (!isStrictAdmin(request, options)) return errorResponse('Forbidden', 403);
    const all = Array.isArray(mailDomains) ? mailDomains : [(mailDomains || 'temp.example.com')];
    if (path === '/api/admin/domains' && request.method === 'GET') {
      return Response.json(await listDomainOverview(db, all));
    }
    if (request.method !== 'POST') return errorResponse('Method Not Allowed', 405);
    let body = {};
    try { body = await request.json(); } catch (_) { return errorResponse('请求体不是合法 JSON', 400); }
    const domain = normalizeDomain(body?.domain);
    if (!domain || !all.map(normalizeDomain).includes(domain)) return errorResponse('域名不在 MAIL_DOMAIN 列表中', 400);
    if (path === '/api/admin/domains/private') {
      await setDomainPrivate(db, domain, !!body?.is_private);
      return Response.json({ success: true, domain, is_private: !!body?.is_private });
    }
    if (path === '/api/admin/domains/grant' || path === '/api/admin/domains/revoke') {
      let uid = Number(body?.userId || 0);
      if (!uid && body?.username) {
        const row = await db.prepare('SELECT id FROM users WHERE username = ? LIMIT 1').bind(String(body.username).trim().toLowerCase()).first();
        uid = Number(row?.id || 0);
      }
      if (!uid) return errorResponse('用户不存在', 404);
      if (path.endsWith('/grant')) await grantDomainToUser(db, uid, domain);
      else await revokeDomainFromUser(db, uid, domain);
      invalidateUserQuotaCache(uid);
      return Response.json({ success: true });
    }
    return errorResponse('未找到 API 路径', 404);
  }

  // 参数：length（1-32，默认 8）、domain 或 domainIndex、expiresIn（秒，可选，到期后由定时任务回收）
  if (path === '/api/generate') {
    const lengthParam = Number(url.searchParams.get('length') || 0);
    const randomId = generateRandomId(lengthParam || undefined);
    const domains = isMock ? MOCK_DOMAINS : (await getDomainsForRequest(db, request, options, mailDomains)).domains;
    if (!domains.length) return errorResponse('没有可用的域名，请联系管理员授权', 403);
    const chosenDomain = pickDomain(domains, url.searchParams.get('domainIndex'), url.searchParams.get('domain'));
    if (!chosenDomain) return errorResponse('该域名不可用（不在 MAIL_DOMAIN 列表中，或未授权给你）', 400);
    const email = `${randomId}@${chosenDomain}`;
    const expiresIn = parseExpiresIn(url.searchParams.get('expiresIn'));

    if (!isMock) {
      try {
        const expiresAt = await claimMailbox(db, request, options, email, expiresIn);
        return Response.json({ email, expires: expiresAt ? Date.parse(expiresAt) : null, expires_at: expiresAt });
      } catch (e) {
        return errorResponse(String(e?.message || '创建失败'), 400);
      }
    }
    return Response.json({ email, expires: null, expires_at: null });
  }

  // 自定义创建邮箱
  if (path === '/api/create' && request.method === 'POST') {
    if (isMock) {
      try {
        const body = await request.json();
        const local = String(body.local || '').trim().toLowerCase();
        const valid = /^[a-z0-9._-]{1,64}$/i.test(local);
        if (!valid) return errorResponse('非法用户名', 400);
        const domains = MOCK_DOMAINS;
        const domainIdx = Math.max(0, Math.min(domains.length - 1, Number(body.domainIndex || 0)));
        const chosenDomain = domains[domainIdx] || domains[0];
        const email = `${local}@${chosenDomain}`;
        return Response.json({ email, expires: Date.now() + 3600000 });
      } catch (_) { return errorResponse('Bad Request', 400); }
    }
    
    try {
      const body = await request.json();
      const local = String(body.local || '').trim().toLowerCase();
      const valid = /^[a-z0-9._-]{1,64}$/i.test(local);
      if (!valid) return errorResponse('非法用户名', 400);
      const domains = (await getDomainsForRequest(db, request, options, mailDomains)).domains;
      if (!domains.length) return errorResponse('没有可用的域名，请联系管理员授权', 403);
      const chosenDomain = pickDomain(domains, body.domainIndex, body.domain);
      if (!chosenDomain) return errorResponse('该域名不可用（不在 MAIL_DOMAIN 列表中，或未授权给你）', 400);
      const email = `${local}@${chosenDomain}`;

      try {
        const expiresAt = await claimMailbox(db, request, options, email, parseExpiresIn(body.expiresIn));
        return Response.json({ email, expires: expiresAt ? Date.parse(expiresAt) : null, expires_at: expiresAt });
      } catch (e) {
        return errorResponse(String(e?.message || '创建失败'), 400);
      }
    } catch (_) { return errorResponse('Bad Request', 400); }
  }

  // 获取邮箱详细信息（转发、收藏等）
  if (path === '/api/mailbox/info' && request.method === 'GET') {
    const address = url.searchParams.get('address');
    if (!address) return errorResponse('缺少邮箱地址', 400);
    
    if (isMock) {
      return Response.json({
        id: 1,
        address,
        is_favorite: false,
        forward_to: null,
        can_login: false
      });
    }
    
    try {
      const { results } = await db.prepare(
        'SELECT id, address, is_favorite, forward_to, can_login FROM mailboxes WHERE address = ? LIMIT 1'
      ).bind(address.toLowerCase()).all();
      
      if (!results || results.length === 0) {
        return Response.json({
          id: null,
          address,
          is_favorite: false,
          forward_to: null,
          can_login: false
        });
      }
      
      const row = results[0];
      return Response.json({
        id: row.id,
        address: row.address,
        is_favorite: !!row.is_favorite,
        forward_to: row.forward_to || null,
        can_login: !!row.can_login
      });
    } catch (e) {
      return errorResponse('查询失败', 500);
    }
  }

  // 用户配额和邮箱统计
  if (path === '/api/user/quota' && request.method === 'GET') {
    const payload = getJwtPayload(request, options);
    const uid = Number(payload?.userId || 0);
    const role = payload?.role || '';
    
    if (isMock) {
      return Response.json({ limit: 999, used: 5, remaining: 994 });
    }
    
    if (isStrictAdmin(request, options) || role === 'admin') {
      const totalMailboxes = await getCachedSystemStat(db, 'total_mailboxes', async () => {
        return await getTotalMailboxCount(db);
      });
      return Response.json({
        limit: -1,
        used: totalMailboxes,
        remaining: -1,
        note: '管理员无邮箱数量限制'
      });
    }
    
    if (!uid) return Response.json({ limit: 10, used: 0, remaining: 10 });
    
    const quota = await getCachedUserQuota(db, uid);
    return Response.json(quota);
  }

  // 获取用户的邮箱列表
  if (path === '/api/mailboxes' && request.method === 'GET') {
    if (isMock) {
      const searchParam = url.searchParams.get('q');
      const domainParam = url.searchParams.get('domain');
      const favoriteParam = url.searchParams.get('favorite');
      const forwardParam = url.searchParams.get('forward');
      let results = buildMockMailboxes(5, 0, MOCK_DOMAINS);
      // 搜索过滤
      if (searchParam && searchParam.trim()) {
        const q = searchParam.trim().toLowerCase();
        results = results.filter(m => m.address.toLowerCase().includes(q));
      }
      if (domainParam) {
        results = results.filter(m => m.address.endsWith('@' + domainParam));
      }
      if (favoriteParam === 'true' || favoriteParam === '1') {
        results = results.filter(m => m.is_favorite);
      } else if (favoriteParam === 'false' || favoriteParam === '0') {
        results = results.filter(m => !m.is_favorite);
      }
      if (forwardParam === 'true' || forwardParam === '1') {
        results = results.filter(m => m.forward_to);
      } else if (forwardParam === 'false' || forwardParam === '0') {
        results = results.filter(m => !m.forward_to);
      }
      // 分页
      const pageParam = url.searchParams.get('page');
      const sizeParam = url.searchParams.get('size');
      const page = Math.max(1, Number(pageParam || 1));
      const size = Math.max(1, Math.min(500, Number(sizeParam || 20)));
      const total = results.length;
      const start = (page - 1) * size;
      const pageResult = results.slice(start, start + size);
      return Response.json({ list: pageResult, total });
    }

    const payload = getJwtPayload(request, options);
    const mailboxOnly = !!options.mailboxOnly;

    if (mailboxOnly && payload?.mailboxAddress) {
      try {
        const { results } = await db.prepare(`
          SELECT id, address, created_at, 0 AS is_pinned,
                 CASE WHEN (password_hash IS NULL OR password_hash = '') THEN 1 ELSE 0 END AS password_is_default,
                 COALESCE(can_login, 0) AS can_login,
                 forward_to, COALESCE(is_favorite, 0) AS is_favorite, tags, note
          FROM mailboxes
          WHERE address = ?
          LIMIT 1
        `).bind(payload.mailboxAddress).all();
        return Response.json({ list: results || [], total: results?.length || 0 });
      } catch (e) {
        return Response.json({ list: [], total: 0 });
      }
    }

    try {
      // 范围：普通用户 = 名下邮箱 + 被授权域名下的邮箱；管理员默认只看自己名下，scope=all（总览）看全站
      const scope = await resolveScope(db, request, options, url);
      if (scope.type === 'none') return Response.json({ list: [], total: 0 });
      let ownerUid = scope.type === 'user' ? scope.uid : 0;
      if (scope.type === 'all') {
        // 总览里仍显示管理员自己的置顶状态
        const p = getJwtPayload(request, options);
        ownerUid = Number(p?.userId || 0) || (isStrictAdmin(request, options) ? await resolveAdminUserId(db, options) : 0);
      }

      // 支持两种分页参数：page/size 或 limit/offset
      let limit, offset;
      const pageParam = url.searchParams.get('page');
      const sizeParam = url.searchParams.get('size');
      if (pageParam !== null || sizeParam !== null) {
        const page = Math.max(1, Number(pageParam || 1));
        const size = Math.max(1, Math.min(500, Number(sizeParam || 20)));
        limit = size;
        offset = (page - 1) * size;
      } else {
        limit = Math.max(1, Math.min(1000, Number(url.searchParams.get('limit') || 100)));
        offset = Math.max(0, Number(url.searchParams.get('offset') || 0));
      }

      const bindParams = [];
      const whereConditions = [];
      if (scope.type === 'user') {
        const parts = ['um.user_id IS NOT NULL'];
        if (scope.domains.length) {
          parts.push(`m.domain IN (${scope.domains.map(() => '?').join(',')})`);
          bindParams.push(...scope.domains);
        }
        whereConditions.push(`(${parts.join(' OR ')})`);
      }

      const searchParam = url.searchParams.get('q');
      const domainParam = url.searchParams.get('domain');
      const loginParam = url.searchParams.get('login');
      const favoriteParam = url.searchParams.get('favorite');
      const forwardParam = url.searchParams.get('forward');
      const expiryParam = url.searchParams.get('expiry');
      const ownerParam = url.searchParams.get('owner');

      // 有效期筛选：expired = 已过期（宽限期内待清除），expiring = 24 小时内到期，permanent = 永久
      const nowIso = new Date().toISOString();
      if (expiryParam === 'expired') {
        whereConditions.push("(m.expires_at IS NOT NULL AND m.expires_at <> '' AND m.expires_at < ?)");
        bindParams.push(nowIso);
      } else if (expiryParam === 'expiring') {
        whereConditions.push("(m.expires_at IS NOT NULL AND m.expires_at <> '' AND m.expires_at >= ? AND m.expires_at < ?)");
        bindParams.push(nowIso, new Date(Date.now() + 86400000).toISOString());
      } else if (expiryParam === 'permanent') {
        whereConditions.push("(m.expires_at IS NULL OR m.expires_at = '')");
      }
      if (searchParam && searchParam.trim()) {
        // 搜索同时匹配地址、备注和标签
        const q = searchParam.trim();
        whereConditions.push('(m.address LIKE ? OR m.note LIKE ? OR m.tags LIKE ?)');
        bindParams.push(`%${q.toLowerCase()}%`, `%${q}%`, `%${q.toUpperCase()}%`);
      }
      // 按邮件内容找邮箱：mail_q=关键字（mail_field = all / subject / sender / content / code）
      // 只返回有邮件命中的邮箱，并带上命中数 hit_count 和最近一封命中邮件
      const mailQ = String(url.searchParams.get('mail_q') || '').trim().slice(0, 100);
      const mailField = String(url.searchParams.get('mail_field') || 'all');
      let hitSelect = '';
      const hitBinds = [];
      let orderSql = 'COALESCE(um.is_pinned, 0) DESC, COALESCE(um.created_at, m.created_at) DESC, m.id DESC';
      if (mailQ) {
        const cond = mailSearchCondition('x', mailField);
        const like = toLikePattern(mailQ);
        const likes = Array(cond.count).fill(like);
        whereConditions.push(`m.id IN (SELECT x.mailbox_id FROM messages x WHERE ${cond.sql})`);
        bindParams.push(...likes);
        hitSelect = `,
               (SELECT COUNT(*) FROM messages x WHERE x.mailbox_id = m.id AND ${cond.sql}) AS hit_count,
               (SELECT x.subject FROM messages x WHERE x.mailbox_id = m.id AND ${cond.sql} ORDER BY x.received_at DESC LIMIT 1) AS hit_subject,
               (SELECT MAX(x.received_at) FROM messages x WHERE x.mailbox_id = m.id AND ${cond.sql}) AS hit_latest`;
        hitBinds.push(...likes, ...likes, ...likes);
        orderSql = 'hit_latest DESC, m.id DESC';
      }

      // 按标签筛选：tag=GPT；tag=__none__ 为没有标签的邮箱
      const tagParam = String(url.searchParams.get('tag') || '').trim();
      if (tagParam === '__none__') {
        whereConditions.push("(m.tags IS NULL OR m.tags = '')");
      } else if (tagParam) {
        whereConditions.push('m.tags LIKE ?');
        bindParams.push(`%,${tagParam.toUpperCase()},%`);
      }
      if (domainParam) {
        whereConditions.push('m.domain = ?');
        bindParams.push(String(domainParam).toLowerCase());
      }
      if (loginParam === 'true' || loginParam === '1' || loginParam === 'allowed') {
        whereConditions.push('m.can_login = 1');
      } else if (loginParam === 'false' || loginParam === '0' || loginParam === 'denied') {
        whereConditions.push('(m.can_login = 0 OR m.can_login IS NULL)');
      }
      if (favoriteParam === 'true' || favoriteParam === '1' || favoriteParam === 'favorite') {
        whereConditions.push('m.is_favorite = 1');
      } else if (favoriteParam === 'false' || favoriteParam === '0' || favoriteParam === 'not-favorite') {
        whereConditions.push('(m.is_favorite = 0 OR m.is_favorite IS NULL)');
      }
      if (forwardParam === 'true' || forwardParam === '1' || forwardParam === 'has-forward') {
        whereConditions.push("(m.forward_to IS NOT NULL AND m.forward_to != '')");
      } else if (forwardParam === 'false' || forwardParam === '0' || forwardParam === 'no-forward') {
        whereConditions.push("(m.forward_to IS NULL OR m.forward_to = '')");
      }
      // 总览里按归属用户筛选：owner=用户名
      if (scope.type === 'all' && ownerParam) {
        whereConditions.push('m.id IN (SELECT um2.mailbox_id FROM user_mailboxes um2 JOIN users u2 ON u2.id = um2.user_id WHERE u2.username = ?)');
        bindParams.push(String(ownerParam).trim().toLowerCase());
      }

      const whereClause = whereConditions.length > 0 ? 'WHERE ' + whereConditions.join(' AND ') : '';
      const joinBind = [ownerUid || 0];
      // 没有被授权域名的普通用户只看名下邮箱：用 INNER JOIN 从 user_mailboxes 出发，读的行最少
      const innerJoin = scope.type === 'user' && !scope.domains.length;
      const joinSql = innerJoin
        ? 'JOIN user_mailboxes um ON um.mailbox_id = m.id AND um.user_id = ?'
        : 'LEFT JOIN user_mailboxes um ON um.mailbox_id = m.id AND um.user_id = ?';

      const countResult = await db.prepare(`
        SELECT COUNT(*) AS total FROM mailboxes m ${joinSql} ${whereClause}
      `).bind(...joinBind, ...bindParams).first();
      const total = countResult?.total || 0;

      // 排序：置顶优先，其次按「加入我名下的时间」（刚批量创建 / 刚分配的邮箱排最前），再按邮箱创建时间
      // 原来只按 m.created_at 排：先被收信自动建出、后来才认领的邮箱会排到 200 条之后，在列表和「全部」里看不到
      const { results } = await db.prepare(`
        SELECT m.id, m.address, m.domain, m.created_at, COALESCE(um.is_pinned, 0) AS is_pinned,
               CASE WHEN (m.password_hash IS NULL OR m.password_hash = '') THEN 1 ELSE 0 END AS password_is_default,
               COALESCE(m.can_login, 0) AS can_login,
               m.forward_to, COALESCE(m.is_favorite, 0) AS is_favorite, m.expires_at, m.tags, m.note,
               CASE WHEN um.user_id IS NULL THEN 0 ELSE 1 END AS is_owned${hitSelect}
        FROM mailboxes m ${joinSql}
        ${whereClause}
        ORDER BY ${orderSql}
        LIMIT ? OFFSET ?
      `).bind(...hitBinds, ...joinBind, ...bindParams, limit, offset).all();
      let hitTotal;
      if (mailQ) {
        const cond = mailSearchCondition('x', mailField);
        const row = await db.prepare(`
          SELECT COUNT(*) AS c FROM messages x
          WHERE ${cond.sql} AND x.mailbox_id IN (SELECT m.id FROM mailboxes m ${joinSql} ${whereClause})
        `).bind(...Array(cond.count).fill(toLikePattern(mailQ)), ...joinBind, ...bindParams).first();
        hitTotal = Number(row?.c || 0);
      }
      return Response.json({ list: results || [], total, scope: scope.type === 'all' ? 'all' : 'mine', ...(mailQ ? { hit_total: hitTotal } : {}) });
    } catch (e) {
      console.error('查询邮箱列表失败:', e);
      return Response.json({ list: [], total: 0 });
    }
  }

  // 切换邮箱置顶状态
  if (path === '/api/mailboxes/pin' && request.method === 'POST') {
    if (isMock) return errorResponse('演示模式不可操作', 403);
    const address = url.searchParams.get('address');
    if (!address) return errorResponse('缺少 address 参数', 400);
    const payload = getJwtPayload(request, options);
    let uid = Number(payload?.userId || 0);
    
    if (!uid && isStrictAdmin(request, options)) {
      try {
        const { results } = await db.prepare('SELECT id FROM users WHERE username = ?')
          .bind(String(options?.adminName || 'admin').toLowerCase()).all();
        if (results && results.length) {
          uid = Number(results[0].id);
        } else {
          const uname = String(options?.adminName || 'admin').toLowerCase();
          await db.prepare("INSERT INTO users (username, role, can_send, mailbox_limit) VALUES (?, 'admin', 1, 9999)").bind(uname).run();
          const again = await db.prepare('SELECT id FROM users WHERE username = ?').bind(uname).all();
          uid = Number(again?.results?.[0]?.id || 0);
        }
      } catch (_) { uid = 0; }
    }
    if (!uid) return errorResponse('未登录', 401);
    try {
      const result = await toggleMailboxPin(db, address, uid);
      return Response.json({ success: true, ...result });
    } catch (e) {
      return errorResponse('操作失败: ' + e.message, 500);
    }
  }

  // 委托给管理员 API 处理剩余操作
  const adminResult = await handleMailboxAdminApi(request, db, url, path, options);
  if (adminResult) return adminResult;

  return null;
}
