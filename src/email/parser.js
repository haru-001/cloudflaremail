/**
 * 邮件解析模块
 * @module email/parser
 */

import PostalMime from 'postal-mime';

/**
 * 解析邮件正文，提取文本和 HTML 内容（移植自上游 V5.2：使用 postal-mime）
 * postal-mime 能正确处理各种字符集（GBK/Big5/ISO-2022-JP 等）、嵌套 multipart、RFC 2047 编码，
 * 解决原手写解析器的中文乱码和多段邮件正文丢失问题。解析失败时回退到原解析器。
 * @param {string|ArrayBuffer|Uint8Array} raw - 原始邮件内容（EML）；优先传 ArrayBuffer，字符集识别更准确
 * @returns {Promise<{text:string, html:string}>}
 */
export async function parseEmailBody(raw) {
  if (!raw) return { text: '', html: '' };
  try {
    const email = await PostalMime.parse(raw);
    const text = email.text || '';
    const html = email.html || '';
    if (text || html) return { text, html };
  } catch (e) {
    console.warn('postal-mime 解析失败，回退到内置解析器:', e?.message || e);
  }
  const rawText = typeof raw === 'string' ? raw : new TextDecoder().decode(raw);
  return parseEmailBodyLegacy(rawText);
}

/**
 * 原内置解析器（同步），作为 postal-mime 的兜底
 * @param {string} raw - 原始邮件内容
 * @returns {{text:string, html:string}}
 */
export function parseEmailBodyLegacy(raw) {
  if (!raw) return { text: '', html: '' };
  const { headers: topHeaders, body: topBody } = splitHeadersAndBody(raw);
  return parseEntity(topHeaders, topBody);
}

/**
 * 解析邮件实体内容，处理单体和多部分内容
 */
function parseEntity(headers, body) {
  const ctRaw = headers['content-type'] || '';
  const ct = ctRaw.toLowerCase();
  const transferEnc = (headers['content-transfer-encoding'] || '').toLowerCase();
  const boundary = getBoundary(ctRaw);

  if (!ct.startsWith('multipart/')) {
    const decoded = decodeBodyWithCharset(body, transferEnc, ct);
    const isHtml = ct.includes('text/html');
    const isText = ct.includes('text/plain') || !isHtml;
    if (!ct || ct === '') {
      const guessHtml = guessHtmlFromRaw(decoded || body || '');
      if (guessHtml) return { text: '', html: guessHtml };
    }
    return { text: isText ? decoded : '', html: isHtml ? decoded : '' };
  }

  let text = '';
  let html = '';
  if (boundary) {
    const parts = splitMultipart(body, boundary);
    for (const part of parts) {
      const { headers: ph, body: pb } = splitHeadersAndBody(part);
      const pct = (ph['content-type'] || '').toLowerCase();
      if (pct.startsWith('multipart/')) {
        const nested = parseEntity(ph, pb);
        if (!html && nested.html) html = nested.html;
        if (!text && nested.text) text = nested.text;
      } else if (pct.startsWith('message/rfc822')) {
        const nested = parseEmailBody(pb);
        if (!html && nested.html) html = nested.html;
        if (!text && nested.text) text = nested.text;
      } else if (pct.includes('rfc822-headers')) {
        continue;
      } else {
        const res = parseEntity(ph, pb);
        if (!html && res.html) html = res.html;
        if (!text && res.text) text = res.text;
      }
      if (text && html) break;
    }
  }

  if (!html) {
    html = guessHtmlFromRaw(body);
    if (!html && /<\w+[\s\S]*?>[\s\S]*<\/\w+>/.test(body || '')) {
      html = body;
    }
  }
  if (!html && text) {
    html = textToHtml(text);
  }
  return { text, html };
}

function splitHeadersAndBody(input) {
  const idx = input.indexOf('\r\n\r\n');
  const idx2 = idx === -1 ? input.indexOf('\n\n') : idx;
  const sep = idx !== -1 ? 4 : (idx2 !== -1 ? 2 : -1);
  if (sep === -1) return { headers: {}, body: input };
  const rawHeaders = input.slice(0, (idx !== -1 ? idx : idx2));
  const body = input.slice((idx !== -1 ? idx : idx2) + sep);
  return { headers: parseHeaders(rawHeaders), body };
}

