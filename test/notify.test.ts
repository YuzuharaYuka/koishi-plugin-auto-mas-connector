import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeConfig } from '../src/config'
import { Notifier, classifyNotification, describeCategories, renderPayload, splitMessage } from '../src/notify'
import { extractHtmlImages, htmlToText, markdownToText, stripImageReferences } from '../src/utils'

const OPTIONS = { sendImages: true, notifyImage: true, imageWidth: 720, debug: false }
// 1x1 透明 PNG
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

test('六星通知的每种文字线索都归入六星', () => {
  const samples = [
    '喜报: 账号 ccy 公招出六星啦！',
    '好羡慕~',
    '公招出6星',
  ]
  for (const sample of samples) {
    assert.ok(classifyNotification(sample).includes('sixStar'), sample)
  }
  assert.equal(describeCategories(['sixStar']), '六星')
})

test('维护、更新与人工登录提示归入对应类别，并同时算异常', () => {
  const maintenance = classifyNotification('游戏停服维护中：Arknights\n游戏停服维护中（Arknights 官服），本次已跳过，下次定时照常运行')
  assert.ok(maintenance.includes('maintenance'))
  assert.ok(maintenance.includes('error'))

  const update = classifyNotification('需要更新游戏客户端：Arknights\n需要更新游戏客户端（Arknights 官服），本次未能运行')
  assert.ok(update.includes('update'))
  assert.ok(update.includes('error'))

  const login = classifyNotification('用户「ccy」需要在 5 分钟内登录米哈游通行证（扫码或密码均可），请在 5 分钟内完成')
  assert.ok(login.includes('error'))
})

test('任务报告与统计报告不再互相误判', () => {
  assert.deepEqual(classifyNotification('11-28 | ccy 的自动代理任务报告\n任务开始时间: 2026-11-28\n已完成数: 1'), ['task'])
  const statistics = classifyNotification('11-28 |v| ccy 的自动代理统计报告\n理智剩余: 1\nMAA执行结果: 代理任务全部完成')
  assert.ok(statistics.includes('statistic'))
  assert.ok(!statistics.includes('task'))
})

test('签到与材料报告不重复算任务完成', () => {
  assert.deepEqual(classifyNotification('社区签到\n签到结果：森空岛 成功'), ['sign'])
  assert.deepEqual(classifyNotification('材料收获\n龙门币: 12000'), ['material'])
})

test('「已是最新版本」「维护完成」不会被当成更新或维护信号', () => {
  const latest = classifyNotification('游戏客户端已是最新版本')
  assert.ok(!latest.includes('update'))
  assert.ok(!latest.includes('error'))
  const done = classifyNotification('维护完成，自动代理任务全部完成')
  assert.ok(!done.includes('maintenance'))
  assert.ok(done.includes('task'))
})

test('英文单词不会误判为测试通知', () => {
  assert.ok(!classifyNotification('latest results').includes('test'))
  assert.ok(classifyNotification('AUTO-MAS test message').includes('test'))
})

test('HTML 转文本保留图片替代文字与实体', () => {
  const document = '<!DOCTYPE html><html><body><img src="notify-image://maa-six-star" alt="喜报" /></body></html>'
  assert.equal(htmlToText(document), '喜报')
  assert.equal(htmlToText('<p>a &amp; b</p><p>c&#x4e2d;</p>'), 'a & b\nc中')
  assert.deepEqual(extractHtmlImages(`<img src="data:image/png;base64,${PNG}" alt="喜报">`), [
    { src: `data:image/png;base64,${PNG}`, alt: '喜报' },
  ])
})

test('Markdown 与内部图片地址不会原样发给用户', () => {
  assert.equal(markdownToText('好羡慕~\n\n![喜报](notify-image://maa-six-star)'), '好羡慕~\n\n喜报')
  assert.equal(stripImageReferences('见 ![喜报](notify-image://maa-six-star)'), '见 喜报')
})

