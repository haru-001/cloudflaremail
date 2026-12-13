import {
  BookOpen,
  Check,
  ChevronDown,
  CircleHelp,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Play,
  ShieldAlert,
  Sparkles,
} from "lucide-react"
import { useMemo, useState } from "react"
import { toast } from "sonner"

import { AppShell } from "@/components/app-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useAppState } from "@/lib/app-state"
import { copyText } from "@/lib/utils"

type Lang = "curl" | "python" | "javascript"

type Param = { name: string; label: string; placeholder?: string; required?: boolean; defaultValue?: string; hint?: string }

type Endpoint = {
  id: string
  title: string
  method: "GET" | "POST"
  path: string
  summary: string
  /** 新手提示：什么时候用 */
  when: string
  params: Param[]
  /** POST 请求体由参数拼出 */
  body?: (values: Record<string, string>) => Record<string, unknown>
  /** 试一试会产生真实数据（例如创建邮箱）时提示 */
  sideEffect?: string
  sample: string
}

function panel() {
  return "workspace-panel rounded-2xl border border-border shadow-[0_8px_30px_color-mix(in_oklab,var(--color-foreground)_6%,transparent)]"
}

function buildQuery(endpoint: Endpoint, values: Record<string, string>) {
  if (endpoint.method !== "GET") return ""
  const params = new URLSearchParams()
  for (const param of endpoint.params) {
    const value = (values[param.name] ?? "").trim()
    if (value) params.set(param.name, value)
  }
  const text = params.toString()
  return text ? `?${text}` : ""
}

function buildBody(endpoint: Endpoint, values: Record<string, string>) {
  return endpoint.body ? JSON.stringify(endpoint.body(values)) : ""
}

function codeFor(lang: Lang, endpoint: Endpoint, values: Record<string, string>, base: string, token: string) {
  const url = `${base}${endpoint.path}${buildQuery(endpoint, values)}`
  const body = buildBody(endpoint, values)
  const tk = token || "你的ADMIN_TOKEN"
  if (lang === "curl") {
    const lines = [`curl -s${endpoint.method === "POST" ? " -X POST" : ""} "${url}" \\`, `  -H "Authorization: Bearer ${tk}"`]
    if (body) {
      lines[lines.length - 1] += " \\"
      lines.push(`  -H "Content-Type: application/json" \\`, `  -d '${body}'`)
    }
    return lines.join("\n")
  }
  if (lang === "python") {
    return [
      "import requests",
      "",
      `BASE = "${base}"`,
      `HEADERS = {"Authorization": "Bearer ${tk}"}`,
      "",
      endpoint.method === "POST"
        ? `resp = requests.post(BASE + "${endpoint.path}", headers=HEADERS, json=${body || "{}"})`
        : `resp = requests.get(BASE + "${endpoint.path}${buildQuery(endpoint, values)}", headers=HEADERS)`,
      "print(resp.json())",
    ].join("\n")
  }
  return [
    `const BASE = "${base}"`,
    `const resp = await fetch(BASE + "${endpoint.path}${buildQuery(endpoint, values)}", {`,
    `  method: "${endpoint.method}",`,
    `  headers: { Authorization: "Bearer ${tk}"${body ? ', "Content-Type": "application/json"' : ""} },`,
    ...(body ? [`  body: JSON.stringify(${body}),`] : []),
    "})",
    "console.log(await resp.json())",
  ].join("\n")
}

