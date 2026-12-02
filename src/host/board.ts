import type {
  SwarmBoardMessage,
  SwarmChannelInfo,
  SwarmChannelPublic,
  SwarmMemberRecord,
  SwarmScreenshotFlag,
} from './types.ts';

export const MEMBER_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,23}$/;
export const CHANNEL_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,23}$/;

export function isPrivilegedObserver(memberName: string): boolean {
  return (
    memberName === 'coordinator' ||
    memberName === 'narrator' ||
    /^narrator-\d+$/.test(memberName) ||
    memberName === 'monitor' ||
    /^monitor-\d+$/.test(memberName)
  );
}

export function validateWorkerBaseName(name: string): void {
  if (!MEMBER_NAME_PATTERN.test(name)) {
    throw new Error(
      `Invalid worker name "${name}": must be 1..24 chars of lowercase [a-z0-9_-] starting with a letter or digit.`,
    );
  }
  if (name === 'all' || name === 'coordinator' || name.startsWith('coordinator-') || name === 'lead') {
    throw new Error(`Worker name "${name}" is reserved ("all", "coordinator", "coordinator-*", and "lead" cannot be used).`);
  }
}

export function validateChannelName(channel: string): void {
  if (!CHANNEL_NAME_PATTERN.test(channel)) {
    throw new Error(
      `Invalid channel name "${channel}": must be 1..24 chars of lowercase [a-z0-9_-] starting with a letter or digit.`,
    );
  }
}

export interface ParsedPostMetadata {
  mentions: string[];
  channelMentions: string[];
  broadcastAll: boolean;
  mentionsMainChannel: boolean;
  isDone: boolean;
  isStall: boolean;
  screenshot?: SwarmScreenshotFlag;
}

