/**
 * API 模块统一入口
 * @module api
 */

import { handleUsersApi } from './users.js';
import { handleMailboxesApi } from './mailboxes.js';
import { handleEmailsApi } from './emails.js';
import { handleSendApi } from './send.js';
import { handleShareCreate } from './share.js';
import { handleLabelsApi } from './labels.js';
import {
  getJwtPayload,
  errorResponse,
  getAuthContext,
  getMailboxAccess,
  getMessageAccess,
  getSentEmailAccess,
} from './helpers.js';

/**
 * 集中式归属校验：在分发到各业务处理器之前，确认当前身份对目标邮箱/邮件/发件记录有权限。
 * 原实现只对「邮箱登录」用户做了部分 GET 校验，普通用户可凭任意 mailbox 参数或邮件 id 读取/删除他人数据。
 * 管理员（含 __root__）不受影响；演示模式（guest）直接返回模拟数据，也不受影响。
 * @returns {Promise<Response|null>} 拒绝时返回响应，放行返回 null
 */
async function enforceResourceAccess(request, db, url, path, options) {
  if (options.mockOnly) return null;
  const ctx = getAuthContext(request, options);
  if (ctx.isAdmin) return null;
  const method = request.method;
  const deny = () => errorResponse('无权访问该邮箱或邮件', 403);

  // 按邮箱参数访问：收件列表 / 清空收件
  if ((path === '/api/emails' && (method === 'GET' || method === 'DELETE')) || (path === '/api/emails/latest' && method === 'GET')) {
    const mailbox = url.searchParams.get('mailbox');
    if (!mailbox) return null; // 由业务处理器返回 400
    const access = await getMailboxAccess(db, request, options, { address: mailbox });
    if (access.exists && !access.allowed) return deny();
    return null;
  }

  // 批量详情：过滤掉不属于自己的 id
  if (path === '/api/emails/batch' && method === 'GET') {
    const ids = String(url.searchParams.get('ids') || '').split(',').map(s => parseInt(s, 10)).filter(n => n > 0).slice(0, 50);
    const allowed = [];
    for (const id of ids) {
      const access = await getMessageAccess(db, request, options, id);
      if (access.allowed) allowed.push(id);
    }
    url.searchParams.set('ids', allowed.join(','));
    return null;
  }

  // 单封邮件：详情 / 下载 / 删除
  if (path.startsWith('/api/email/')) {
    const id = path.split('/')[3];
    if (!/^\d+$/.test(String(id || ''))) return null;
    const access = await getMessageAccess(db, request, options, id);
    if (access.exists && !access.allowed) return deny();
    return null;
  }

  // 发件记录列表 / 发信：from 必须是自己的邮箱
  if (path === '/api/sent' && method === 'GET') {
    const from = url.searchParams.get('from') || url.searchParams.get('mailbox') || '';
    if (!from) return null;
    const access = await getMailboxAccess(db, request, options, { address: from });
    if (!access.allowed) return deny();
    return null;
  }

  if (path.startsWith('/api/sent/')) {
    const access = await getSentEmailAccess(db, request, options, path.split('/')[3], 'id');
    if (access.exists && !access.allowed) return deny();
    return null;
  }

  if ((path === '/api/send' || path === '/api/send/batch') && method === 'POST') {
    try {
      const body = await request.clone().json();
      const froms = Array.isArray(body) ? body.map(item => item?.from) : [body?.from];
      for (const from of froms) {
        if (!from) return errorResponse('缺少发件人 from', 400);
        const access = await getMailboxAccess(db, request, options, { address: from });
        if (!access.allowed) return errorResponse('只能使用自己的邮箱发信', 403);
      }
    } catch (_) { /* 交给业务处理器返回 400 */ }
    return null;
  }

  // 按 resend_id 查询 / 修改 / 取消
  if (path.startsWith('/api/send/')) {
    const access = await getSentEmailAccess(db, request, options, path.split('/')[3], 'resend_id');
    if (access.exists && !access.allowed) return deny();
    if (!access.exists) return deny();
    return null;
  }

  return null;
}

