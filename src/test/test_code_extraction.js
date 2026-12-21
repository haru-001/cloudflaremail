/**
 * 验证码提取 + 邮件解析测试（移植自上游 V5.3.3 #75）
 * 运行：npm run test:code   （或 node src/test/test_code_extraction.js）
 */

const { extractVerificationCode, parseEmailBody } = await import(new URL('../email/parser.js', import.meta.url).href);

const BACKEND_CASES = [
  // 误报：转发邮件头部里的发件人地址 + 正文任意关键词
  {
    label: '转发头 From 地址 + Subject 含 Security',
    input: { subject: '', text: 'Forwarded message\nFrom: xxx888888@example.com\nSubject: Security alert for your account\n\nHello' },
    expected: '',
  },
  {
    label: 'From 地址 + encoded',
    input: { subject: '', text: 'From: xxx888888@example.com\nThis message is encoded in UTF-8' },
    expected: '',
  },
  {
    label: 'From 地址 + 中文「验证码」',
    input: { subject: '', text: 'From: xxx888888@example.com\n请勿泄露验证码给他人' },
    expected: '',
  },
  {
    label: 'From 地址 + Date 头 + login（日期不得当码）',
    input: { subject: '', text: 'From: xxx888888@example.com\nDate: 2026-10-29\n\nPlease login to continue' },
    expected: '',
  },
  {
    label: '正文含 URL 数字串',
    input: { subject: '', text: 'Verification link https://example.com/v/123456 expired' },
    expected: '',
  },

  // 常规场景
  { label: '中文验证码', input: { subject: '验证码', text: '您的验证码是 611407，5分钟内有效' }, expected: '611407' },
  { label: '英文 login code', input: { subject: '', text: 'Your login code is 908172' }, expected: '908172' },
  { label: '主题里的验证码', input: { subject: 'Your code 739513 expires soon', text: 'Hello' }, expected: '739513' },
  { label: '空邮件', input: { subject: '', text: '' }, expected: '' },
  {
    label: '转发邮件中同时含地址与真验证码',
    input: { subject: '', text: 'From: xxx888888@example.com\nSubject: Security alert\n\n您的验证码是 611407' },
    expected: '611407',
  },
];