/** 简单的 JSON 着色：键、字符串、数字、布尔，验证码字段额外高亮 */
function JsonView({ text }: { text: string }) {
  const html = useMemo(() => {
    const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    return escaped.replace(
      /("(\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g,
      (match) => {
        if (/^"/.test(match)) {
          if (/:$/.test(match)) {
            const special = /"(code|verification_code|email)"/.test(match)
            return `<span class="${special ? "text-emerald-600 dark:text-emerald-400 font-semibold" : "text-sky-700 dark:text-sky-300"}">${match}</span>`
          }
          return `<span class="text-amber-700 dark:text-amber-300">${match}</span>`
        }
        if (/true|false/.test(match)) return `<span class="text-violet-600 dark:text-violet-300">${match}</span>`
        if (/null/.test(match)) return `<span class="text-muted-foreground">${match}</span>`
        return `<span class="text-rose-600 dark:text-rose-300">${match}</span>`
      },
    )
  }, [text])
  return (
    <pre
      className="max-h-[360px] overflow-auto whitespace-pre-wrap break-all rounded-xl bg-muted/60 p-3 font-mono text-[12px] leading-5 text-foreground"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}

function CopyButton({ text, label = "复制" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false)
  return (
    <Button
      variant="ghost"
      size="sm"
      className="h-7 shrink-0 rounded-lg px-2 text-xs"
      onClick={() => {
        void copyText(text)
          .then(() => {
            setDone(true)
            window.setTimeout(() => setDone(false), 1500)
          })
          .catch(() => toast.error("复制失败"))
      }}
    >
      {done ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
      {done ? "已复制" : label}
    </Button>
  )
}

function EndpointCard({
  endpoint,
  base,
  token,
  defaults,
  open,
  onToggle,
}: {
  endpoint: Endpoint
  base: string
  token: string
  defaults: Record<string, string>
  open: boolean
  onToggle: () => void
}) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(endpoint.params.map((param) => [param.name, defaults[param.name] ?? param.defaultValue ?? ""])),
  )
  const [lang, setLang] = useState<Lang>("curl")
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<{ status: number; ms: number; text: string } | null>(null)
  const code = codeFor(lang, endpoint, values, base, token)
  const missing = endpoint.params.filter((param) => param.required && !(values[param.name] ?? "").trim())

  const run = async () => {
    if (missing.length) {
      toast.error(`请先填写：${missing.map((param) => param.label).join("、")}`)
      return
    }
    setRunning(true)
    const started = performance.now()
    try {
      const body = buildBody(endpoint, values)
      const resp = await fetch(`${endpoint.path}${buildQuery(endpoint, values)}`, {
        method: endpoint.method,
        credentials: "include",
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body || undefined,
      })
      const raw = await resp.text()
      let text = raw
      try {
        text = JSON.stringify(JSON.parse(raw), null, 2)
      } catch {
        // 非 JSON（例如错误文字）原样显示
      }
      setResult({ status: resp.status, ms: Math.round(performance.now() - started), text })
    } catch (error) {
      setResult({ status: 0, ms: Math.round(performance.now() - started), text: String(error) })
    } finally {
      setRunning(false)
    }
  }

  return (
    <section id={endpoint.id} className={`${panel()} scroll-mt-4 overflow-hidden`}>
      <button type="button" onClick={onToggle} className="flex w-full items-center gap-3 px-4 py-3.5 text-left md:px-5">
        <span
          className={`shrink-0 rounded-md px-2 py-0.5 font-mono text-[11px] font-bold ${
            endpoint.method === "GET" ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : "bg-sky-500/12 text-sky-700 dark:text-sky-300"
          }`}
        >
          {endpoint.method}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-foreground">{endpoint.title}</span>
          <span className="block truncate font-mono text-xs text-muted-foreground">{endpoint.path}</span>
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition ${open ? "rotate-180" : ""}`} />
      </button>

      {open ? (
        <div className="grid gap-4 border-t border-border px-4 py-4 md:px-5">
          <div className="grid gap-1.5 text-sm leading-6 text-foreground/85">
            <p>{endpoint.summary}</p>
            <p className="flex gap-1.5 text-xs text-muted-foreground">
              <CircleHelp className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{endpoint.when}</span>
            </p>
          </div>

          {endpoint.params.length ? (
            <div className="grid gap-2">
              <div className="text-xs font-medium text-muted-foreground">参数（改这里，下面的示例代码会跟着变）</div>
              <div className="grid gap-2 sm:grid-cols-2">
                {endpoint.params.map((param) => (
                  <label key={param.name} className="grid gap-1">
                    <span className="flex items-center gap-1.5 text-xs">
                      <code className="rounded bg-muted px-1 font-mono text-[11px] text-foreground">{param.name}</code>
                      <span className="text-muted-foreground">{param.label}</span>
                      {param.required ? <span className="text-rose-500">*</span> : null}
                    </span>
                    <Input
                      value={values[param.name] ?? ""}
                      onChange={(event) => setValues((current) => ({ ...current, [param.name]: event.target.value }))}
                      placeholder={param.placeholder}
                      className="h-9 rounded-lg font-mono text-xs"
                    />
                    {param.hint ? <span className="text-[11px] leading-4 text-muted-foreground">{param.hint}</span> : null}
                  </label>
                ))}
              </div>
            </div>
          ) : null}

          <div className="overflow-hidden rounded-xl border border-border">
            <div className="flex items-center gap-1 border-b border-border bg-muted/40 px-2 py-1.5">
              {(["curl", "python", "javascript"] as Lang[]).map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setLang(item)}
                  className={`rounded-md px-2.5 py-1 text-xs transition ${
                    lang === item ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {item === "curl" ? "命令行 curl" : item === "python" ? "Python" : "JavaScript"}
                </button>
              ))}
              <span className="flex-1" />
              <CopyButton text={code} label="复制代码" />
            </div>
            <pre className="overflow-x-auto whitespace-pre p-3 font-mono text-[12px] leading-5 text-foreground">{code}</pre>
          </div>

          <div className="grid gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" className="rounded-lg" onClick={() => void run()} disabled={running}>
                {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                试一试（用当前登录状态）
              </Button>
              {endpoint.sideEffect ? <span className="text-[11px] text-amber-600 dark:text-amber-400">{endpoint.sideEffect}</span> : null}
              {result ? (
                <span className="ml-auto flex items-center gap-2 text-xs">
                  <span
                    className={`rounded-md px-1.5 py-0.5 font-mono font-semibold ${
                      result.status >= 200 && result.status < 300 ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : "bg-rose-500/12 text-rose-700 dark:text-rose-300"
                    }`}
                  >
                    {result.status || "网络错误"}
                  </span>
                  <span className="text-muted-foreground">{result.ms} ms</span>
                  <CopyButton text={result.text} label="复制结果" />
                </span>
              ) : null}
            </div>
            {result ? (
              <JsonView text={result.text} />
            ) : (
              <div className="grid gap-1">
                <div className="text-[11px] text-muted-foreground">返回示例：</div>
                <JsonView text={endpoint.sample} />
              </div>
            )}
          </div>
        </div>
      ) : null}
    </section>
  )
}

