export const MAIN: 'main';
export const ALL: '*';
export function mentionsOf(text: string, names: string[]): { mentions: string[]; all: boolean };
export function channelOf(msg: Record<string, unknown>): string;
export function controlOf(msg: Record<string, unknown>): Record<string, unknown> | null;
export function effectiveChannels(role: string, set: string[] | null, name: string): string[];
export function channelsAt(
  name: string,
  current: string[] | null,
  msgs: Array<Record<string, unknown>>,
): Array<string[] | null>;
export function channelMentions(text: string): string[];
export function activeAt(
  registry: Array<{ name: string; archived?: boolean }>,
  msgs: Array<Record<string, unknown>>,
): Array<((channel: string) => boolean) | null>;
export function memberView(
  name: string,
  role: string,
  current: string[] | undefined,
  msgs: Array<Record<string, unknown>>,
  registry: Array<{ name: string; archived?: boolean }>,
): { visible: boolean[]; unread: boolean[] };
export function currentChannels(
  name: string,
  stored: string[] | null,
  msgs: Array<Record<string, unknown>>,
): string[] | null;
export function visibleUnread(
  name: string,
  role: string,
  current: string[] | null,
  msgs: Array<Record<string, unknown>>,
  lastRead: number,
  registry: Array<{ name: string; archived?: boolean }>,
): number;
