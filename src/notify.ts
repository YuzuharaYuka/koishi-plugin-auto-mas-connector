import { h, type Bot, type Context, type Element } from 'koishi'
import type { Config, NotifyTarget } from './config'
import { NOTIFICATION_CATEGORIES, MAX_MESSAGE_LENGTH } from './constants'
import { renderNotificationImage } from './image'
import type { PushPayload } from './types'
import {
  debugLog,
  extractHtmlImages,
  getErrorMessage,
  htmlToText,
  logger,
  markdownToText,
  stripImageReferences,
} from './utils'

/** 通知图片：本地数据，或可直接交给平台下载的地址 */
export type NotificationImage = Buffer | string

export interface RenderedNotification {
  /** 用于分类、文本发送与状态展示的纯文本 */
  text: string
  /** 图片推送或内嵌图片；文本渲染失败时为空 */
  image?: NotificationImage
  /** 图片来自推送内容本身，不需要再按文本绘制 */
  sourceImage?: boolean
}

export interface RenderOutcome {
  notification?: RenderedNotification
  /** 没有生成通知内容时的原因，用于日志与状态展示 */
  reason?: string
}

export interface RenderOptions {
  sendImages: boolean
  notifyImage: boolean
  imageWidth: number
  debug: boolean
}

export type TestKind = 'default' | 'sixstar'

export interface PushRecord {
  at: number
  msgtype: string
  size: number
  categories: string[]
  outcome: 'sent' | 'dropped'
  reason?: string
  targets: string[]
  failures: string[]
}

export interface NotifyReport {
  enabled: boolean
  enabledCategories: string[]
  /** 配置表里没有列出的类别，这些类别的推送会被丢弃 */
  missingCategories: string[]
  targets: Array<{ label: string; events: string[]; keywords: string }>
  received: number
  sent: number
  dropped: number
  last?: PushRecord
}

interface DeliverResult {
  label: string
  ok: boolean
  error?: string
  mode?: string
}

const WARN_INTERVAL = 5 * 60_000

/** AUTO-MAS 的六星喜报固定正文，用于本地样例 */
const SIX_STAR_SAMPLE: PushPayload = {
  msgtype: 'html',
  message: '<h2>喜报: 账号 测试账号 公招出六星啦！</h2><p>好羡慕~</p><p>AUTO-MAS 敬上</p>',
}

/**
 * 按 AUTO-MAS 的 msgtype 渲染通知：text / html / markdown / picture。
 * AUTO-MAS 5.7 起六星喜报会以整页 HTML 或 HTML 片段推送，正文可能只有一张图，
 * 这里必须先取图片再退回文字，否则整条通知会被当成空内容丢掉。
 */
export async function renderPayload(payload: PushPayload, options: RenderOptions): Promise<RenderOutcome> {
  const type = typeof payload.msgtype === 'string' && payload.msgtype.trim()
    ? payload.msgtype.trim().toLowerCase()
    : 'text'
  const message = typeof payload.message === 'string' ? payload.message : ''
  if (!message.trim()) return { reason: '推送内容为空' }

  if (type === 'picture') {
    if (!options.sendImages) return { reason: '图片转发已关闭' }
    const url = message.trim()
    if (isHttpUrl(url)) {
      return { notification: { text: 'AUTO-MAS 图片通知', image: url, sourceImage: true } }
    }
    const image = decodeBase64Image(url)
    if (!image) return { reason: '图片数据无法识别' }
    return { notification: { text: 'AUTO-MAS 图片通知', image, sourceImage: true } }
  }

  if (type === 'html') return renderHtml(message, options)

  // text / markdown / 未知类型按文字处理，先清掉内部图片地址，避免把 notify-image:// 发给用户
  const text = type === 'markdown' ? markdownToText(message) : stripImageReferences(message)
  if (!text.trim()) return { reason: '推送正文为空' }
  return { notification: await renderTextNotification(text, options) }
}