const MENTION_REGEX = /(?:^|(?<=[\s([{"',;:!?\-]))@(#[a-z0-9][a-z0-9_-]{0,23}|[a-z0-9][a-z0-9_-]{0,23})(?=$|[\s)\]}'".,;:!?])/gi;
const SCREENSHOT_LINE_REGEX = /^Screenshot:\s*(.+?)\s*\|\s*(.+)$/im;

export function parsePostMetadata(text: string): ParsedPostMetadata {
  const mentionsSet = new Set<string>();
  const channelSet = new Set<string>();
  let broadcastAll = false;
  let mentionsMainChannel = false;

  for (const match of text.matchAll(MENTION_REGEX)) {
    const raw = (match[1] ?? '').toLowerCase();
    if (!raw) continue;
    if (raw.startsWith('#')) {
      const ch = raw.slice(1);
      if (ch === 'main') {
        mentionsMainChannel = true;
      } else {
        channelSet.add(ch);
      }
    } else if (raw === 'all') {
      broadcastAll = true;
    } else if (raw === 'lead') {
      mentionsSet.add('coordinator');
    } else {
      mentionsSet.add(raw);
    }
  }

  const trimmed = text.trim();
  const strippedLeadingMentions = trimmed.replace(/^(?:@[#a-z0-9_-]+\s+)+/i, '');
  const isDone =
    /^\[done\](?:\s|$|:)/i.test(trimmed) || /^\[done\](?:\s|$|:)/i.test(strippedLeadingMentions);
  const isStall = /\[stall\]/i.test(text);

  let screenshot: SwarmScreenshotFlag | undefined;
  const shotMatch = SCREENSHOT_LINE_REGEX.exec(text);
  if (shotMatch && shotMatch[1] && shotMatch[2]) {
    screenshot = {
      path: shotMatch[1].trim(),
      caption: shotMatch[2].trim(),
    };
  }

  return {
    mentions: [...mentionsSet],
    channelMentions: [...channelSet],
    broadcastAll,
    mentionsMainChannel,
    isDone,
    isStall,
    ...(screenshot !== undefined ? { screenshot } : {}),
  };
}

export class SwarmBoard {
  private messages: SwarmBoardMessage[] = [];
  private channels = new Map<string, SwarmChannelInfo>();

  constructor(initialMessages?: SwarmBoardMessage[], initialChannels?: SwarmChannelInfo[]) {
    this.channels.set('main', {
      name: 'main',
      topic: 'Cross-swarm coordination, decisions, and final results',
      createdBy: 'coordinator',
      createdAt: new Date().toISOString(),
      archived: false,
    });
    if (initialChannels) {
      for (const ch of initialChannels) {
        this.channels.set(ch.name, { ...ch });
      }
    }
    if (initialMessages) {
      this.messages = initialMessages.map((m) => ({ ...m }));
    }
  }

  get headSeq(): number {
    return this.messages.length;
  }

  allMessages(): readonly SwarmBoardMessage[] {
    return this.messages;
  }

  allChannels(): SwarmChannelInfo[] {
    return [...this.channels.values()];
  }

  getChannel(name: string): SwarmChannelInfo | undefined {
    return this.channels.get(name);
  }

  createChannel(name: string, topic: string, createdBy: string): SwarmChannelInfo {
    validateChannelName(name);
    if (this.channels.has(name)) {
      throw new Error(`Channel "#${name}" already exists.`);
    }
    const info: SwarmChannelInfo = {
      name,
      topic: topic.trim() || `Work area #${name}`,
      createdBy,
      createdAt: new Date().toISOString(),
      archived: false,
    };
    this.channels.set(name, info);
    return info;
  }

  archiveChannel(name: string): SwarmChannelInfo {
    if (name === 'main') {
      throw new Error('Channel "#main" cannot be archived.');
    }
    const existing = this.channels.get(name);
    if (!existing) {
      throw new Error(`Channel "#${name}" does not exist.`);
    }
    existing.archived = true;
    return existing;
  }

  publicChannels(members: Iterable<SwarmMemberRecord>): SwarmChannelPublic[] {
    const counts = new Map<string, number>();
    for (const ch of this.channels.keys()) counts.set(ch, 0);
    for (const m of members) {
      if (m.state === 'killed') continue;
      counts.set('main', (counts.get('main') ?? 0) + 1);
      for (const ch of m.channels) {
        if (ch !== 'main' && counts.has(ch)) {
          counts.set(ch, (counts.get(ch) ?? 0) + 1);
        }
      }
    }
    return [...this.channels.values()].map((ch) => ({
      name: ch.name,
      topic: ch.topic,
      createdBy: ch.createdBy,
      archived: ch.archived,
      subscriberCount: counts.get(ch.name) ?? 0,
    }));
  }

  post(author: string, text: string, channel = 'main', nowMs = Date.now()): SwarmBoardMessage {
    const trimmed = text.trim();
    if (!trimmed) {
      throw new Error('post_message text cannot be empty.');
    }
    const chInfo = this.channels.get(channel);
    if (!chInfo) {
      throw new Error(`Unknown channel "#${channel}". Create it first or post to "main".`);
    }
    if (chInfo.archived) {
      throw new Error(`Channel "#${channel}" is archived and no longer accepts posts.`);
    }

    const parsed = parsePostMetadata(trimmed);
    if (parsed.mentionsMainChannel) {
      throw new Error('"@#main" is refused — use "@all" to wake the entire swarm.');
    }

    const seq = this.messages.length + 1;
    const msg: SwarmBoardMessage = {
      seq,
      author,
      channel,
      text: trimmed,
      timestamp: new Date(nowMs).toISOString(),
      timeMs: nowMs,
      mentions: parsed.mentions,
      channelMentions: parsed.channelMentions,
      broadcastAll: parsed.broadcastAll,
      isDone: parsed.isDone,
      isStall: parsed.isStall,
      ...(parsed.screenshot !== undefined ? { screenshot: parsed.screenshot } : {}),
    };
    this.messages.push(msg);
    return msg;
  }

  canMemberSeeChannel(
    memberName: string,
    memberChannels: readonly string[],
    msg: SwarmBoardMessage,
  ): boolean {
    if (isPrivilegedObserver(memberName)) return true;
    if (msg.channel === 'main') return true;
    if (memberChannels.includes(msg.channel)) return true;
    // Cross-channel direct @mention or @all also makes that specific post visible to its target!
    if (msg.broadcastAll) return true;
    if (msg.mentions.includes(memberName)) return true;
    return false;
  }

  read(options: {
    viewerName: string;
    viewerChannels: readonly string[];
    viewerGroupPrefix?: string;
    since?: number;
    limit?: number;
    channel?: string;
  }): { headSeq: number; hasMore: boolean; messages: SwarmBoardMessage[] } {
    const since = Math.max(0, Math.floor(options.since ?? 0));
    const limit = Math.min(500, Math.max(1, Math.floor(options.limit ?? 100)));
    const channelFilter = options.channel?.trim();

    let filtered: SwarmBoardMessage[];
    if (channelFilter === '*') {
      filtered = this.messages.filter((m) => m.seq > since);
    } else if (channelFilter !== undefined && channelFilter !== '') {
      if (!this.channels.has(channelFilter)) {
        throw new Error(`Unknown channel "#${channelFilter}".`);
      }
      filtered = this.messages.filter((m) => m.seq > since && m.channel === channelFilter);
    } else {
      filtered = this.messages.filter(
        (m) =>
          m.seq > since &&
          (this.canMemberSeeChannel(options.viewerName, options.viewerChannels, m) ||
            (options.viewerGroupPrefix !== undefined &&
              m.mentions.includes(options.viewerGroupPrefix))),
      );
    }

    const hasMore = filtered.length > limit;
    const slice = hasMore ? filtered.slice(0, limit) : filtered;
    return {
      headSeq: this.messages.length,
      hasMore,
      messages: slice,
    };
  }

  doesPostWakeMember(msg: SwarmBoardMessage, member: SwarmMemberRecord): boolean {
    if (member.state === 'killed') return false;
    if (msg.author === member.name) return false;
    if (msg.seq <= member.waitSince) return false;

    // 1. Direct @name or @groupPrefix mention (crosses channels)
    if (msg.mentions.includes(member.name)) return true;
    if (member.groupPrefix !== undefined && msg.mentions.includes(member.groupPrefix)) return true;

    // 2. @all broadcast (wakes everyone except narrator? Narrator uses wakeMode='all' anyway)
    if (msg.broadcastAll) return true;

    // 3. @#channel mention: wakes subscribers + privileged observers if channel exists & is not archived
    for (const chName of msg.channelMentions) {
      const ch = this.channels.get(chName);
      if (!ch || ch.archived) continue;
      if (isPrivilegedObserver(member.name) || member.channels.includes(chName)) {
        return true;
      }
    }

    // 4. mentions_only: false (wakeMode === 'all'): wakes for any post in main or member's channels (or any channel for privileged)
    if (member.wakeMode === 'all') {
      if (isPrivilegedObserver(member.name)) return true;
      if (msg.channel === 'main' || member.channels.includes(msg.channel)) return true;
    }

    return false;
  }

  matchingUnreadForMember(member: SwarmMemberRecord): SwarmBoardMessage[] {
    const startSeq = Math.max(member.waitSince, member.lastDeliveredSeq);
    const triggers = this.messages.filter(
      (m) => m.seq > startSeq && this.doesPostWakeMember(m, member),
    );
    if (triggers.length === 0) return [];

    // Once woken, deliver all visible unread messages from OTHER members since startSeq
    return this.messages.filter(
      (m) =>
        m.seq > startSeq &&
        m.author !== member.name &&
        (this.canMemberSeeChannel(member.name, member.channels, m) ||
          (member.groupPrefix !== undefined && m.mentions.includes(member.groupPrefix)) ||
          this.doesPostWakeMember(m, member)),
    );
  }
}
