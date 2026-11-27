import type { Context } from 'koishi';
import type { Config } from './config';
import type { PushPayload } from './types';
export interface PushServerState {
    mode: 'server' | 'standalone' | 'idle';
    path: string;
    /** 独立监听时的地址；复用 Koishi 服务时为空 */
    address?: string;
    /** 已认证的连接数 */
    connected: number;
    lastConnectedAt?: number;
    lastDisconnectedAt?: number;
}
/** 给 mas.status / mas推送 展示的通道状态；不带「通道」前缀 */
export declare function formatChannelState(state: Pick<PushServerState, 'connected' | 'mode'>): string;
/**
 * 接收 AUTO-MAS 推送的 WebSocket 服务端。
 * AUTO-MAS 以客户端身份连接，先发 auth 再发 notify，协议见其 notification_channels/koishi。
 */
export declare class PushServer {
    private readonly ctx;
    private readonly config;
    private readonly onNotify;
    private layer?;
    private wss?;
    private http?;
    private readonly sockets;
    private stopped;
    private mode;
    private lastConnectedAt?;
    private lastDisconnectedAt?;
    constructor(ctx: Context, config: Config, onNotify: (payload: PushPayload) => void);
    start(): void;
    stop(): void;
    /** 推送通道状态，供 mas.status / mas推送 展示 */
    getState(): PushServerState;
    private listenStandalone;
    private accept;
    private addSocket;
}