export function ApiDocsPage() {
  const { currentMailbox, domains, session } = useAppState()
  const base = typeof window !== "undefined" ? window.location.origin : "https://mail.example.com"
  const [token, setToken] = useState("")
  const [showToken, setShowToken] = useState(false)
  const [openId, setOpenId] = useState<string>("generate")
  const domain = domains[0] ?? "example.com"
  const mailbox = currentMailbox || `demo@${domain}`

  const endpoints: Endpoint[] = useMemo(
    () => [
      {
        id: "generate",
        title: "① 生成一个随机邮箱",
        method: "GET",
        path: "/api/generate",
        summary: "随机生成一个新邮箱地址，马上就能收信。",
        when: "注册网站前先调用它拿一个地址，把返回的 email 填到注册表单里。",
        params: [
          { name: "length", label: "名字长度", defaultValue: "6", hint: "1 ~ 32，越短越好记，太短可能重名" },
          { name: "domain", label: "域名", defaultValue: domain, hint: `可选：${domains.join("、") || domain}` },
          { name: "expiresIn", label: "有效期（秒）", placeholder: "留空 = 永久", hint: "例如 3600 = 1 小时后自动删除" },
        ],
        sideEffect: "试一试会真的创建一个邮箱",
        sample: JSON.stringify({ email: `k3x9a@${domain}`, expires: null }, null, 2),
      },
      {
        id: "create",
        title: "① 创建指定名字的邮箱",
        method: "POST",
        path: "/api/create",
        summary: "自己指定 @ 前面的名字，比如 hello@你的域名。",
        when: "需要一个好记、固定的地址时用它；名字被占用会返回错误。",
        params: [
          { name: "local", label: "@ 前面的名字", required: true, placeholder: "hello" },
          { name: "domain", label: "域名", defaultValue: domain },
        ],
        body: (values) => ({ local: values.local || "hello", domain: values.domain || domain }),
        sideEffect: "试一试会真的创建一个邮箱",
        sample: JSON.stringify({ email: `hello@${domain}`, expires: null }, null, 2),
      },
      {
        id: "latest",
        title: "② 取最新验证码（最常用）",
        method: "GET",
        path: "/api/emails/latest",
        summary: "返回某个邮箱最新的一封邮件，code 字段就是识别出的验证码。",
        when: "提交注册后调用，带上 wait=25 会在服务器上最多等 25 秒，有新邮件立刻返回，脚本里不用自己写循环。",
        params: [
          { name: "mailbox", label: "邮箱地址", required: true, defaultValue: mailbox },
          { name: "since", label: "只要这个时间之后的", placeholder: "例如 1765600000", hint: "秒或毫秒时间戳；不填就取最新一封" },
          { name: "wait", label: "最多等待秒数", defaultValue: "0", hint: "0 ~ 25" },
          { name: "content", label: "是否要正文", defaultValue: "0", hint: "0 = 不要（更快），1 = 要" },
        ],
        sample: JSON.stringify(
          { found: true, code: "482913", email: { id: 105, sender: "GitHub <noreply@github.com>", subject: "[GitHub] Please verify your device", received_at: "2026-12-13 02:20:18" } },
          null,
          2,
        ),
      },
      {
        id: "list",
        title: "查看某个邮箱的邮件列表",
        method: "GET",
        path: "/api/emails",
        summary: "返回一个邮箱的邮件列表，每封都带 verification_code。",
        when: "想看一个邮箱收到的所有邮件时用。",
        params: [
          { name: "mailbox", label: "邮箱地址", required: true, defaultValue: mailbox },
          { name: "limit", label: "最多几封", defaultValue: "20", hint: "最多 50" },
        ],
        sample: JSON.stringify([{ id: 105, sender: "GitHub <noreply@github.com>", subject: "...", verification_code: "482913", received_at: "2026-12-13 02:20:18", is_read: 0 }], null, 2),
      },
      {
        id: "search",
        title: "在所有邮箱里搜索",
        method: "GET",
        path: "/api/emails/search",
        summary: "按主题、发件人、摘要、验证码、收件地址搜索名下所有邮箱。",
        when: "忘了用哪个邮箱注册的，搜网站名字就能找到。",
        params: [
          { name: "q", label: "关键词", required: true, placeholder: "github" },
          { name: "limit", label: "最多几封", defaultValue: "20" },
        ],
        sample: JSON.stringify([{ id: 105, subject: "[GitHub] Please verify your device", mailbox: `k3x9a@${domain}`, verification_code: "482913" }], null, 2),
      },
      {
        id: "domains",
        title: "查看可用域名",
        method: "GET",
        path: "/api/domains",
        summary: "返回可以用来创建邮箱的域名列表。",
        when: "不确定 domain 参数填什么时先调这个。",
        params: [],
        sample: JSON.stringify(domains.length ? domains : ["example.com"], null, 2),
      },
    ],
    [domain, domains, mailbox],
  )

  const pythonScript = `import time, requests

BASE = "${base}"
HEADERS = {"Authorization": "Bearer ${token || "你的ADMIN_TOKEN"}"}

# 1. 生成邮箱
email = requests.get(f"{BASE}/api/generate?length=6", headers=HEADERS).json()["email"]
print("邮箱：", email)

# 2. 记下时间，然后去网站用这个邮箱注册
since = int(time.time())
input("用上面的邮箱去注册，提交后按回车...")

# 3. 等验证码（服务器最多等 25 秒）
r = requests.get(f"{BASE}/api/emails/latest",
                 params={"mailbox": email, "since": since, "wait": 25, "content": 0},
                 headers=HEADERS).json()
print("验证码：", r["code"] if r["found"] else "还没收到，再运行一次第 3 步")`

  return (
    <AppShell currentRoute="/docs">
      <div className="flex h-full min-h-0 flex-col overflow-y-auto">
        <div className="mx-auto grid w-full max-w-4xl grid-cols-[minmax(0,1fr)] gap-4 p-3 md:p-5">
          <section className={`${panel()} p-5 md:p-6`}>
            <div className="flex items-start gap-3">
              <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-primary/12 text-primary">
                <BookOpen className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h1 className="text-xl font-semibold tracking-tight text-foreground">API 使用说明</h1>
                <p className="mt-1 text-sm leading-6 text-muted-foreground">
                  用代码自动生成邮箱、读取验证码。每个接口都能在本页直接「试一试」，看到真实返回的数据；示例代码已经填好你的地址，复制就能用。
                </p>
              </div>
            </div>

            <div className="mt-5 grid gap-3 md:grid-cols-3">
              {[
                { step: "1", title: "准备地址和令牌", text: "地址就是这个网站；令牌是部署时设置的 ADMIN_TOKEN。" },
                { step: "2", title: "生成邮箱", text: "调用「生成随机邮箱」，拿到 email，去网站注册。" },
                { step: "3", title: "取验证码", text: "调用「取最新验证码」，返回里的 code 就是验证码。" },
              ].map((item) => (
                <div key={item.step} className="rounded-xl border border-border bg-secondary/40 p-3">
                  <div className="flex items-center gap-2">
                    <span className="flex size-6 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">{item.step}</span>
                    <span className="text-sm font-medium text-foreground">{item.title}</span>
                  </div>
                  <p className="mt-1.5 text-xs leading-5 text-muted-foreground">{item.text}</p>
                </div>
              ))}
            </div>
          </section>

          <section className={`${panel()} grid gap-4 p-5`}>
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <KeyRound className="h-4 w-4 text-primary" />
              你的地址和令牌
            </div>
            <div className="grid gap-1.5">
              <div className="text-xs text-muted-foreground">接口地址（BASE）</div>
              <div className="flex items-center gap-2 rounded-xl border border-border bg-muted/40 py-1 pl-3 pr-1">
                <code className="min-w-0 flex-1 truncate font-mono text-sm text-foreground">{base}</code>
                <CopyButton text={base} />
              </div>
            </div>
            <div className="grid gap-1.5">
              <div className="text-xs text-muted-foreground">令牌（可选：填进来后，下面的示例代码会自动带上；只保存在这个页面里，刷新就清空）</div>
              <div className="relative">
                <Input
                  value={token}
                  onChange={(event) => setToken(event.target.value.trim())}
                  type={showToken ? "text" : "password"}
                  placeholder="粘贴 ADMIN_TOKEN"
                  className="h-10 rounded-xl pr-10 font-mono text-sm"
                  autoComplete="off"
                />
                <button
                  type="button"
                  onClick={() => setShowToken((value) => !value)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-muted-foreground hover:bg-muted"
                  aria-label={showToken ? "隐藏令牌" : "显示令牌"}
                >
                  {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
            <div className="flex gap-2 rounded-xl bg-amber-500/8 px-3 py-2.5 text-xs leading-5 text-amber-800 dark:text-amber-200">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                令牌在 Cloudflare 控制台 → Workers → 你的 Worker → 设置 → 变量和机密 里的 <code className="font-mono">ADMIN_TOKEN</code>。它等同于管理员密码，不要发给别人、不要写进公开仓库。
                {session?.role !== "admin" ? " 你当前不是管理员，脚本调用需要向管理员要令牌；本页的「试一试」不需要令牌。" : ""}
              </span>
            </div>
          </section>

          <div className="flex items-center gap-2 px-1 pt-1 text-sm font-semibold text-foreground">
            <Sparkles className="h-4 w-4 text-primary" />
            常用接口
          </div>
          {endpoints.map((endpoint) => (
            <EndpointCard
              key={endpoint.id}
              endpoint={endpoint}
              base={base}
              token={token}
              defaults={{}}
              open={openId === endpoint.id}
              onToggle={() => setOpenId((current) => (current === endpoint.id ? "" : endpoint.id))}
            />
          ))}

          <section className={`${panel()} overflow-hidden`}>
            <div className="flex items-center gap-2 border-b border-border px-5 py-3.5">
              <span className="text-sm font-semibold text-foreground">完整示例：注册时自动拿验证码（Python）</span>
              <span className="flex-1" />
              <CopyButton text={pythonScript} label="复制脚本" />
            </div>
            <pre className="overflow-x-auto whitespace-pre p-4 font-mono text-[12px] leading-5 text-foreground">{pythonScript}</pre>
            <div className="border-t border-border px-5 py-3 text-xs leading-5 text-muted-foreground">
              运行前先安装依赖：<code className="rounded bg-muted px-1 font-mono">pip install requests</code>，保存为 <code className="rounded bg-muted px-1 font-mono">mail.py</code> 后执行 <code className="rounded bg-muted px-1 font-mono">python mail.py</code>。
            </div>
          </section>

          <section className={`${panel()} p-5`}>
            <div className="text-sm font-semibold text-foreground">出错了怎么办</div>
            <div className="mt-3 grid gap-2 text-xs">
              {[
                ["401", "令牌不对或没带。检查请求头 Authorization: Bearer 后面是不是完整的 ADMIN_TOKEN，前后没有空格。"],
                ["403", "没有权限：邮箱不属于你，或者当前账号不能做这个操作。"],
                ["404", "地址写错，或者邮箱 / 邮件不存在。"],
                ["429", "请求太频繁（登录接口有限速），等一分钟再试。"],
                ["found: false", "还没收到邮件。确认邮箱地址拼写，或把 wait 设成 25 多等一会儿。"],
              ].map(([code, text]) => (
                <div key={code} className="flex gap-3 rounded-lg border border-border px-3 py-2">
                  <code className="w-24 shrink-0 font-mono font-semibold text-foreground">{code}</code>
                  <span className="leading-5 text-muted-foreground">{text}</span>
                </div>
              ))}
            </div>
          </section>
          <div className="h-20" />
        </div>
      </div>
    </AppShell>
  )
}