function parseHeaders(rawHeaders) {
  const headers = {};
  const lines = rawHeaders.split(/\r?\n/);
  let lastKey = '';
  for (const line of lines) {
    if (/^\s/.test(line) && lastKey) {
      headers[lastKey] += ' ' + line.trim();
      continue;
    }
    const m = line.match(/^([^:]+):\s*(.*)$/);
    if (m) {
      lastKey = m[1].toLowerCase();
      headers[lastKey] = m[2];
    }
  }
  return headers;
}

function getBoundary(contentType) {
  if (!contentType) return '';
  const m = contentType.match(/boundary\s*=\s*"?([^";\r\n]+)"?/i);
  return m ? m[1].trim() : '';
}

function splitMultipart(body, boundary) {
  const delim = '--' + boundary;
  const endDelim = delim + '--';
  const lines = body.split(/\r?\n/);
  const parts = [];
  let current = [];
  let inPart = false;
  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (line.trim() === delim) {
      if (inPart && current.length) parts.push(current.join('\n'));
      current = [];
      inPart = true;
      continue;
    }
    if (line.trim() === endDelim) {
      if (inPart && current.length) parts.push(current.join('\n'));
      break;
    }
    if (inPart) current.push(rawLine);
  }
  return parts;
}

function decodeBody(body, transferEncoding) {
  if (!body) return '';
  const enc = transferEncoding.trim();
  if (enc === 'base64') {
    const cleaned = body.replace(/\s+/g, '');
    try {
      const bin = atob(cleaned);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      try {
        return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      } catch (_) {
        return bin;
      }
    } catch (_) {
      return body;
    }
  }
  if (enc === 'quoted-printable') {
    return decodeQuotedPrintable(body);
  }
  return body;
}

function decodeBodyWithCharset(body, transferEncoding, contentType) {
  const decodedRaw = decodeBody(body, transferEncoding);
  const m = /charset\s*=\s*"?([^";]+)/i.exec(contentType || '');
  const charset = (m && m[1] ? m[1].trim().toLowerCase() : '') || 'utf-8';
  if (!decodedRaw) return '';
  if (charset === 'utf-8' || charset === 'utf8' || charset === 'us-ascii') return decodedRaw;
  try {
    const bytes = new Uint8Array(decodedRaw.split('').map(c => c.charCodeAt(0)));
    return new TextDecoder(charset, { fatal: false }).decode(bytes);
  } catch (_) {
    return decodedRaw;
  }
}

function decodeQuotedPrintable(input) {
  let s = input.replace(/=\r?\n/g, '');
  const bytes = [];
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '=' && i + 2 < s.length) {
      const hex = s.substring(i + 1, i + 3);
      if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
        bytes.push(parseInt(hex, 16));
        i += 2;
        continue;
      }
    }
    bytes.push(ch.charCodeAt(0));
  }
  try {
    return new TextDecoder('utf-8', { fatal: false }).decode(new Uint8Array(bytes));
  } catch (_) {
    return s;
  }
}

function guessHtmlFromRaw(raw) {
  if (!raw) return '';
  const lower = raw.toLowerCase();
  let hs = lower.indexOf('<html');
  if (hs === -1) hs = lower.indexOf('<!doctype html');
  if (hs !== -1) {
    const he = lower.lastIndexOf('</html>');
    if (he !== -1) return raw.slice(hs, he + 7);
  }
  return '';
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c));
}

function textToHtml(text) {
  return `<div style="white-space:pre-wrap">${escapeHtml(text)}</div>`;
}

/**
 * 从邮件主题、文本和HTML中智能提取验证码（4-8位数字）
 * @param {object} params - 提取参数对象
 * @param {string} params.subject - 邮件主题
 * @param {string} params.text - 纯文本内容
 * @param {string} params.html - HTML内容
 * @returns {string} 提取的验证码，如果未找到返回空字符串
 */
