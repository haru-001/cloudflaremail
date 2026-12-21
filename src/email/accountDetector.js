/**
 * 账号信息识别：判断一封邮件是否像「包含账号信息、删了可能找不回」的邮件。
 * 用于批量清理前提醒用户，例如：初始密码 / 用户名、API Key、恢复码、注册成功、付款收据。
 * 纯规则，不调用 AI；宁可多提醒，也不要漏掉。
 * 收信时用完整正文算一次存进 messages.account_hint；旧邮件没有这个值时，清理时用主题 + 摘要现算。
 * @module email/accountDetector
 */

// 顺序即优先级：越靠前越重要，命中第一条就返回它的说明
const RULES = [
  {
    reason: '恢复码 / 助记词',
    re: /(recovery|backup)\s{0,3}codes?|恢复码|备用码|备份码|救援码|助记词|seed\s{0,3}phrase|mnemonic|private\s{0,3}key|私钥/i,
  },
  {
    reason: '密码',
    re: /(?:temporary|initial|default|new|your|login|account)\s{0,3}password\s{0,3}(?:is|:|：)|password\s{0,3}[:：]\s*\S|初始密码|临时密码|登录密码\s*[:：为是]|密码\s*[:：]\s*\S|密码(?:为|是)\s*\S|パスワード\s*[:：]|비밀번호\s*[:：]/i,
  },
  {
    reason: 'API Key / 密钥',
    re: /\bapi[\s_-]{0,2}(?:key|token|secret)\b|\bsecret[\s_-]{0,2}key\b|\baccess[\s_-]{0,2}(?:key|token)\b|\bclient[\s_-]{0,2}secret\b|personal\s{0,3}access\s{0,3}token|密钥|访问令牌|\bsk-[A-Za-z0-9_-]{16,}/i,
  },
  {
    reason: '账号 / 用户名',
    re: /(?:user\s{0,2}name|login\s{0,2}(?:id|name)|account\s{0,2}(?:id|number|name)|member\s{0,2}id)\s{0,3}[:：]\s*\S|(?:用户名|账号|帳號|账户|帳戶|登录名|登入名|会员号|會員號)\s*[:：]\s*\S/i,
  },
  {
    reason: '注册 / 开通成功',
    re: /(?:account|registration)\s{0,3}(?:has\s{0,3}been\s{0,3})?(?:created|activated|confirmed|approved)|welcome\s{1,3}to\b|thanks?\s{1,3}(?:you\s{1,3})?for\s{1,3}(?:signing\s{0,3}up|registering|joining)|注册成功|註冊成功|开通成功|開通成功|账号已开通|账户已激活|欢迎加入|欢迎使用|歡迎使用|ようこそ|가입을\s{0,3}환영/i,
  },
  {
    reason: '密码重置 / 安全提醒',
    re: /reset\s{1,3}(?:your\s{1,3})?password|password\s{1,3}(?:has\s{1,3}been\s{1,3})?(?:changed|reset|updated)|new\s{1,3}(?:sign[\s-]?in|login|device)|重置密码|密码已(?:修改|更改|重置)|新设备登录|異地登入|异地登录/i,
  },
  {
    reason: '付款 / 订阅 / 收据',
    re: /\b(?:receipt|invoice|payment\s{1,3}(?:received|confirmation|successful)|subscription\s{1,3}(?:confirmed|activated|renewed)|order\s{1,3}confirmation|your\s{1,3}order)\b|收据|發票|发票|账单|帳單|付款成功|支付成功|订阅成功|續訂|续订|订单确认|訂單確認/i,
  },
];

const MAX_TEXT = 20000;

/**
 * @param {{subject?:string, text?:string, preview?:string, sender?:string}} mail
 * @returns {string} 命中的说明（例如「密码」），没有命中返回空字符串
 */
export function detectAccountInfo({ subject = '', text = '', preview = '' } = {}) {
  const body = String(text || preview || '').slice(0, MAX_TEXT);
  const haystack = `${String(subject || '').slice(0, 1000)}\n${body}`
    // 链接和邮箱地址里的 token / key 字样不算
    .replace(/\bhttps?:\/\/[^\s<>"']+/gi, ' ');
  if (!haystack.trim()) return '';
  for (const rule of RULES) {
    if (rule.re.test(haystack)) return rule.reason;
  }
  return '';
}
