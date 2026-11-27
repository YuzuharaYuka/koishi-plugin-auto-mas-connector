import { test } from 'node:test'
import assert from 'node:assert/strict'
import { type Config, normalizeConfig, resolveCategory } from '../src/config'
import { NOTIFICATION_CATEGORIES } from '../src/constants'

/** 只关心与类别相关的字段，其余交给 normalizeConfig 的默认值 */
function configOf(input: Partial<Config>): Config {
  return normalizeConfig(input as Config)
}

test('类别代码不区分大小写，camelCase 的 sixStar 不会丢失', () => {
  assert.equal(resolveCategory('sixStar'), 'sixStar')
  assert.equal(resolveCategory('sixstar'), 'sixStar')
  assert.equal(resolveCategory('SIXSTAR'), 'sixStar')
  assert.equal(resolveCategory('六星'), 'sixStar')
  assert.equal(resolveCategory('  sixStar  '), 'sixStar')
  assert.equal(resolveCategory('不存在的类别'), undefined)
})

test('显式传入的默认类别表完整保留，包括六星', () => {
  const rows = Object.keys(NOTIFICATION_CATEGORIES).map((category) => ({ category, enabled: true }))
  const config = configOf({ notifyEvents: rows })
  assert.equal(config.notifyEvents.length, rows.length)
  for (const category of Object.keys(NOTIFICATION_CATEGORIES)) {
    assert.ok(config.notifyEvents.some((item) => item.category === category), `缺少 ${category}`)
  }
  assert.ok(config.notifyEvents.some((item) => item.category === 'sixStar' && item.enabled))
})

test('目标类别同样保留六星，并保持配置顺序', () => {
  const config = configOf({
    notifyTargets: [
      {
        platform: 'onebot',
        channelType: 'guild',
        channelId: '980873819',
        events: ['sixStar', 'task'],
        keywords: '',
      },
    ],
  })
  assert.deepEqual(config.notifyTargets[0].events, ['sixStar', 'task'])
})

test('未列出的类别不会被凭空打开', () => {
  const config = configOf({ notifyEvents: [{ category: 'task', enabled: true }] })
  assert.deepEqual(config.notifyEvents, [{ category: 'task', enabled: true }])
})

test('关闭的类别仍是表格里的有效行', () => {
  const config = configOf({ notifyEvents: [{ category: '六星', enabled: false }] })
  assert.deepEqual(config.notifyEvents, [{ category: 'sixStar', enabled: false }])
})

test('重复的推送目标只保留第一个', () => {
  const target = { platform: 'onebot', channelType: 'guild' as const, channelId: '1', events: [], keywords: '' }
  const config = configOf({ notifyTargets: [target, { ...target, keywords: '重复' }] })
  assert.equal(config.notifyTargets.length, 1)
  assert.equal(config.notifyTargets[0].keywords, '')
})

test('推送路径与后端地址在运行时夹逼', () => {
  const config = configOf({ baseUrl: '127.0.0.1:36163/', listenPath: 'AUTO_MAS/', token: '  abc  ' })
  assert.equal(config.baseUrl, 'http://127.0.0.1:36163')
  assert.equal(config.listenPath, '/AUTO_MAS')
  assert.equal(config.token, 'abc')
})