test('六星片段渲染为图片', async () => {
  const outcome = await renderPayload(
    { msgtype: 'html', message: '<h2>喜报: 账号 ccy 公招出六星啦！</h2><p>好羡慕~</p><p>AUTO-MAS 敬上</p>' },
    OPTIONS,
  )
  assert.ok(outcome.notification)
  assert.ok(outcome.notification.text.includes('六星'))
  assert.ok(Buffer.isBuffer(outcome.notification.image))
})

test('正文只有图片时直接转发原图，不再按空内容丢弃', async () => {
  const outcome = await renderPayload(
    { msgtype: 'html', message: `<!DOCTYPE html><html><body><img src="data:image/png;base64,${PNG}" /></body></html>` },
    OPTIONS,
  )
  assert.ok(Buffer.isBuffer(outcome.notification?.image))
  assert.equal(outcome.notification?.sourceImage, true)
})

test('图片推送支持 base64 与 URL，并拒绝乱码', async () => {
  const base64 = await renderPayload({ msgtype: 'picture', message: PNG }, OPTIONS)
  assert.ok(Buffer.isBuffer(base64.notification?.image))

  const url = await renderPayload({ msgtype: 'picture', message: 'https://example.com/a.png' }, OPTIONS)
  assert.equal(url.notification?.image, 'https://example.com/a.png')

  const invalid = await renderPayload({ msgtype: 'picture', message: 'not-an-image' }, OPTIONS)
  assert.equal(invalid.notification, undefined)
  assert.equal(invalid.reason, '图片数据无法识别')
})

test('未知 msgtype 按文本处理，空内容给出原因', async () => {
  const markdown = await renderPayload({ msgtype: 'markdown', message: '**好羡慕~**' }, OPTIONS)
  assert.equal(markdown.notification?.text, '好羡慕~')

  const empty = await renderPayload({ msgtype: 'html', message: '   ' }, OPTIONS)
  assert.equal(empty.notification, undefined)
  assert.equal(empty.reason, '推送内容为空')
})

test('长文本按消息上限拆分且不丢内容', () => {
  const lines = Array.from({ length: 40 }, (_, index) => `第 ${index} 行内容`)
  const chunks = splitMessage(lines.join('\n'), 100)
  assert.ok(chunks.every((chunk) => chunk.length <= 100))
  assert.deepEqual(chunks.join('\n').split('\n'), lines)
})

function makeBot(sent: unknown[], failForward = false) {
  const bot = {
    platform: 'onebot',
    isActive: true,
    selfId: '1',
    async sendMessage(_channelId: string, content: { type?: string }) {
      if (failForward && content?.type === 'message') throw new Error('平台不支持合并转发')
      sent.push(content)
      return []
    },
    async sendPrivateMessage(channelId: string, content: { type?: string }) {
      return this.sendMessage(channelId, content)
    },
  }
  return bot
}

function notifierOf(sent: unknown[], failForward = false, overrides: Record<string, unknown> = {}) {
  const config = normalizeConfig({
    notifyTargets: [{ platform: 'onebot', channelType: 'private', channelId: '1', events: [], keywords: '' }],
    ...overrides,
  })
  return new Notifier({ bots: [makeBot(sent, failForward)] } as never, config)
}

test('短文本通知渲染为图片，长文本保留文本', async () => {
  const short = await renderPayload(
    { msgtype: 'text', message: '游戏活动提醒\n\n【明日方舟】\n熔炉还魂记：今日开始' },
    OPTIONS,
  )
  assert.ok(Buffer.isBuffer(short.notification?.image))

  const long = await renderPayload({ msgtype: 'text', message: '第 1 行\n'.repeat(60) }, OPTIONS)
  assert.equal(long.notification?.image, undefined)
  assert.ok(long.notification?.text.includes('第 1 行'))
})

test('合并转发失败时回退逐条纯文本', async () => {
  const sent: unknown[] = []
  const notifier = notifierOf(sent, true, { notifyImage: false })
  await notifier.handle({ msgtype: 'text', message: '游戏活动提醒\n\n【明日方舟】\n熔炉还魂记：今日开始' })
  assert.equal(sent.length, 1)
  assert.equal(typeof sent[0], 'string')
  assert.ok((sent[0] as string).includes('活动提醒'))
  assert.equal(notifier.getReport().last?.outcome, 'sent')
})
