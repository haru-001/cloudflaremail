/**
 * 域名授权
 *
 * - 管理员可以把整个根域名（如 example.com）授权给某个用户：
 *   该用户可在这个域名下创建任意地址（不占邮箱配额），并能看到 / 管理这个域名下的所有邮箱和邮件
 *   （包括 catch-all 收信时自动生成的地址）。
 * - 域名可以设为「私有」：私有域名只有被授权的用户（和管理员）能看到、能在上面创建邮箱；
 *   未设置的域名保持原来的「公开」行为，所有用户都能用。
 * @module db/domains
 */

let _tablesReady = false;

/** 建表（幂等）：首次请求时由 init.js 调用 */
export async function ensureDomainTables(db) {
  if (_tablesReady) return;
  await db.exec("CREATE TABLE IF NOT EXISTS user_domains (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, domain TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(user_id, domain), FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE);");
  await db.exec("CREATE TABLE IF NOT EXISTS domain_settings (domain TEXT PRIMARY KEY, is_private INTEGER NOT NULL DEFAULT 0, updated_at TEXT DEFAULT CURRENT_TIMESTAMP);");
  await db.exec("CREATE INDEX IF NOT EXISTS idx_user_domains_user ON user_domains(user_id);");
  await db.exec("CREATE INDEX IF NOT EXISTS idx_user_domains_domain ON user_domains(domain);");
  await db.exec("CREATE INDEX IF NOT EXISTS idx_mailboxes_domain ON mailboxes(domain);");
  _tablesReady = true;
}

export function normalizeDomain(domain) {
  return String(domain || '').trim().toLowerCase().replace(/^@/, '').replace(/\.$/, '');
}

/** 用户被授权的域名列表 */
export async function getUserDomains(db, userId) {
  const uid = Number(userId || 0);
  if (!uid) return [];
  try {
    const { results } = await db.prepare('SELECT domain FROM user_domains WHERE user_id = ? ORDER BY domain').bind(uid).all();
    return (results || []).map((row) => row.domain);
  } catch (_) {
    return [];
  }
}

/** 私有域名集合 */
export async function getPrivateDomains(db) {
  try {
    const { results } = await db.prepare('SELECT domain FROM domain_settings WHERE is_private = 1').all();
    return new Set((results || []).map((row) => row.domain));
  } catch (_) {
    return new Set();
  }
}

/**
 * 当前用户可用的域名：公开域名 + 被授权的域名；管理员全部可用
 * @param {string[]} allDomains - MAIL_DOMAIN 里配置的域名
 * @returns {Promise<{domains:string[], granted:string[]}>}
 */
export async function getAvailableDomains(db, allDomains, { userId = 0, isAdmin = false } = {}) {
  const list = (allDomains || []).map(normalizeDomain).filter(Boolean);
  if (isAdmin) return { domains: list, granted: [] };
  const [privateSet, granted] = await Promise.all([getPrivateDomains(db), getUserDomains(db, userId)]);
  const grantedSet = new Set(granted);
  return {
    domains: list.filter((d) => !privateSet.has(d) || grantedSet.has(d)),
    granted: list.filter((d) => grantedSet.has(d)),
  };
}

export async function setDomainPrivate(db, domain, isPrivate) {
  const d = normalizeDomain(domain);
  if (!d) throw new Error('域名无效');
  await db.prepare(
    `INSERT INTO domain_settings (domain, is_private, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(domain) DO UPDATE SET is_private = excluded.is_private, updated_at = CURRENT_TIMESTAMP`
  ).bind(d, isPrivate ? 1 : 0).run();
}

export async function grantDomainToUser(db, userId, domain) {
  const d = normalizeDomain(domain);
  if (!d || !Number(userId)) throw new Error('参数无效');
  await db.prepare('INSERT OR IGNORE INTO user_domains (user_id, domain) VALUES (?, ?)').bind(Number(userId), d).run();
}

export async function revokeDomainFromUser(db, userId, domain) {
  const d = normalizeDomain(domain);
  const r = await db.prepare('DELETE FROM user_domains WHERE user_id = ? AND domain = ?').bind(Number(userId), d).run();
  return (r?.meta?.changes || 0) > 0;
}

/** 管理员视图：每个域名的私有状态、被授权用户、邮箱数 */
export async function listDomainOverview(db, allDomains) {
  const list = (allDomains || []).map(normalizeDomain).filter(Boolean);
  const [privateSet, grantsRes, countsRes] = await Promise.all([
    getPrivateDomains(db),
    db.prepare('SELECT ud.domain, ud.user_id, u.username, ud.created_at FROM user_domains ud JOIN users u ON u.id = ud.user_id ORDER BY ud.domain, u.username').all(),
    db.prepare('SELECT domain, COUNT(1) AS c FROM mailboxes GROUP BY domain').all(),
  ]);
  const counts = new Map((countsRes?.results || []).map((row) => [row.domain, row.c]));
  const grants = new Map();
  for (const row of grantsRes?.results || []) {
    if (!grants.has(row.domain)) grants.set(row.domain, []);
    grants.get(row.domain).push({ user_id: row.user_id, username: row.username, created_at: row.created_at });
  }
  return list.map((domain) => ({
    domain,
    is_private: privateSet.has(domain),
    mailbox_count: counts.get(domain) || 0,
    users: grants.get(domain) || [],
  }));
}
