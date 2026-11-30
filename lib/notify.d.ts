import { type Context } from 'koishi';
import type { Config } from './config';
import type { PushPayload } from './types';
/** 通知图片：本地数据，或可直接交给平台下载的地址 */
export type NotificationImage = Buffer | string;
export interface RenderedNotification {
    /** 用于分类、文本发送与状态展示的纯文本 */
    text: string;
    /** 图片推送或内嵌图片；文本渲染失败时为空 */
    image?: NotificationImage;
    /** 图片来自推送内容本身，不需要再按文本绘制 */
    sourceImage?: boolean;
}
export interface RenderOutcome {
    notification?: RenderedNotification;
    /** 没有生成通知内容时的原因，用于日志与状态展示 */
    reason?: string;
}
export interface RenderOptions {
    sendImages: boolean;
    notifyImage: boolean;
    imageWidth: number;
    debug: boolean;
}
export type TestKind = 'default' | 'sixstar';
export interface PushRecord {
    at: number;
    msgtype: string;
    size: number;
    categories: string[];
    outcome: 'sent' | 'dropped';
    reason?: string;
    targets: string[];
    failures: string[];
}
export interface NotifyReport {
    enabled: boolean;
    enabledCategories: string[];
    /** 配置表里没有列出的类别，这些类别的推送会被丢弃 */
    missingCategories: string[];
    targets: Array<{
        label: string;
        events: string[];
        keywords: string;
    }>;
    received: number;
    sent: number;
    dropped: number;
    last?: PushRecord;
}
/**
 * 按 AUTO-MAS 的 msgtype 渲染通知：text / html / markdown / picture。
 * AUTO-MAS 5.7 起六星喜报会以整页 HTML 或 HTML 片段推送，正文可能只有一张图，
 * 这里必须先取图片再退回文字，否则整条通知会被当成空内容丢掉。
 */
export declare function renderPayload(payload: PushPayload, options: RenderOptions): Promise<RenderOutcome>;
/** 推送正文没有结构化分类，只能按关键词判断；一条通知可能同时命中多类 */
export declare function classifyNotification(text: string): string[];
/** 把长文本拆成多条消息，优先在换行处断开 */
export declare function splitMessage(text: string, limit?: number): string[];
export declare class Notifier {
    private readonly ctx;
    private readonly config;
    private readonly warnings;
    private record?;
    private received;
    private sent;
    private dropped;
    constructor(ctx: Context, config: Config);
    handle(payload: PushPayload): Promise<void>;
    /** 最近一次推送与累计计数，供 mas推送 / mas状态 展示 */
    getReport(): NotifyReport;
    /**
     * 发送一条本地测试消息，忽略类别过滤。
     * 走与真实推送相同的渲染与发送路径，用来验证六星喜报这类图片通知。
     */
    sendTest(kind?: TestKind): Promise<string>;
    private process;
    private deliver;
    private sendWithBots;
    /** 最保守的发送方式：不合并转发、不用图片，逐条发正文 */
    private sendPlain;
    private sendRendered;
    private sendText;
    private sendTo;
    private activeBots;
    private acceptGlobally;
    private acceptTarget;
    private drop;
    /** 同一类原因只提醒一次，避免平台离线时刷屏 */
    private warnOnce;
}
/** 给调试日志与指令用的类别说明 */
export declare function describeCategories(categories: string[]): string;
/** mas推送 用的推送目标说明 */
export declare function describeTargetSetting(target: {
    label: string;
    events: string[];
    keywords: string;
}): string;
/** mas推送 用的最近一次推送摘要 */
export declare function formatPushRecord(record: PushRecord): string;