// 真实邮件样式（参考 cloudflare_temp_email / 2FHey 的样例整理）
const REAL_WORLD_CASES = [
  // —— 应识别 ——
  ['中文：验证码是', { subject: '【某某】验证码', text: '您的验证码是 611407，5分钟内有效，请勿泄露。' }, '611407'],
  ['中文：码在前', { subject: '', text: '116352（动态验证码），请在10分钟内输入。' }, '116352'],
  ['中文：括号短信格式', { subject: '', text: '【阿里云】验证码482913，您正在登录，若非本人操作请忽略。' }, '482913'],
  ['中文：是您的验证码', { subject: '', text: '739513 是您的登录验证码，5 分钟内有效。' }, '739513'],
  ['中文：全角数字', { subject: '', text: '您的验证码：６１１４０７' }, '611407'],
  ['中文：请输入', { subject: '验证您的邮箱', text: '请在页面中输入 5821 完成邮箱验证。' }, '5821'],
  ['Steam 字母数字', { subject: 'Steam 账户验证', text: '您好，您的 Steam 令牌验证码为：9KX2P' }, '9KX2P'],
  ['Steam 英文', { subject: 'Your Steam account: Access from new computer', text: 'Here is the Steam Guard code you need to login to account:\n\nF4K7Q\n' }, 'F4K7Q'],
  ['Google G- 前缀', { subject: '', text: 'G-482913 is your Google verification code.' }, '482913'],
  ['ChatGPT 主题', { subject: 'Your ChatGPT code is 735102', text: 'Enter this temporary verification code to continue:' }, '735102'],
  ['GitHub 下一行', { subject: '[GitHub] Please verify your device', text: 'Verification code:\n\n482913\n\nIf you did not attempt to sign in, change your password.' }, '482913'],
  ['空格分组 591 204', { subject: 'Sign in to Slack', text: 'Enter this code to sign in\n 591 204 \nThis code expires in 10 minutes.' }, '591204'],
  ['短横分组 123-456', { subject: '', text: 'Your verification code is 123-456' }, '123456'],
  ['Apple', { subject: 'Verify your Apple Account email address', text: 'To verify your email address, enter this code in your browser.\n\n853214\n' }, '853214'],
  ['Microsoft', { subject: 'Microsoft account security code', text: 'Please use the following security code for the Microsoft account ab***@x.com.\n\nSecurity code: 4057\n' }, '4057'],
  ['Discord 只在 HTML', { subject: 'Verify your Discord email', html: '<table><tr><td><h2>Your code</h2></td></tr><tr><td><div style="font-size:32px">551920</div></td></tr></table><p>&copy; 2026 Discord</p>' }, '551920'],
  ['字母数字 ABC123 is your code', { subject: '', text: 'K9X4B2 is your verification code for Acme.' }, 'K9X4B2'],
  ['日文', { subject: '認証コード', text: 'あなたの認証コードは 284019 です。' }, '284019'],
  ['韩文', { subject: '', text: '인증번호 [736251] 를 입력해 주세요.' }, '736251'],
  ['OTP 后夹金额', { subject: '', text: 'OTP for payment of Rs 5000 is 482913. Do not share.' }, '482913'],
  ['纯文本里含 URL 和真码', { subject: 'Confirm your account', text: 'Your confirmation code: 307719\nOr click https://example.com/c/998877 to confirm.' }, '307719'],
  ['转发邮件', { subject: 'Fwd: Security alert', text: 'From: xxx888888@example.com\nDate: 2026-10-29\nSubject: Security alert\n\n您的验证码是 611407' }, '611407'],

  // —— 不应识别 ——
  ['优惠码', { subject: '双十二大促', text: 'Use code SAVE20 to get 20% off your order before 12/31.' }, ''],
  ['订单号', { subject: 'Your order has shipped', text: 'Order #12345678 has shipped. Tracking code: 1Z999AA10123456784' }, ''],
  ['金额', { subject: '账单提醒', text: '本期账单金额 1234.56 元，请于 2026-12-20 前还款。' }, ''],
  ['年份', { subject: 'Welcome', text: 'Welcome to Notion! © 2026 Notion Labs. Code of conduct applies.' }, ''],
  ['时间 + 电话', { subject: '预约确认', text: '您已预约 12月20日 14:30，客服电话 400-123-4567。' }, ''],
  ['邮编', { subject: '', text: 'Please enter your zip code 94105 to continue shopping.' }, ''],
  ['发件人地址里的数字', { subject: '', text: 'From: xxx888888@example.com\n请勿泄露验证码给他人' }, ''],
  ['链接里的数字', { subject: 'Verify your email', text: 'Click https://example.com/v/123456 to verify your email.' }, ''],
  ['礼品卡', { subject: 'You got a gift', text: 'Your gift card code is X7Y9Z2Q1, redeem it at checkout.' }, ''],
  ['新闻通讯', { subject: 'Weekly digest #4521', text: 'Top 10 stories this week. Read 3200 comments.' }, ''],

  // —— 2026-12 修复的误识别 ——
  ['4 位码恰好像年份', { subject: '', text: 'Your verification code is 2031' }, '2031'],
  ['中文 4 位码像年份', { subject: '验证码', text: '您的验证码是：1987，5分钟内有效' }, '1987'],
  ['PIN 4 位', { subject: '', text: 'Your PIN is 2019. Do not share it.' }, '2019'],
  ['纯文本只有「在浏览器查看」，码在 HTML', { subject: 'Verify your email', text: 'View this email in your browser.', html: '<p>Your verification code is</p><h1>482913</h1>' }, '482913'],
  ['码前带 #', { subject: '', text: 'Your verification code is #482913' }, '482913'],
  ['HTML 样式里的颜色值不当码', { subject: '', html: '<style>.a{color:#123456}</style><p>Your code is 739102</p>' }, '739102'],
  ['不应识别：验证码 + 年月', { subject: '', text: '请勿泄露验证码2026年12月起新规' }, ''],
  ['不应识别：验证码 + 点钟', { subject: '', text: '验证码 1230点前有效' }, ''],
  ['不应识别：促销码年份', { subject: '', text: 'Use promo code 2026 for 10% off' }, ''],
  ['不应识别：code 后跟日期', { subject: '', text: 'Your verification code expires on 2026-12-31.' }, ''],
]

let passed = 0;
let failed = 0;

function report(label, expected, actual) {
  if (expected === actual) {
    passed++;
    console.log(`✓ PASS  ${label}`);
  } else {
    failed++;
    console.log(`✗ FAIL  ${label}`);
    console.log(`        预期: ${JSON.stringify(expected)} | 实际: ${JSON.stringify(actual)}`);
  }
}

console.log('\n=== 后端 extractVerificationCode（src/email/parser.js）===\n');
for (const [label, input, expected] of REAL_WORLD_CASES) {
  report(label, expected, extractVerificationCode(input));
}
for (const c of BACKEND_CASES) {
  report(c.label, c.expected, extractVerificationCode(c.input));
}


// 解析器：GBK 编码正文 + RFC 2047 主题不乱码（postal-mime）
{
  const raw = 'From: a@b.c\r\nTo: x@y.z\r\nSubject: test\r\nContent-Type: multipart/alternative; boundary="b"\r\n\r\n--b\r\nContent-Type: text/plain; charset=gbk\r\nContent-Transfer-Encoding: base64\r\n\r\nxOO6ww==\r\n--b\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>hi</p>\r\n--b--\r\n';
  const parsed = await parseEmailBody(new TextEncoder().encode(raw).buffer);
  report('GBK 正文解析', '你好', parsed.text.trim());
  report('HTML 部分保留', '<p>hi</p>', parsed.html.trim());
}

console.log(`\n总计: ${passed} 通过, ${failed} 失败, ${passed + failed} 测试`);
if (failed > 0) process.exitCode = 1;