async function renderHtml(message: string, options: RenderOptions): Promise<RenderOutcome> {
  const text = htmlToText(message)
  const images = extractHtmlImages(message)
  const altOnly = Boolean(text) && images.some((image) => image.alt.trim() === text)
  // 正文只有图片（或只剩图片替代文字）时直接转发图片，六星喜报就是这种结构
  if (options.sendImages && (!text || altOnly)) {
    for (const image of images) {
      if (isHttpUrl(image.src)) {
        return { notification: { text: text || image.alt || 'AUTO-MAS 图片通知', image: image.src, sourceImage: true } }
      }
      const data = decodeBase64Image(image.src)
      if (data) return { notification: { text: text || image.alt || 'AUTO-MAS 图片通知', image: data, sourceImage: true } }
    }
  }
  if (!text) {
    if (!images.length) return { reason: '推送正文为空' }
    return { reason: options.sendImages ? '推送正文只有图片，且图片数据无法读取' : '推送正文只有图片，且图片转发已关闭' }
  }
  return { notification: await renderTextNotification(text, options, true) }
}

/** 过长的正文渲染成图片会被截断，超过这个范围就按文本发送 */
const MAX_IMAGE_TEXT_LENGTH = 1000
const MAX_IMAGE_TEXT_LINES = 40

async function renderTextNotification(
  text: string,
  options: RenderOptions,
  always = false,
): Promise<RenderedNotification> {
  // HTML 通知一直按图片发送；纯文本只在内容较短时转图片，长文本继续用合并转发
  const short = text.length <= MAX_IMAGE_TEXT_LENGTH && text.split(/\r?\n/).length <= MAX_IMAGE_TEXT_LINES
  if (!options.notifyImage || (!always && !short)) return { text }
  const image = await renderTextImage(text, options)
  return image ? { text, image } : { text }
}

async function renderTextImage(text: string, options: RenderOptions): Promise<Buffer | undefined> {
  try {
    const html = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => `<p>${escapeHtml(line)}</p>`)
      .join('')
    const image = await renderNotificationImage(html, { width: options.imageWidth })
    if (image) return image
    debugLog(options.debug, '通知', '文本渲染图片为空，回退文本')
  } catch (error) {
    debugLog(options.debug, '通知', `文本渲染图片失败，回退文本: ${getErrorMessage(error)}`)
  }
  return undefined
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value.trim())
}

