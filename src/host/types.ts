import type { Agent } from '@deepseek-ai/dsh-agent';
import type { SessionId } from '@deepseek-ai/dsh-session';

export type SwarmMemberState = 'waiting' | 'working' | 'stopped' | 'killed';
export type SwarmWakeMode = 'mentions' | 'all';
export type SwarmWorkspaceMode = 'inherit' | 'share' | 'branch';

export interface SwarmChannelInfo {
  name: string;
  topic: string;
  createdBy: string;
  createdAt: string;
  archived: boolean;
}

export interface SwarmScreenshotFlag {
  path: string;
  caption: string;
}

export interface SwarmBoardMessage {
  seq: number;
  author: string;
  channel: string;
  text: string;
  timestamp: string;
  timeMs: number;
  mentions: string[];
  channelMentions: string[];
  broadcastAll: boolean;
  isDone: boolean;
  isStall: boolean;
  screenshot?: SwarmScreenshotFlag;
}

export interface SwarmMemberRecord {
  name: string;
  groupPrefix?: string;
  sessionId: SessionId;
  parentSessionId: SessionId;
  addedBy: string;
  brief: string;
  workspaceMode: SwarmWorkspaceMode;
  workspacePath: string;
  baseWorkspacePath: string;
  ownedWorkspace: boolean;
  provider: string;
  model: string;
  channels: string[];
  state: SwarmMemberState;
  wakeMode: SwarmWakeMode;
  waitSince: number;
  lastReadSeq: number;
  lastDeliveredSeq: number;
  lastPostSeq?: number;
  lastPostTime?: string;
  createdAt: string;
  killedAt?: string;
  lastError?: string;
}

export interface SwarmMemberPublic {
  name: string;
  groupPrefix?: string;
  sessionId: string;
  parentSessionId: string;
  addedBy: string;
  state: SwarmMemberState;
  provider: string;
  model: string;
  workspaceMode: SwarmWorkspaceMode;
  workspacePath: string;
  channels: string[];
  wakeMode: SwarmWakeMode;
  waitSince: number;
  lastReadSeq: number;
  lastPostSeq?: number;
  lastPostTime?: string;
  lastError?: string;
}

export interface SwarmChannelPublic {
  name: string;
  topic: string;
  createdBy: string;
  archived: boolean;
  subscriberCount: number;
}

export interface SwarmOverviewData {
  source: 'narrator' | 'plan' | 'live';
  headline?: string;
  goal?: { title: string; line: string };
  runningSummary?: string;
  phase?: { label: string; index: number; total: number };
  threads?: Array<{
    id: string;
    title: string;
    goal?: string;
    now?: string;
    workstreams?: string[];
    tasks?: string[];
    attention?: string[];
  }>;
  workstreams?: Array<{
    id: string;
    title: string;
    owners: string[];
    state: string;
    note?: string;
    progress?: { done: number; total: number };
    short?: { title: string; line: string };
  }>;
  attention?: Array<{
    id: string;
    kind: string;
    severity?: string;
    title: string;
    why?: string;
    short?: { title: string; line: string };
  }>;
  milestones?: Array<{ id: string; text: string }>;
  risks?: Array<{ id: string; text: string }>;
  now?: Record<string, string>;
  feedbackAck?: { through_seq: number; text: string };
  updatedAt?: string;
}

export interface SwarmProjectionView {
  swarmId: string;
  coordinatorSessionId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  headSeq: number;
  swarmViewDir: string;
  members: SwarmMemberPublic[];
  channels: SwarmChannelPublic[];
  recentPosts: SwarmBoardMessage[];
  overview: SwarmOverviewData | null;
}

export interface SwarmAddOptions {
  name: string;
  brief: string;
  model?: string;
  fork?: string;
  workspace?: SwarmWorkspaceMode;
  n?: number;
  tasks?: string[];
  channels?: string[];
}

export interface SwarmChannelActionOptions {
  op: 'create' | 'subscribe' | 'unsubscribe' | 'list' | 'archive';
  channel?: string;
  topic?: string;
  name?: string;
}

export interface SwarmService {
  getProjection(coordinatorSessionId: string): SwarmProjectionView | null;
  readBoardRpc(params: {
    sessionId: string;
    since?: number;
    limit?: number;
    channel?: string;
  }): {
    headSeq: number;
    hasMore: boolean;
    messages: SwarmBoardMessage[];
    channels: SwarmChannelPublic[];
  };
  postHumanMessageRpc(params: {
    sessionId: string;
    text: string;
    channel?: string;
  }): SwarmBoardMessage;
  killMemberRpc(params: {
    sessionId: string;
    name: string;
  }): Promise<{ killed: string[] }>;
  getBoardSnapshot?(sessionId: string, query?: Record<string, string>): Record<string, unknown>;
  resolveMemberContext(agent: Agent): { coordinatorId: SessionId; memberName: string } | undefined;
}

