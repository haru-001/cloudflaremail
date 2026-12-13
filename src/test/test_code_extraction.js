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