import { test } from 'node:test'
import assert from 'node:assert/strict'
import { classifyNotification, describeCategories, renderPayload, splitMessage } from '../src/notify'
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
