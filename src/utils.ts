import { Logger } from 'koishi'
import { DEFAULT_KOISHI_PORT, LOGGER_NAME, MAX_MESSAGE_LENGTH } from './constants'

export const logger = new Logger(LOGGER_NAME)

export interface Identity {
  platform: string
  userId: string
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

let debugLevelRaised = false

/**
 * 打开「调试」开关后，只把插件自己的 logger 级别提到 debug（3），不影响其他插件与 Koishi 全局等级。
 * 只抬高、不压低：关闭时恢复默认行为，避免覆盖用户在控制台设置过的级别。
 */
export function raiseDebugLevel(enabled: boolean): void {
  if (!enabled || debugLevelRaised) return
  debugLevelRaised = true
  if (logger.level < 3) logger.level = 3
}

export function debugLog(enabled: boolean, scope: string, message: string): void {
  // 调试开关打开时 raiseDebugLevel 已把本插件 logger 提到 debug；关闭时这里不输出
  if (enabled) logger.debug(`[${scope}] ${message}`)
}

/** 给常见失败补充下一步动作，避免用户只看到原始错误 */
export function describeFailure(message: string): string {
  const text = message.trim()
  if (/部分通知发送失败.*Koishi|未找到名为 \[Koishi\]/i.test(text)) {
    return `${text}
AUTO-MAS 的 Koishi 推送通道未启动。修改推送设置后需要重启一次 AUTO-MAS。`
  }
  if (/无法连接 AUTO-MAS|请求超时/.test(text)) {
    return `${text}
请确认 AUTO-MAS 正在运行，且配置的 baseUrl 可达。`
  }
  if (/平台机器人未连接|连接已断开|connection has closed|websocket.*closed|ECONNRESET/i.test(text)) {
    return `${text}
请检查 OneBot/NapCat 与 QQ 是否在线，重连后再试。`
  }
  return text
}

export function truncate(value: string, max = MAX_MESSAGE_LENGTH): string {
  if (value.length <= max) return value
  return `${value.slice(0, max - 1)}…`
}

export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.round(parsed)))
}

export function normalizeBaseUrl(value: string): string {
  let url = String(value ?? '').trim()
  if (!url) return 'http://127.0.0.1:36163'
  if (!/^https?:\/\//i.test(url)) url = `http://${url}`
  return url.replace(/\/+$/, '')
}

export function normalizeListenPath(value: string): string {
  let path = String(value ?? '').trim()
  if (!path) return '/AUTO_MAS'
  if (!path.startsWith('/')) path = `/${path}`
  return path.replace(/\/+$/, '') || '/'
}

/** 解析 `平台:用户ID`；用户 ID 里出现冒号时按第一个冒号切分 */
export function parseIdentity(value: string): Identity | undefined {
  const text = String(value ?? '').trim()
  const index = text.indexOf(':')
  if (index <= 0) return undefined
  const platform = text.slice(0, index).trim()
  const userId = text.slice(index + 1).trim()
  if (!platform || !userId) return undefined
  return { platform, userId }
}

export function formatDate(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** 推断 AUTO-MAS 应该填写的推送地址：复用 Koishi 服务时默认 5140 */
export function expectedPushAddress(config: {
  listenMode: string
  listenPath: string
  host: string
  port: number
}): string {
  const port = config.listenMode === 'standalone' ? config.port : DEFAULT_KOISHI_PORT
  const host = config.listenMode === 'standalone'
    ? (config.host === '0.0.0.0' ? '127.0.0.1' : config.host)
    : '127.0.0.1'
  return `ws://${host}:${port}${config.listenPath}`
}

const HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  apos: "'",
  copy: '©',
  gt: '>',
  hellip: '…',
  lt: '<',
  mdash: '—',
  middot: '·',
  nbsp: ' ',
  ndash: '–',
  quot: '"',
  reg: '®',
}

export function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (raw, code: string) => {
    const lower = code.toLowerCase()
    if (lower.startsWith('#x')) return fromCodePoint(Number.parseInt(lower.slice(2), 16), raw)
    if (lower.startsWith('#')) return fromCodePoint(Number.parseInt(lower.slice(1), 10), raw)
    return HTML_ENTITIES[lower] ?? raw
  })
}

function fromCodePoint(point: number, fallback: string): string {
  if (!Number.isInteger(point) || point <= 0 || point > 0x10ffff) return fallback
  try {
    return String.fromCodePoint(point)
  } catch {
    return fallback
  }
}

export interface HtmlImageRef {
  src: string
  alt: string
}

/** 取出 HTML 里的图片地址；AUTO-MAS 的六星喜报正文就是一张图，需要单独处理 */
export function extractHtmlImages(input: string): HtmlImageRef[] {
  const images: HtmlImageRef[] = []
  const pattern = /<img\b[^>]*>/gi
  const source = input.replace(/<!--[\s\S]*?-->/g, '')
  let match: RegExpExecArray | null
  while ((match = pattern.exec(source)) !== null) {
    const src = readAttribute(match[0], 'src')
    if (!src) continue
    images.push({ src, alt: readAttribute(match[0], 'alt') })
  }
  return images
}

function readAttribute(tag: string, name: 'src' | 'alt'): string {
  const pattern = name === 'src'
    ? /\bsrc\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i
    : /\balt\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i
  const match = pattern.exec(tag)
  return decodeHtmlEntities(match?.[2] ?? match?.[3] ?? match?.[4] ?? '').trim()
}

/**
 * AUTO-MAS 的 HTML 正文转纯文本，保留换行、表格分隔与图片替代文字。
 * 图片地址不能当正文，但 alt 是唯一的文字线索（六星喜报的整页模板只带一张图）。
 */
export function htmlToText(input: string): string {
  const stripped = input
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<img\b[^>]*>/gi, (tag) => {
      const alt = readAttribute(tag, 'alt')
      return alt ? `\n${alt}\n` : ''
    })
    .replace(/<\/(p|div|tr|h[1-6]|li|table|section|article|blockquote|body|html)>/gi, '\n')
    .replace(/<\/t[dh]>/gi, '\t')
    .replace(/<[^>]+>/g, '')
  return decodeHtmlEntities(stripped)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Markdown 正文转纯文本；图片只保留替代文字，链接只保留标题 */
export function markdownToText(input: string): string {
  return input
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_raw, alt: string) => alt)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`{1,3}([^`]+)`{1,3}/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(\*|_)(.+?)\1/g, '$2')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/^\s{0,3}[-*+]\s+/gm, '· ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** 去掉正文里的内部图片地址，避免把 notify-image:// 当成文字发给用户 */
export function stripImageReferences(input: string): string {
  return input
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_raw, alt: string) => alt)
    .replace(/notify-image:\/\/[^\s)>\]]*/gi, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