/**
 * 处理所有 API 请求
 * @param {Request} request - HTTP 请求
 * @param {object} db - 数据库连接
 * @param {Array<string>} mailDomains - 邮件域名列表
 * @param {object} options - 选项
 * @returns {Promise<Response>} HTTP 响应
 */
export async function handleApiRequest(request, db, mailDomains, options = {
  mockOnly: false,
  resendApiKey: '',
  adminName: '',
  r2: null,
  authPayload: null,
  mailboxOnly: false
}) {
  const url = new URL(request.url);
  const path = url.pathname;
  const isMock = !!options.mockOnly;
  const isMailboxOnly = !!options.mailboxOnly;

  // 邮箱用户只能访问特定的API端点和自己的数据
  if (isMailboxOnly) {
    const payload = getJwtPayload(request, options);
    const mailboxAddress = payload?.mailboxAddress;
    const mailboxId = payload?.mailboxId;
    
    // 允许的API端点
    const allowedPaths = ['/api/emails', '/api/email/', '/api/auth', '/api/quota', '/api/mailbox/password'];
    const isAllowedPath = allowedPaths.some(allowedPath => path.startsWith(allowedPath));
    
    if (!isAllowedPath) {
      return errorResponse('访问被拒绝', 403);
    }
    
    // 对于邮件相关API，限制只能访问自己的邮箱
    if (path === '/api/emails' && request.method === 'GET') {
      const requestedMailbox = url.searchParams.get('mailbox');
      if (requestedMailbox && requestedMailbox.toLowerCase() !== mailboxAddress?.toLowerCase()) {
        return errorResponse('只能访问自己的邮箱', 403);
      }
      // 如果没有指定邮箱，自动设置为用户自己的邮箱
      if (!requestedMailbox && mailboxAddress) {
        url.searchParams.set('mailbox', mailboxAddress);
      }
    }
    
    // 对于单个邮件操作，验证邮件是否属于该用户的邮箱
    if (path.startsWith('/api/email/') && mailboxId) {
      const emailId = path.split('/')[3];
      if (emailId && emailId !== 'batch') {
        try {
          const { results } = await db.prepare('SELECT mailbox_id FROM messages WHERE id = ? LIMIT 1').bind(emailId).all();
          if (!results || results.length === 0) {
            return errorResponse('邮件不存在', 404);
          }
          if (results[0].mailbox_id !== mailboxId) {
            return errorResponse('无权访问此邮件', 403);
          }
        } catch (e) {
          return errorResponse('验证失败', 500);
        }
      }
    }
  }

  // 统一的资源归属校验
  const accessDenied = await enforceResourceAccess(request, db, url, path, options);
  if (accessDenied) return accessDenied;

  // 依次尝试各个 API 处理器
  let response;

  // 生成邮箱只读分享链接
  if (path === '/api/mailboxes/share' && request.method === 'POST') {
    return handleShareCreate(request, db, options);
  }

  // 邮箱标签和备注
  response = await handleLabelsApi(request, db, url, path, options);
  if (response) return response;

  // 用户管理 API
  response = await handleUsersApi(request, db, url, path, options);
  if (response) return response;

  // 邮箱管理 API
  response = await handleMailboxesApi(request, db, mailDomains, url, path, options);
  if (response) return response;

  // 邮件 API
  response = await handleEmailsApi(request, db, url, path, options);
  if (response) return response;

  // 发送 API
  response = await handleSendApi(request, db, url, path, options);
  if (response) return response;

  return errorResponse('未找到 API 路径', 404);
}

export { handleUsersApi } from './users.js';
export { handleMailboxesApi } from './mailboxes.js';
export { handleEmailsApi } from './emails.js';
export { handleSendApi } from './send.js';
