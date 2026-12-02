import type { Context } from '@deepseek-ai/cordis';
import type { SwarmProjectionView, SwarmService } from './host/types.js';

export type * from './host/types.js';

declare module '@deepseek-ai/cordis' {
  interface Context {
    swarms: SwarmService;
  }
}

declare module '@deepseek-ai/dsh-session-projection' {
  interface SessionProjectionStateMap {
    swarm: SwarmProjectionView | null;
  }
  interface SessionProjectionMap {
    swarm: SwarmProjectionView | null;
  }
}

export declare const name: string;
export declare const inject: string[];
export declare function apply(ctx: Context): void;
