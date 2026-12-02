export interface DerivedBoardResult {
  messages: Array<Record<string, unknown>>;
  posts: Map<
    string,
    { posts: number; lastPostSeq: number; lastPostTime: string; lastPostTs: number | null }
  >;
  edgeList: Array<{ from: string; to: string; count: number; direct: number; viaAll: number }>;
  channels: Array<{ name: string; topic: string; created_by: string; archived: boolean }>;
  posted: Array<{ path: string; seq: number; caption: string; dataUrl?: string }>;
  rosterToken: string;
  summary: Record<string, unknown>;
}

export function parsePositiveInt(v: unknown): number;
export function narratorRefSeqs(attention: unknown): number[];
export function findFirstUnreadSeq(
  snap: Record<string, unknown>,
  member: string | null,
  unseenList: number[] | undefined,
  endOffset?: number,
): number;
export function prefixViewKey(snap: Record<string, unknown>, endOffset: number): string;
export function buildPinnedMessages(
  snap: Record<string, unknown>,
  startOffset: number,
): Array<Record<string, unknown>>;
export function buildTailFields(
  snap: Record<string, unknown>,
  tailCount: number,
): Record<string, unknown> | null;
export function sliceEarlierMessages(
  board: DerivedBoardResult,
  query: Record<string, unknown>,
): Record<string, unknown>;
export function computeDerivedBoard(
  cacheId: string,
  boardKey: string,
  boardEpoch: number,
  roster: { title: string; members: Record<string, Record<string, unknown>> },
  names: string[],
  msgs: Array<Record<string, unknown>>,
  remote: { channels: Array<{ name: string; topic: string; created_by: string; archived: boolean }> | null } | null,
  helpers: {
    roleOf: (name: string, member: Record<string, unknown> | undefined) => string;
    isRoleWorker: (name: string, member: Record<string, unknown> | undefined) => boolean;
    boardTimeMs: (t: unknown) => number | null;
    channelAddressees: (
      roster: { title: string; members: Record<string, Record<string, unknown>> },
      names: string[],
      msgs: Array<Record<string, unknown>>,
      channels: Array<{ name: string; archived?: boolean }>,
    ) => ((idx: number, text: string) => { channels: string[]; members: string[] } | null) | null;
    appendPostedFrames:
      | ((
          out: Map<string, { path: string; seq: number; caption: string; dataUrl?: string }>,
          roster: { members?: Record<string, Record<string, unknown>> },
          msgs: Array<Record<string, unknown>>,
        ) => void)
      | null;
    maxPostedFrames: number;
  },
): DerivedBoardResult;
