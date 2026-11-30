import type { Context } from 'koishi'
import { AutoMasClient } from './client'
import { registerCommands } from './commands'
import { type Config, normalizeConfig } from './config'
import { NOTIFICATION_CATEGORIES, PLUGIN_NAME, USAGE_MARKDOWN } from './constants'
import { readPushSetting } from './handlers'
import { Notifier } from './notify'
import { PushServer } from './push'
import { debugLog, expectedPushAddress, getErrorMessage, logger, raiseDebugLevel } from './utils'

export * from './config'
export const name = PLUGIN_NAME

/** 推送服务优先复用 Koishi 的 HTTP 服务；没有时回退独立监听，所以 server 不是必需服务 */
export const inject = { server: { required: false } }

export const usage = USAGE_MARKDOWN

export function apply(ctx: Context, rawConfig: Config): void {
  const config = normalizeConfig(rawConfig)
  raiseDebugLevel(config.debug)
  if (config.debug) logger.info('[调试] 已开启，本插件日志级别提到 debug。')
  const client = new AutoMasClient(config)
  const notifier = new Notifier(ctx, config)
  const push = new PushServer(ctx, config, (payload) => {
    void notifier.handle(payload)
  })

  ctx.on('ready', () => {
    const mode = config.listenMode === 'standalone'
      ? `独立监听 ${config.host}:${config.port}`
      : `挂载 ${config.listenPath}`
    logger.info(`[启动] AUTO-MAS ${config.baseUrl}，推送${mode}，通知目标 ${config.notifyTargets.length} 个。`)
    logNotifyConfig(config)
    try {
      push.start()
    } catch (error) {
      logger.error(`推送服务启动失败: ${getErrorMessage(error)}`)
    }
    void checkPushSetting(client, config)
  })

  ctx.on('dispose', () => {
    push.stop()
  })

  registerCommands({ ctx, config, client, notify: notifier, push })
}

/** 启动时把通知配置的真实生效范围写进日志，方便排查「邮件有、聊天没有」 */
function logNotifyConfig(config: Config): void {
  if (!config.notifyEnabled) {
    logger.info('[通知] 接收开关已关闭，AUTO-MAS 的推送会被忽略。')
    return
  }
  const enabled = config.notifyEvents.filter((item) => item.enabled).map((item) => item.category)
  const missing = Object.keys(NOTIFICATION_CATEGORIES)
    .filter((category) => !config.notifyEvents.some((item) => item.category === category))
    .map((category) => NOTIFICATION_CATEGORIES[category] ?? category)
  logger.info(`[通知] 接收类别 ${enabled.length} 类，推送目标 ${config.notifyTargets.length} 个。`)
  if (!enabled.length) logger.warn('接收类别全部关闭，收到的推送都会被丢弃；在控制台勾选至少一个类别。')
  if (!config.notifyTargets.length) logger.warn('通知已开启但没有推送目标，收到的推送都会被丢弃；先在「通知」里添加平台、会话类型与会话 ID。')
  if (missing.length) logger.warn(`接收类别表里没有 ${missing.join('、')}；这些类别无法单独订阅，同时命中其他已启用类别的通知仍会送达。`)
}

/** 启动时检查 AUTO-MAS 是否真的会向插件推送，未启用时给出可执行的修复提示 */
async function checkPushSetting(client: AutoMasClient, config: Config): Promise<void> {
  try {
    const push = readPushSetting(await client.getSetting())
    const expected = expectedPushAddress(config)
    if (!push.enabled) {
      logger.warn('AUTO-MAS 的 Koishi 推送未启用，插件收不到任务通知；在 AUTO-MAS 设置中启用，或执行 mas推送 -e。')
      return
    }
    debugLog(config.debug, 'push', `AUTO-MAS 推送设置：enabled=${push.enabled}，address=${push.address ?? '(空)'}`)
    if (push.address && push.address !== expected) {
      logger.warn(`AUTO-MAS 推送地址为 ${push.address}，与插件期望的 ${expected} 不一致；可执行 mas推送 -e 修正。`)
    }
  } catch (error) {
    debugLog(config.debug, 'push', `检查 AUTO-MAS 推送设置失败: ${getErrorMessage(error)}`)
  }
}
