import { Logger } from 'koishi';
export declare const logger: Logger;
export interface Identity {
    platform: string;
    userId: string;
}
export declare function getErrorMessage(error: unknown): string;
/**
 * 打开「调试」开关后，只把插件自己的 logger 级别提到 debug（3），不影响其他插件与 Koishi 全局等级。
 * 只抬高、不压低：关闭时恢复默认行为，避免覆盖用户在控制台设置过的级别。
 */
export declare function raiseDebugLevel(enabled: boolean): void;
export declare function debugLog(enabled: boolean, scope: string, message: string): void;
/** 给常见失败补充下一步动作，避免用户只看到原始错误 */
export declare function describeFailure(message: string): string;
export declare function truncate(value: string, max?: number): string;
export declare function clampNumber(value: unknown, min: number, max: number, fallback: number): number;
export declare function normalizeBaseUrl(value: string): string;
export declare function normalizeListenPath(value: string): string;
/** 解析 `平台:用户ID`；用户 ID 里出现冒号时按第一个冒号切分 */
export declare function parseIdentity(value: string): Identity | undefined;
export declare function formatDate(date: Date): string;
/** 推断 AUTO-MAS 应该填写的推送地址：复用 Koishi 服务时默认 5140 */
export declare function expectedPushAddress(config: {
    listenMode: string;
    listenPath: string;
    host: string;
    port: number;
}): string;
export declare function decodeHtmlEntities(input: string): string;
export interface HtmlImageRef {
    src: string;
    alt: string;
}
/** 取出 HTML 里的图片地址；AUTO-MAS 的六星喜报正文就是一张图，需要单独处理 */
export declare function extractHtmlImages(input: string): HtmlImageRef[];
/**
 * AUTO-MAS 的 HTML 正文转纯文本，保留换行、表格分隔与图片替代文字。
 * 图片地址不能当正文，但 alt 是唯一的文字线索（六星喜报的整页模板只带一张图）。
 */
export declare function htmlToText(input: string): string;
/** Markdown 正文转纯文本；图片只保留替代文字，链接只保留标题 */
export declare function markdownToText(input: string): string;
/** 去掉正文里的内部图片地址，避免把 notify-image:// 当成文字发给用户 */
export declare function stripImageReferences(input: string): string;
