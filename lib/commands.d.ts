import { type Context } from 'koishi';
import type { AutoMasClient } from './client';
import type { Config } from './config';
import { type Notifier } from './notify';
import { type PushServer } from './push';
export interface CommandDependencies {
    ctx: Context;
    config: Config;
    client: AutoMasClient;
    notify: Notifier;
    push: PushServer;
}
export declare function registerCommands(deps: CommandDependencies): void;