/** 只接受带图片文件头的 base64，避免把普通文本或 URL 解码成乱码图片发出去 */
function decodeBase64Image(value: string): Buffer | undefined {
  const trimmed = value.trim()
  if (!trimmed) return undefined
  const dataUrl = /^data:(image\/[\w+.-]+);base64,(.+)$/i.exec(trimmed)
  const base64 = (dataUrl ? dataUrl[2] : trimmed).replace(/\s+/g, '')
  if (!base64) return undefined
  if (!dataUrl && !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return undefined
  let buffer: Buffer
  try {
    buffer = Buffer.from(base64, 'base64')
  } catch {
    return undefined
  }
  if (buffer.length < 8) return undefined
  return detectMime(buffer) ? buffer : undefined
}

function detectMime(buffer: Buffer): string | undefined {
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png'
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg'
  if (buffer.length >= 6 && buffer.toString('ascii', 0, 3) === 'GIF') return 'image/gif'
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  return undefined
}

/** 推送正文没有结构化分类，只能按关键词判断；一条通知可能同时命中多类 */
export function classifyNotification(text: string): string[] {
  const categories: string[] = []
  const add = (key: string) => {
    if (!categories.includes(key)) categories.push(key)
  }
  if (/测试|\btest\b/i.test(text)) add('test')
  // 六星喜报的标题带「六星」或「喜报」，正文固定是「好羡慕~」；任一命中都算六星
  if (/六星|6星|喜报|好羡慕/i.test(text)) add('sixStar')
  const sign = /签到/i.test(text)
  if (sign) add('sign')
  const material = /材料|收获/i.test(text)
  if (material) add('material')
  if (/活动|卡池|公告/i.test(text)) add('activity')
  // 停服维护、需要更新客户端、需要人工登录都是 AUTO-MAS 的失败信号，同时算「异常」，
  // 只订阅旧类别（异常）的用户也不会漏收
  if (/停服|维护中|停机维护|正在维护/i.test(text)) {
    add('maintenance')
    add('error')
  }
  if (/需要更新|更新游戏客户端|客户端需要更新|游戏需要手动更新|更新提示/i.test(text)) {
    add('update')
    add('error')
  }
  if (/需要登录|人工介入|请在\s*\d+\s*分钟内|通行证登录/i.test(text)) add('error')
  if (/\berror\b|异常|失败|错误|未送达/i.test(text)) add('error')
  const statistic = /统计报告|统计/i.test(text)
  if (statistic) add('statistic')
  // 签到、统计、材料报告里也会出现「成功 / 完成」，已经归到各自类别就不再重复算任务完成
  if (!statistic && !sign && !material && /任务|完成|成功/i.test(text)) add('task')
  if (!categories.length) add('other')
  return categories
}

/** 把长文本拆成多条消息，优先在换行处断开 */
export function splitMessage(text: string, limit = MAX_MESSAGE_LENGTH): string[] {
  if (text.length <= limit) return [text]
  const chunks: string[] = []
  let current = ''
  for (const line of text.split('\n')) {
    if (current && current.length + line.length + 1 > limit) {
      chunks.push(current)
      current = ''
    }
    if (line.length > limit) {
      if (current) {
        chunks.push(current)
        current = ''
      }
      for (let i = 0; i < line.length; i += limit) chunks.push(line.slice(i, i + limit))
      continue
    }
    current = current ? `${current}\n${line}` : line
  }
  if (current) chunks.push(current)
  return chunks
}

export class Notifier {
  private readonly warnings = new Map<string, number>()
  private record?: PushRecord
  private received = 0
  private sent = 0
  private dropped = 0

  constructor(
    private readonly ctx: Context,
    private readonly config: Config,
  ) {}

  async handle(payload: PushPayload): Promise<void> {
    try {
      await this.process(payload)
    } catch (error) {
      // 推送在独立回调里触发，这里兜住所有异常，避免一个坏 payload 变成未处理的 Promise
      logger.error('[通知] 处理推送时出现异常', error)
    }
  }

  /** 最近一次推送与累计计数，供 mas推送 / mas状态 展示 */
  getReport(): NotifyReport {
    const configured = this.config.notifyEvents.map((item) => item.category)
    return {
      enabled: this.config.notifyEnabled,
      enabledCategories: this.config.notifyEvents.filter((item) => item.enabled).map((item) => item.category),
      missingCategories: Object.keys(NOTIFICATION_CATEGORIES).filter((category) => !configured.includes(category)),
      targets: this.config.notifyTargets.map((target) => ({
        label: describeTarget(target),
        events: target.events,
        keywords: target.keywords,
      })),
      received: this.received,
      sent: this.sent,
      dropped: this.dropped,
      last: this.record,
    }
  }

  /**
   * 发送一条本地测试消息，忽略类别过滤。
   * 走与真实推送相同的渲染与发送路径，用来验证六星喜报这类图片通知。
   */
  async sendTest(kind: TestKind = 'default'): Promise<string> {
    if (!this.config.notifyTargets.length) {
      return '还没有配置推送目标，请先在通知配置里添加平台、会话类型和会话 ID。'
    }
    const payload = kind === 'sixstar'
      ? SIX_STAR_SAMPLE
      : {
          msgtype: 'text',
          message: `AUTO-MAS 测试通知\n时间：${new Date().toLocaleString('zh-CN', { hour12: false })}\n收到这条消息说明 Koishi 到聊天平台的链路正常。`,
        }
    const outcome = await renderPayload(payload, {
      sendImages: this.config.sendImages,
      notifyImage: this.config.notifyImage,
      imageWidth: this.config.imageWidth,
      debug: this.config.debug,
    })
    if (!outcome.notification) {
      return `测试通知没有可发送的内容：${outcome.reason ?? '未知原因'}`
    }

    const rendered = outcome.notification
    const categories = classifyNotification(rendered.text)
    const lines: string[] = [kind === 'sixstar' ? '六星样例已处理：' : '测试通知已处理：']
    if (kind === 'sixstar' && !this.acceptGlobally(categories)) {
      lines.push(`提示：接收类别没有启用${describeCategories(categories)}，真实的六星推送会被丢弃`)
    }
    for (const target of this.config.notifyTargets) {
      const label = describeTarget(target)
      const bots = this.activeBots(target.platform)
      if (!bots.length) {
        lines.push(`- ${label}：平台机器人未连接`)
        continue
      }
      const result = await this.sendWithBots(bots, target, rendered)
      lines.push(`- ${label}：${result.ok ? '已发送' : `失败（${describeError(result.error ?? '')}）`}`)
    }
    return lines.join('\n')
  }

  private async process(payload: PushPayload): Promise<void> {
    const msgtype = typeof payload.msgtype === 'string' && payload.msgtype.trim()
      ? payload.msgtype.trim().toLowerCase()
      : 'text'
    const size = typeof payload.message === 'string' ? payload.message.length : 0
    debugLog(this.config.debug, '通知', `收到推送：msgtype=${msgtype}，长度=${size}`)

    if (!this.config.notifyEnabled) {
      debugLog(this.config.debug, '通知', '通知开关关闭，已忽略推送')
      return
    }

    this.received += 1
    const outcome = await renderPayload(payload, {
      sendImages: this.config.sendImages,
      notifyImage: this.config.notifyImage,
      imageWidth: this.config.imageWidth,
      debug: this.config.debug,
    })
    if (!outcome.notification) {
      const reason = outcome.reason ?? '未知原因'
      this.drop(msgtype, size, [], reason)
      this.warnOnce(`render:${reason}`, `[通知] 收到 ${msgtype} 推送（${size} 字符），但没有可发送的内容：${reason}。`)
      return
    }

    const rendered = outcome.notification
    const categories = classifyNotification(rendered.text)
    debugLog(this.config.debug, '通知', `类别：${categories.join(',')}`)

    if (!this.acceptGlobally(categories)) {
      this.drop(msgtype, size, categories, '接收类别未启用')
      this.warnOnce(
        `category:${categories.join(',')}`,
        `[通知] 收到${describeCategories(categories)}推送，但「接收类别」里没有启用它，已忽略；用 mas推送 查看当前启用的类别。`,
      )
      return
    }

    const decisions = this.config.notifyTargets.map((target) => ({ target, ...this.acceptTarget(target, categories, rendered.text) }))
    const targets = decisions.filter((decision) => decision.ok).map((decision) => decision.target)
    if (!targets.length) {
      const detail = decisions
        .map((decision) => `${describeTarget(decision.target)} ${decision.reason ?? '未匹配'}`)
        .join('；')
      this.drop(msgtype, size, categories, '没有匹配的推送目标')
      this.warnOnce(
        `no-target:${categories.join(',')}`,
        `[通知] 收到${describeCategories(categories)}推送，但没有匹配的推送目标：${detail}。`,
      )
      return
    }

    const results = await Promise.all(targets.map((target) => this.deliver(target, rendered)))
    const delivered = results.filter((result) => result.ok)
    const failures = results.filter((result) => !result.ok)
    for (const result of failures) {
      this.warnOnce(`deliver:${result.label}`, `[通知] 发送到 ${result.label} 失败：${describeError(result.error ?? '')}。`)
    }

    if (!delivered.length) {
      this.drop(msgtype, size, categories, '发送失败', results)
      return
    }
    this.sent += 1
    this.record = {
      at: Date.now(),
      msgtype,
      size,
      categories,
      outcome: 'sent',
      targets: delivered.map((result) => result.label),
      failures: failures.map((result) => result.label),
    }
    for (const result of delivered) {
      logger.info(`[通知] 已发送到 ${result.label} · ${result.mode ?? '文本'}`)
    }
  }

  private async deliver(target: NotifyTarget, rendered: RenderedNotification): Promise<DeliverResult> {
    const label = describeTarget(target)
    const bots = this.activeBots(target.platform)
    if (!bots.length) {
      const error = `平台 ${target.platform} 的机器人未连接`
      this.warnOnce(`offline:${label}`, `[通知] ${error}，${label} 的通知未发送；等平台重连后再试。`)
      return { label, ok: false, error }
    }
    const result = await this.sendWithBots(bots, target, rendered)
    return { label, ...result }
  }

  private async sendWithBots(
    bots: Bot[],
    target: NotifyTarget,
    rendered: RenderedNotification,
  ): Promise<{ ok: boolean; error?: string; mode?: string }> {
    let lastError = ''
    for (const bot of bots) {
      try {
        const mode = await this.sendRendered(bot, target, rendered)
        return { ok: true, mode }
      } catch (error) {
        lastError = getErrorMessage(error)
        debugLog(this.config.debug, '通知', `发送到 ${describeTarget(target)} 失败：${lastError}`)
      }
      // 图片或合并转发失败时退回逐条纯文本，平台不支持某种发送方式时通知仍能到达
      if (rendered.image || this.config.mergeForward) {
        try {
          const mode = await this.sendPlain(bot, target, rendered.text)
          return { ok: true, mode: `${mode}（回退）` }
        } catch (fallbackError) {
          lastError = getErrorMessage(fallbackError)
        }
      }
    }
    return { ok: false, error: lastError }
  }

  /** 最保守的发送方式：不合并转发、不用图片，逐条发正文 */
  private async sendPlain(bot: Bot, target: NotifyTarget, text: string): Promise<string> {
    const chunks = splitMessage(text)
    if (!chunks.length) throw new Error('通知正文为空')
    for (const chunk of chunks) await this.sendTo(bot, target, chunk)
    return `${chunks.length} 条文本`
  }

  private async sendRendered(bot: Bot, target: NotifyTarget, rendered: RenderedNotification): Promise<string> {
    if (rendered.image) {
      await this.sendTo(bot, target, imageElement(rendered.image))
      return rendered.sourceImage ? '图片' : '图片（文本渲染）'
    }
    return this.sendText(bot, target, rendered.text)
  }

  private async sendText(bot: Bot, target: NotifyTarget, text: string): Promise<string> {
    const chunks = splitMessage(text)
    if (!chunks.length) throw new Error('通知正文为空')
    if (this.config.mergeForward) {
      await this.sendTo(bot, target, buildForwardMessage(bot, chunks))
      return `合并转发 ${chunks.length} 段`
    }
    for (const chunk of chunks) await this.sendTo(bot, target, chunk)
    return `${chunks.length} 条文本`
  }

  private async sendTo(bot: Bot, target: NotifyTarget, content: string | Element): Promise<void> {
    if (target.channelType === 'private') {
      await bot.sendPrivateMessage(target.channelId, content)
      return
    }
    await bot.sendMessage(target.channelId, content)
  }

  private activeBots(platform: string): Bot[] {
    return (this.ctx.bots as Bot[]).filter((bot) => bot.platform === platform && bot.isActive)
  }

  private acceptGlobally(categories: string[]): boolean {
    const enabled = this.config.notifyEvents.filter((item) => item.enabled).map((item) => item.category)
    if (!enabled.length) return false
    return categories.some((category) => enabled.includes(category))
  }

  private acceptTarget(target: NotifyTarget, categories: string[], text: string): { ok: boolean; reason?: string } {
    const events = target.events ?? []
    if (events.length && !categories.some((category) => events.includes(category))) {
      const reason = `未订阅类别（${describeCategories(categories)}）`
      debugLog(this.config.debug, 'notify', `${describeTarget(target)} ${reason}`)
      return { ok: false, reason }
    }
    const keywords = (target.keywords ?? '')
      .split(/[,，]/)
      .map((keyword) => keyword.trim())
      .filter(Boolean)
    if (!keywords.length) return { ok: true }
    const haystack = text.toLowerCase()
    const hit = keywords.find((keyword) => haystack.includes(keyword.toLowerCase()))
    if (!hit) {
      const reason = `未命中关键词（${keywords.join('、')}）`
      debugLog(this.config.debug, 'notify', `${describeTarget(target)} ${reason}`)
      return { ok: false, reason }
    }
    return { ok: true }
  }

  private drop(msgtype: string, size: number, categories: string[], reason: string, results: DeliverResult[] = []): void {
    this.dropped += 1
    this.record = {
      at: Date.now(),
      msgtype,
      size,
      categories,
      outcome: 'dropped',
      reason,
      targets: [],
      failures: results.filter((result) => !result.ok).map((result) => result.label),
    }
  }

  /** 同一类原因只提醒一次，避免平台离线时刷屏 */
  private warnOnce(key: string, message: string): void {
    const now = Date.now()
    const last = this.warnings.get(key) ?? 0
    if (now - last < WARN_INTERVAL) return
    if (this.warnings.size > 64) this.warnings.clear()
    this.warnings.set(key, now)
    logger.warn(message)
  }
}

/** 把常见的连接断开错误换成用户能理解的提示 */
function describeError(message: string): string {
  if (/connection has closed|websocket.*closed|ECONNRESET/i.test(message)) {
    return '平台机器人连接已断开，请检查 OneBot/NapCat 与 QQ 是否在线'
  }
  return message || '未知错误'
}

function describeTarget(target: NotifyTarget): string {
  const type = target.channelType === 'private' ? '私聊' : '群聊'
  return `${target.platform}/${type} ${target.channelId}`
}

function imageElement(image: NotificationImage): Element {
  if (typeof image === 'string') return h.image(image)
  return h.image(image, detectMime(image) ?? 'image/png')
}

/** 给调试日志与指令用的类别说明 */
export function describeCategories(categories: string[]): string {
  return categories.map((category) => NOTIFICATION_CATEGORIES[category] ?? category).join('、')
}

/** mas推送 用的推送目标说明 */
export function describeTargetSetting(target: { label: string; events: string[]; keywords: string }): string {
  const filters: string[] = []
  if (target.events.length) filters.push(`类别 ${describeCategories(target.events)}`)
  if (target.keywords) filters.push(`关键词 ${target.keywords}`)
  return `${target.label} · ${filters.length ? filters.join(' · ') : '全部类别'}`
}

/** mas推送 用的最近一次推送摘要 */
export function formatPushRecord(record: PushRecord): string {
  const at = new Date(record.at)
  const time = `${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')} ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
  const categories = record.categories.length ? describeCategories(record.categories) : record.msgtype
  if (record.outcome === 'sent') {
    return `${time} ${categories} · 已发送 ${record.targets.length} 个目标${record.failures.length ? ` · ${record.failures.length} 个失败` : ''}`
  }
  return `${time} ${categories} · 已丢弃：${record.reason ?? '未知原因'}`
}

/** OneBot 适配器识别 message 元素上的 forward 标记，把子节点转成转发节点 */
function buildForwardMessage(bot: Bot, chunks: string[]): Element {
  return h(
    'message',
    { forward: true },
    ...chunks.map((text) => h('message', { userId: bot.selfId, nickname: 'AUTO-MAS' }, text)),
  )
}
