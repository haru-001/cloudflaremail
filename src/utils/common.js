/**
 * 通用工具函数模块
 * @module utils/common
 */

/**
 * 从邮件地址中提取纯邮箱地址
 * 处理各种格式如 "Name <email@domain.com>" 或 "<email@domain.com>"
 * @param {string} addr - 原始邮件地址字符串
 * @returns {string} 纯邮箱地址
 */
export function extractEmail(addr) {
  const s = String(addr || '').trim();
  const m = s.match(/<([^>]+)>/);
  if (m) return m[1].trim();
  return s.split(/\s/)[0] || s;
}

/**
 * 生成指定长度的随机ID
 * @param {number} length - ID长度，默认为8
 * @returns {string} 随机生成的ID字符串
 */
export function generateRandomId(length = 8) {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  // 长度限制在 1-32；使用 crypto 随机数，避免 Math.random 可预测
  const size = Math.max(1, Math.min(32, Math.floor(Number(length) || 8)));
  const bytes = new Uint8Array(size);
  crypto.getRandomValues(bytes);
  let result = '';
  for (let i = 0; i < size; i++) {
    result += chars.charAt(bytes[i] % chars.length);
  }
  return result;
}

/**
 * 验证邮箱地址格式
 * @param {string} email - 邮箱地址
 * @returns {boolean} 是否为有效的邮箱格式
 */
export function isValidEmail(email) {
  if (!email || typeof email !== 'string') return false;
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(email.trim());
}

/**
 * 计算文本的SHA-256哈希值并返回十六进制字符串
 * @param {string} text - 需要计算哈希的文本内容
 * @returns {Promise<string>} 十六进制格式的SHA-256哈希值
 */
export async function sha256Hex(text) {
  const enc = new TextEncoder();
  const data = enc.encode(String(text || ''));
  const digest = await crypto.subtle.digest('SHA-256', data);
  const bytes = new Uint8Array(digest);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

// ==================== 密码哈希（PBKDF2，兼容旧版 SHA-256） ====================

const PBKDF2_PREFIX = 'pbkdf2:sha256:';
// Cloudflare Workers 的 WebCrypto 对 PBKDF2 迭代次数上限为 100000
const PBKDF2_ITERATIONS = 100000;

function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function pbkdf2Bits(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(password || '')), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, key, 256);
  return new Uint8Array(bits);
}

/** 常量时间比较，避免时序侧信道 */
export function timingSafeEqual(a, b) {
  const x = String(a ?? '');
  const y = String(b ?? '');
  let diff = x.length ^ y.length;
  const len = Math.max(x.length, y.length);
  for (let i = 0; i < len; i++) diff |= (x.charCodeAt(i) || 0) ^ (y.charCodeAt(i) || 0);
  return diff === 0;
}

/**
 * 生成带盐密码哈希，格式：pbkdf2:sha256:{iterations}:{salt_b64}:{hash_b64}
 * 仍存放在原 password_hash 字段中，无需改表结构
 */
export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2Bits(password, salt, PBKDF2_ITERATIONS);
  return `${PBKDF2_PREFIX}${PBKDF2_ITERATIONS}:${bytesToBase64(salt)}:${bytesToBase64(hash)}`;
}

/** 是否为旧版无盐 SHA-256 哈希（登录成功后可自动升级） */
export function isLegacyPasswordHash(hashed) {
  return !!hashed && !String(hashed).startsWith(PBKDF2_PREFIX);
}

/**
 * 验证原始密码与哈希密码是否匹配（同时支持 PBKDF2 与旧版 SHA-256）
 * @param {string} rawPassword - 原始明文密码
 * @param {string} hashed - 已哈希的密码
 * @returns {Promise<boolean>} 验证结果，true表示密码匹配
 */
export async function verifyPassword(rawPassword, hashed) {
  if (!hashed) return false;
  try {
    const stored = String(hashed);
    if (stored.startsWith(PBKDF2_PREFIX)) {
      const [iterStr, saltB64, hashB64] = stored.slice(PBKDF2_PREFIX.length).split(':');
      const iterations = Number(iterStr) || PBKDF2_ITERATIONS;
      const computed = await pbkdf2Bits(rawPassword, base64ToBytes(saltB64), iterations);
      return timingSafeEqual(bytesToBase64(computed), hashB64);
    }
    const hex = (await sha256Hex(rawPassword)).toLowerCase();
    return timingSafeEqual(hex, stored.toLowerCase());
  } catch (_) {
    return false;
  }
}