export function extractVerificationCode({ subject = '', text = '', html = '' } = {}) {
  // 先剔除邮箱地址与 URL：转发邮件正文/头部里的 xxx888888@example.com、链接里的数字串
  // 只要落在关键词 80 字符内就会被当成验证码写库，而前端优先展示库里这个值，事后无法纠正
  const subjectText = stripNoise(String(subject || ''));
  const textBody = stripNoise(String(text || '')).replace(/\s+/g, ' ').trim();
  const htmlBody = stripNoise(stripHtml(html)).replace(/\s+/g, ' ').trim();

  const sources = {
    subject: subjectText,
    body: (textBody || htmlBody || '').trim()
  };

  const minLen = 4;
  const maxLen = 8;

  function normalizeDigits(s) {
    const digits = String(s || '').replace(/\D+/g, '');
    if (digits.length >= minLen && digits.length <= maxLen) return digits;
    return '';
  }

  const kw = '(?:verification|one[-\\s]?time|two[-\\s]?factor|2fa|security|auth|login|confirm|code|otp|验证码|校验码|驗證碼|確認碼|認證碼|認証コード|인증코드|코드)';
  const sepClass = "[\\u00A0\\s\\-–—_.·•∙‧'']";
  const codeChunk = `([0-9](?:${sepClass}?[0-9]){3,7})`;

  const subjectOrdereds = [
    new RegExp(`${kw}[^\n\r\d]{0,20}(?<!\\d)${codeChunk}(?!\\d)`, 'i'),
    new RegExp(`(?<!\\d)${codeChunk}(?!\\d)[^\n\r\d]{0,20}${kw}`, 'i'),
  ];
  for (const r of subjectOrdereds) {
    const m = sources.subject.match(r);
    if (m && m[1]) {
      const n = normalizeDigits(m[1]);
      if (n && !looksLikeDate(n)) return n;
    }
  }

  const bodyOrdereds = [
    new RegExp(`${kw}[\\s\\S]{0,30}?(?<!\\d)${codeChunk}(?!\\d)`, 'i'),
    new RegExp(`(?<!\\d)${codeChunk}(?!\\d)[\\s\\S]{0,30}?${kw}`, 'i'),
  ];
  for (const r of bodyOrdereds) {
    const m = sources.body.match(r);
    if (m && m[1]) {
      const n = normalizeDigits(m[1]);
      if (n && !looksLikeDate(n)) return n;
    }
  }

  const looseBodyOrdereds = [
    new RegExp(`${kw}[\\s\\S]{0,80}?(?<!\\d)${codeChunk}(?!\\d)`, 'i'),
    new RegExp(`(?<!\\d)${codeChunk}(?!\\d)[\\s\\S]{0,80}?${kw}`, 'i'),
  ];
  for (const r of looseBodyOrdereds) {
    const m = sources.body.match(r);
    if (m && m[1]) {
      const n = normalizeDigits(m[1]);
      if (n && !looksLikeDate(n) && !isLikelyNonVerificationCode(n, sources.body)) {
        return n;
      }
    }
  }

  return '';
}

/**
 * 剔除邮箱地址与 URL，避免其中的数字串被关键词规则误判成验证码
 * 先处理 URL（自身可能含 @），再处理邮箱
 * @param {string} s - 原始文本
 * @returns {string}
 */
function stripNoise(s) {
  return String(s || '')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\bwww\.\S+/gi, ' ')
    .replace(/[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, ' ');
}

function stripHtml(html) {
  const s = String(html || '');
  return s
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, n) => {
      try { return String.fromCharCode(parseInt(n, 10)); } catch (_) { return ' '; }
    })
    .replace(/&[a-z]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 判断是否为日期型数字串（如转发邮件头部的 Date: 2026-10-29 → 20261029）
 * 这类值常与 login/security/code 等关键词同处一个窗口内，不能当验证码
 * @param {string} digits - 纯数字串
 * @returns {boolean}
 */
function looksLikeDate(digits) {
  if (String(digits || '').length !== 8) return false;
  const y = parseInt(digits.slice(0, 4), 10);
  const mo = parseInt(digits.slice(4, 6), 10);
  const d = parseInt(digits.slice(6, 8), 10);
  return y >= 2000 && y <= 2099 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31;
}

function isLikelyNonVerificationCode(digits, context = '') {
  if (!digits) return true;

  const year = parseInt(digits, 10);
  if (digits.length === 4 && year >= 2000 && year <= 2099) {
    return true;
  }

  if (digits.length === 5) {
    const lowerContext = context.toLowerCase();
    if (lowerContext.includes('address') ||
      lowerContext.includes('street') ||
      lowerContext.includes('zip') ||
      lowerContext.includes('postal') ||
      /\b[a-z]{2,}\s+\d{5}\b/i.test(context)) {
      return true;
    }
  }

  const addressPattern = new RegExp(`\\b${digits}\\s+[A-Z][a-z]+(?:,|\\b)`, 'i');
  if (addressPattern.test(context)) {
    return true;
  }

  return false;
}