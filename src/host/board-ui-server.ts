import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, extname, isAbsolute, join, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Context } from '@deepseek-ai/cordis';
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session';
import {
  buildPinnedMessages,
  buildTailFields,
  computeDerivedBoard,
  findFirstUnreadSeq,
  narratorRefSeqs,
  parsePositiveInt,
  prefixViewKey,
  sliceEarlierMessages,
  type DerivedBoardResult,
} from '../../assets/swarm_board/board_cache.mjs';
import {
  activeAt,
  ALL,
  channelMentions,
  channelsAt,
  currentChannels,
  effectiveChannels,
  MAIN,
  memberView,
  visibleUnread,
} from '../../assets/swarm_board/channels.mjs';
import { getSessionEvents, getSessionSeedLength } from './dsh-compat.ts';
import type { SwarmInstance, SwarmRuntimeService } from './swarm-manager.ts';
import type { SwarmMemberRecord } from './types.ts';

const ASSETS_DIR = fileURLToPath(new URL('../../assets/swarm_board', import.meta.url));

const VIEW_MAX_BYTES = 256 * 1024;
const MAX_POSTED_FRAMES = 24;
const MAX_FRAME_BYTES = 8 * 1024 * 1024;
const STUCK_MS = 10 * 60 * 1000;
const QUOTA_RE = /quota|exhausted|rate.?limit|resource_exhausted|429/i;
const NARRATOR_RE = /^narrator(?:-(\d+))?$/;
const MONITOR_RE = /^monitor(?:-\d+)?$/;
const SAFE_SESSION_ID_RE = /^[A-Za-z0-9_.:-]{2,160}$/;

const STATIC_ASSETS: Record<string, { file: string; contentType: string }> = {
  '/preload.js': { file: 'preload.js', contentType: 'text/javascript; charset=utf-8' },
  '/styles.css': { file: 'styles.css', contentType: 'text/css; charset=utf-8' },
  '/hive.css': { file: 'hive.css', contentType: 'text/css; charset=utf-8' },
  '/gif.js': { file: 'gif.js', contentType: 'text/javascript; charset=utf-8' },
  '/hive.js': { file: 'hive.js', contentType: 'text/javascript; charset=utf-8' },
  '/app.js': { file: 'app.js', contentType: 'text/javascript; charset=utf-8' },
  '/narrator_bootstrap.js': {
    file: 'narrator_bootstrap.js',
    contentType: 'text/javascript; charset=utf-8',
  },
};

const FRAME_EXT_MIMES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

const SHOT_LINE_RE =
  /^\s*(?:[-*]\s*)?screenshot:\s*`?((?:\/|[A-Za-z]:[\\/])[^\s`|]+\.(?:png|jpe?g|webp))`?\s*(?:\|\s*(.+?))?\s*$/gim;

function normalizeUiFramePath(rawPath: string): string {
  const forward = rawPath.trim().replace(/\\/g, '/');
  if (forward.startsWith('/')) return forward;
  if (/^[A-Za-z]:\//.test(forward)) return `/${forward}`;
  return `/${forward}`;
}

function fromUiFramePath(uiPath: string): string {
  if (/^\/[A-Za-z]:\//.test(uiPath)) {
    return uiPath.slice(1);
  }
  return uiPath;
}

function roleOfMember(name: string, m?: Record<string, unknown>): string {
  const stored = typeof m?.role === 'string' ? m.role : '';
  if (stored && stored !== 'worker') return stored;
  if (name === 'coordinator') return 'coordinator';
  if (NARRATOR_RE.test(name)) return 'narrator';
  if (MONITOR_RE.test(name)) return 'monitor';
  return stored || 'worker';
}

function isRoleWorker(name: string, m?: Record<string, unknown>): boolean {
  const r = roleOfMember(name, m);
  return r === 'narrator' || r === 'monitor';
}

function narratorRank(name: string, m?: Record<string, unknown>): number {
  if (roleOfMember(name, m) !== 'narrator') return -1;
  const match = NARRATOR_RE.exec(name) || /-(\d+)$/.exec(name);
  return match?.[1] ? Number(match[1]) : 1;
}

function pickNarrator(roster: { members: Record<string, Record<string, unknown>> }): string | null {
  let live: { name: string; rank: number } | null = null;
  let dead: { name: string; rank: number } | null = null;
  for (const [name, m] of Object.entries(roster.members)) {
    if (!m || typeof m !== 'object') continue;
    const rank = narratorRank(name, m);
    if (rank < 0) continue;
    if (m.killed) {
      if (!dead || rank > dead.rank) dead = { name, rank };
    } else if (!live || rank > live.rank) {
      live = { name, rank };
    }
  }
  return (live || dead)?.name ?? null;
}

function boardTimeMs(t: unknown): number | null {
  if (typeof t === 'number' && Number.isFinite(t)) return t;
  if (typeof t !== 'string' || !t) return null;
  const ms = Date.parse(t.includes('T') ? t : t.replace(' ', 'T'));
  return Number.isFinite(ms) ? ms : null;
}

function oneLine(s: unknown, maxLen = 96): string {
  const out = String(s ?? '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return out.length > maxLen ? `${out.slice(0, maxLen - 1).trimEnd()}…` : out;
}

const BOARD_TOOL_ACTIVITY: Record<string, string> = {
  swarm_wait: 'Waiting for posts',
  read_board: 'Reading the board',
  post_message: 'Posting to the board',
};

function describeDshToolCall(name: string, rawArgs: string): string {
  if (!name) return '';
  if (BOARD_TOOL_ACTIVITY[name]) return BOARD_TOOL_ACTIVITY[name]!;
  let args: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(rawArgs);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      args = parsed as Record<string, unknown>;
    }
  } catch {
    // ignore unparseable args
  }

  const summary =
    (typeof args.description === 'string' && args.description) ||
    (typeof args.toolSummary === 'string' && args.toolSummary) ||
    (typeof args.summary === 'string' && args.summary);
  if (summary) return oneLine(summary);

  const fileTarget =
    (typeof args.file_path === 'string' && args.file_path) ||
    (typeof args.path === 'string' && args.path) ||
    (typeof args.Path === 'string' && args.Path) ||
    (typeof args.TargetFile === 'string' && args.TargetFile);

  if (fileTarget) {
    const verbMap: Record<string, string> = {
      read: 'Read',
      read_file: 'Read',
      write: 'Write',
      write_file: 'Write',
      edit: 'Edit',
      edit_file: 'Edit',
      multi_edit: 'Edit',
    };
    const verb = verbMap[name];
    if (verb) return `${verb} ${basename(fileTarget)}`;
  }

  if ((name === 'bash' || name === 'shell' || name === 'run_command') && typeof args.command === 'string') {
    return oneLine(`Run: ${args.command}`, 72);
  }
  if ((name === 'grep' || name === 'code_search') && typeof args.pattern === 'string') {
    return oneLine(`Search ${args.pattern}`);
  }
  if (name === 'glob' && typeof args.pattern === 'string') {
    return oneLine(`Glob ${args.pattern}`);
  }
  if (name === 'swarm' && typeof args.action === 'string') {
    return oneLine(`swarm ${args.action} ${typeof args.name === 'string' ? args.name : ''}`);
  }
  if (name === 'todo_write' && Array.isArray(args.todos)) {
    const activeTodo = (args.todos as Array<Record<string, unknown>>).find(
      (t) => t?.status === 'in_progress' && typeof t?.content === 'string',
    );
    if (activeTodo) return oneLine(activeTodo.content);
  }
  return name;
}

function thinkingHeading(thinking: string): string {
  if (!thinking) return '';
  const hs = [...thinking.matchAll(/(?:^|\n)\s*\*\*([^*\n]{3,96})\*\*\s*(?=\n|$)/g)];
  return hs.length ? oneLine(hs[hs.length - 1]![1]) : '';
}

function replyQuestion(text: string): string {
  const plain = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^[ \t]*<details\b[\s\S]*?<\/details>/gim, ' ')
    .replace(/^[ \t]*>.*$/gm, ' ')
    .replace(/^[ \t]*\|.*\|[ \t]*$/gm, ' ')
    .replace(/^[ \t]*#{1,6}\s+.*$/gm, ' ')
    .replace(/`([^`\n]*)`/g, (_, s: string) => s.replace(/[?？]/g, ''))
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/"[^"\n]*"|“[^”\n]*”/g, ' ')
    .replace(/\*\*|__/g, '');
  const qs = plain
    .split(/\n+|(?<=[.!?。！？])\s*/)
    .map((x) => x.replace(/^[\s*-]+/, '').trim())
    .filter((x) => /[?？]$/.test(x) && x.length > 2);
  return qs.length ? oneLine(qs[qs.length - 1], 200) : '';
}

interface MemberSessionSummary {
  key: string;
  steps: number;
  activity: string;
  activityKind: 'tool' | 'thinking' | '';
  idle: boolean;
  replied: boolean;
  replyAsk: string;
  failure: { kind: 'quota' | 'error'; text: string } | null;
  mtime: number;
}

interface CachedFileRecord {
  mtime: number;
  size: number;
  ino: number;
  text: string | null;
  tooLarge: boolean;
}

const fileReadCache = new Map<string, CachedFileRecord>();

function readCachedFile(filePath: string, maxBytes = VIEW_MAX_BYTES): CachedFileRecord {
  try {
    const st = statSync(filePath);
    const prev = fileReadCache.get(filePath);
    if (prev && prev.mtime === st.mtimeMs && prev.size === st.size && prev.ino === st.ino) {
      return prev;
    }
    const tooLarge = st.size > maxBytes;
    const text = tooLarge ? null : readFileSync(filePath, 'utf8');
    const next: CachedFileRecord = {
      mtime: st.mtimeMs,
      size: st.size,
      ino: st.ino,
      text,
      tooLarge,
    };
    if (fileReadCache.size > 256) {
      const firstKey = fileReadCache.keys().next().value;
      if (firstKey !== undefined) fileReadCache.delete(firstKey);
    }
    fileReadCache.set(filePath, next);
    return next;
  } catch {
    fileReadCache.delete(filePath);
    return { mtime: 0, size: -1, ino: 0, text: null, tooLarge: false };
  }
}

const viewParseCache = new Map<
  string,
  {
    key: string;
    error: string;
    good: { json: Record<string, unknown>; mtime: number; refs: number[] } | null;
  }
>();

function readSwarmViewFiles(swarmId: string, viewDir: string) {
  const jf = readCachedFile(join(viewDir, 'view.json'), VIEW_MAX_BYTES);
  const hf = readCachedFile(join(viewDir, 'view.html'), VIEW_MAX_BYTES);

  let json: Record<string, unknown> | null = null;
  let jsonMtime = 0;
  let jsonError = '';
  let refs: number[] = [];

  if (jf.size < 0) {
    viewParseCache.delete(swarmId);
  } else {
    const key = `${jf.mtime}:${jf.size}:${jf.ino}`;
    let cached = viewParseCache.get(swarmId);
    if (!cached || cached.key !== key) {
      let parsed: Record<string, unknown> | null = null;
      let err = '';
      if (jf.tooLarge) {
        err = 'too_large';
      } else {
        try {
          const v = JSON.parse(jf.text ?? '');
          if (v && typeof v === 'object' && !Array.isArray(v)) {
            parsed = v as Record<string, unknown>;
          } else {
            err = 'invalid';
          }
        } catch {
          err = 'invalid';
        }
      }
      const good = parsed
        ? { json: parsed, mtime: jf.mtime, refs: narratorRefSeqs(parsed.attention) }
        : cached?.good ?? null;
      cached = { key, error: err, good };
      viewParseCache.set(swarmId, cached);
    }
    json = cached.good?.json ?? null;
    jsonMtime = cached.good?.mtime ?? 0;
    jsonError = cached.error;
    refs = cached.good?.refs ?? [];
  }

  let htmlError = '';
  if (hf.tooLarge) htmlError = 'too_large';
  else if (hf.size >= 0 && !hf.text?.trim()) htmlError = 'empty';

  return {
    etag: `${viewDir}|${jf.mtime}:${jf.size}:${jf.ino}|${hf.mtime}:${hf.size}:${hf.ino}`,
    refs,
    rawJson: jf.text ?? '',
    view: {
      exists: jf.size >= 0 || hf.size >= 0,
      dir: viewDir,
      source: 'swarm',
      json,
      jsonMtime,
      jsonError,
      html: htmlError ? null : hf.text,
      htmlKey: hf.size < 0 ? '' : `${viewDir}|${hf.mtime}:${hf.size}`,
      htmlMtime: hf.size < 0 ? 0 : hf.mtime,
      htmlError,
    },
  };
}

function channelAddressees(
  roster: { title: string; members: Record<string, Record<string, unknown>> },
  names: string[],
  msgs: Array<Record<string, unknown>>,
  channels: Array<{ name: string; archived?: boolean }>,
) {
  if (!channels.length || !msgs.some((m) => String(m.text ?? '').includes('@#'))) return null;
  const active = activeAt(channels, msgs);
  const sets = new Map<string, string[][]>(
    names.map((n) => {
      const m = roster.members[n]!;
      const role = typeof m.role === 'string' ? m.role : '';
      const current = currentChannels(
        n,
        Array.isArray(m.channels) ? (m.channels as string[]) : null,
        msgs,
      );
      return [n, channelsAt(n, current, msgs).map((set) => effectiveChannels(role, set, n))];
    }),
  );
  return (i: number, text: string) => {
    const chans = channelMentions(text).filter((c) => c !== MAIN && active[i]?.(c));
    if (!chans.length) return null;
    const members = names.filter((n) => {
      const set = sets.get(n)?.[i] ?? [];
      return set.includes(ALL) || chans.some((c) => set.includes(c));
    });
    return { channels: chans, members };
  };
}

export class BoardUiService {
  private readonly ctx: Context;
  private readonly swarms: SwarmRuntimeService;
  private cachedEmbeddedHtml: string | null = null;
  private cachedBootstrapJs: string | null = null;
  private readonly sessionSummaries = new Map<string, { seq: number; state: string; err: string; summary: MemberSessionSummary }>();

  constructor(ctx: Context, swarms: SwarmRuntimeService) {
    this.ctx = ctx;
    this.swarms = swarms;
  }

  getEmbeddedBundle(): { htmlTemplate: string; narratorBootstrapJs: string } {
    if (!this.cachedEmbeddedHtml || !this.cachedBootstrapJs) {
      const rawHtml = readFileSync(join(ASSETS_DIR, 'index.html'), 'utf8');
      const stylesCss = readFileSync(join(ASSETS_DIR, 'styles.css'), 'utf8');
      const hiveCss = readFileSync(join(ASSETS_DIR, 'hive.css'), 'utf8');
      const preloadJs = readFileSync(join(ASSETS_DIR, 'preload.js'), 'utf8');
      const gifJs = readFileSync(join(ASSETS_DIR, 'gif.js'), 'utf8');
      const hiveJs = readFileSync(join(ASSETS_DIR, 'hive.js'), 'utf8');
      const appJs = readFileSync(join(ASSETS_DIR, 'app.js'), 'utf8');
      this.cachedBootstrapJs = readFileSync(join(ASSETS_DIR, 'narrator_bootstrap.js'), 'utf8');

      const toDataScript = (code: string) =>
        `<script src="data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}"></script>`;

      this.cachedEmbeddedHtml = rawHtml
        .replace(
          '<script src="./preload.js"></script>',
          () =>
            `<script id="dsh-swarm-init" type="application/json">__DSH_SWARM_INIT__</script>\n  ${toDataScript(preloadJs)}`,
        )
        .replace(
          '<link rel="stylesheet" href="./styles.css">',
          () => `<style>\n${stylesCss}\n</style>`,
        )
        .replace(
          '<link rel="stylesheet" href="./hive.css">',
          () => `<style>\n${hiveCss}\n</style>`,
        )
        .replace('<script src="./gif.js"></script>', () => toDataScript(gifJs))
        .replace('<script src="./hive.js"></script>', () => toDataScript(hiveJs))
        .replace('<script src="./app.js"></script>', () => toDataScript(appJs));
    }
    return {
      htmlTemplate: this.cachedEmbeddedHtml,
      narratorBootstrapJs: this.cachedBootstrapJs,
    };
  }

  handleUiFetch(
    rawUrlPath: string,
    fallbackSessionId = '',
  ): { status: number; contentType: string; body: string } {
    const parsed = new URL(rawUrlPath.startsWith('/') ? rawUrlPath : `/${rawUrlPath}`, 'http://swarm.local');
    const pathname = parsed.pathname.replace(/^\/swarm-ui/, '') || '/';
    const query = Object.fromEntries(parsed.searchParams.entries());
    if (!query.conversationId && fallbackSessionId) {
      query.conversationId = fallbackSessionId;
    }

    if (pathname === '/' || pathname === '/index.html') {
      const html = readFileSync(join(ASSETS_DIR, 'index.html'), 'utf8');
      return { status: 200, contentType: 'text/html; charset=utf-8', body: html };
    }

    const staticHit = STATIC_ASSETS[pathname];
    if (staticHit) {
      return {
        status: 200,
        contentType: staticHit.contentType,
        body: readFileSync(join(ASSETS_DIR, staticHit.file), 'utf8'),
      };
    }

    if (pathname === '/api/swarm') {
      const data = this.handleApiSwarm(query);
      return {
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify(data),
      };
    }

    if (pathname === '/api/swarm/messages') {
      const data = this.handleApiMessages(query);
      return {
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify(data),
      };
    }

    if (pathname === '/api/swarm/raw') {
      const data = this.handleApiRaw(query);
      return {
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify(data),
      };
    }

    return {
      status: 404,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({ error: `Unknown path ${pathname}` }),
    };
  }

  registerWebServerRoutes(webServer: {
    register: (route: {
      kind: 'exact' | 'prefix';
      path: string;
      handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;
    }) => () => void;
  }): () => void {
    return webServer.register({
      kind: 'prefix',
      path: '/swarm-ui',
      handler: (req, res) => {
        if (!this.isTrustedGetRequest(req)) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Forbidden');
          return;
        }
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Method Not Allowed');
          return;
        }

        const rawUrl = req.url ?? '/swarm-ui/';
        // Redirect bare `/swarm-ui` (without trailing slash) so `./styles.css` resolves inside `/swarm-ui/`
        const qIdx = rawUrl.indexOf('?');
        const barePath = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;
        const search = qIdx >= 0 ? rawUrl.slice(qIdx) : '';
        if (barePath === '/swarm-ui') {
          res.writeHead(302, { Location: `/swarm-ui/${search}` });
          res.end();
          return;
        }

        if (barePath === '/swarm-ui/api/frame') {
          const parsed = new URL(rawUrl, 'http://swarm.local');
          const frame = this.readFrameFile(
            parsed.searchParams.get('conversationId') ?? '',
            parsed.searchParams.get('path') ?? '',
          );
          if (!frame) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Not Found');
            return;
          }
          res.writeHead(200, {
            'Content-Type': frame.mimeType,
            'Cache-Control': 'private, max-age=3600',
          });
          res.end(req.method === 'HEAD' ? undefined : frame.bytes);
          return;
        }

        try {
          const result = this.handleUiFetch(rawUrl);
          res.writeHead(result.status, {
            'Content-Type': result.contentType,
            'Cache-Control': 'no-cache',
          });
          res.end(req.method === 'HEAD' ? undefined : result.body);
        } catch (err) {
          res.writeHead(500, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-cache',
          });
          res.end(
            req.method === 'HEAD'
              ? undefined
              : JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
          );
        }
      },
    });
  }

  private isTrustedGetRequest(req: IncomingMessage): boolean {
    const origin = req.headers.origin;
    const host = req.headers.host;
    if (typeof origin === 'string' && origin) {
      try {
        const originHost = new URL(origin).host;
        if (host && originHost !== host) return false;
      } catch {
        return false;
      }
    }
    const secSite = req.headers['sec-fetch-site'];
    if (typeof secSite === 'string' && secSite === 'cross-site') {
      return false;
    }
    return true;
  }

  private lookupLiveSession(member: SwarmMemberRecord): Session | undefined {
    const agents = this.ctx.get('agents');
    const liveAgent = agents?.get(member.sessionId);
    if (liveAgent) return liveAgent.session;
    const sessions = this.ctx.get('sessions');
    return sessions?.get(member.sessionId);
  }

  private summarizeMemberSession(member: SwarmMemberRecord): MemberSessionSummary {
    const errStr = member.lastError ?? '';
    const coldFallback = (): MemberSessionSummary => {
      const failure = errStr
        ? { kind: (QUOTA_RE.test(errStr) ? 'quota' : 'error') as 'quota' | 'error', text: oneLine(errStr, 240) }
        : null;
      return {
        key: `cold:${member.state}:${member.lastReadSeq}:${errStr}`,
        steps: 0,
        activity: '',
        activityKind: '',
        idle: member.state !== 'working',
        replied: false,
        replyAsk: '',
        failure,
        mtime: boardTimeMs(member.lastPostTime) ?? boardTimeMs(member.createdAt) ?? 0,
      };
    };

    try {
      const session = this.lookupLiveSession(member);
      if (!session) return coldFallback();

      const seq = typeof session.seq === 'number' ? session.seq : 0;
      const cached = this.sessionSummaries.get(String(member.sessionId));
      if (cached && cached.seq === seq && cached.state === member.state && cached.err === errStr) {
        return cached.summary;
      }

      const events: readonly SessionEvent[] = getSessionEvents(session);
      const seedLen = getSessionSeedLength(session);
      let steps = 0;
      for (let i = seedLen; i < events.length; i++) {
        if (events[i]?.type === 'step/start') steps++;
      }

    let activity = '';
    let activityKind: 'tool' | 'thinking' | '' = '';
    let latestTurnStartIdx = -1;
    let latestTurnEndIdx = -1;
    let turnErrorText = '';

    for (let i = events.length - 1; i >= seedLen; i--) {
      const ev = events[i]!;
      if (latestTurnEndIdx < 0 && ev.type === 'turn/end') {
        latestTurnEndIdx = i;
        const reason = ev.data.reason;
        if (reason.kind === 'error' && reason.error?.message) {
          turnErrorText = reason.error.message;
        }
      }
      if (ev.type === 'turn/start') {
        latestTurnStartIdx = i;
        break;
      }
    }

    const scanFrom = latestTurnStartIdx >= 0 ? latestTurnStartIdx : seedLen;
    for (let i = events.length - 1; i >= scanFrom; i--) {
      const ev = events[i]!;
      if (ev.type === 'tool/call') {
        if (ev.data.name === 'swarm_wait') {
          break;
        }
        const label = describeDshToolCall(ev.data.name, ev.data.arguments);
        if (label) {
          activity = label;
          activityKind = 'tool';
          break;
        }
      } else if (ev.type === 'assistant/message') {
        const blocks = ev.data.message.content;
        for (let b = blocks.length - 1; b >= 0; b--) {
          const blk = blocks[b] as { type?: string; text?: string; thinking?: string } | undefined;
          const reasoningText =
            blk && (blk.type === 'reasoning' || blk.type === 'thinking')
              ? (typeof blk.text === 'string' ? blk.text : typeof blk.thinking === 'string' ? blk.thinking : '')
              : '';
          if (reasoningText) {
            const h = thinkingHeading(reasoningText);
            if (h) {
              activity = h;
              activityKind = 'thinking';
              break;
            }
          }
        }
        if (activity) break;
      } else if (ev.type === 'todo/write') {
        const activeTodo = ev.data.todos.find((t) => t.status === 'in_progress');
        if (activeTodo) {
          activity = oneLine(activeTodo.content);
          activityKind = 'tool';
          break;
        }
      }
    }

    const turnClosed =
      latestTurnStartIdx < 0 || (latestTurnEndIdx > latestTurnStartIdx);
    const idle = member.state !== 'working' && turnClosed;

    let replied = false;
    let replyAsk = '';
    if (idle && latestTurnEndIdx >= 0) {
      let sawToolCallInFinalStep = false;
      for (let i = latestTurnEndIdx - 1; i >= scanFrom; i--) {
        const ev = events[i]!;
        if (ev.type === 'tool/call') {
          sawToolCallInFinalStep = true;
          break;
        }
        if (ev.type === 'assistant/message' && !ev.data.interrupted) {
          if (!sawToolCallInFinalStep) {
            const textParts = ev.data.message.content
              .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
              .map((b) => b.text)
              .join('\n')
              .trim();
            if (textParts) {
              replied = true;
              replyAsk = replyQuestion(textParts);
            }
          }
          break;
        }
      }
    }

    const combinedErr = errStr || (idle ? turnErrorText : '');
    const failure = combinedErr
      ? {
          kind: (QUOTA_RE.test(combinedErr) ? 'quota' : 'error') as 'quota' | 'error',
          text: oneLine(combinedErr, 240),
        }
      : null;

    const mtime = events.length > 0 ? events[events.length - 1]!.time : Date.now();
    const summary: MemberSessionSummary = {
      key: `${seq}:${member.state}:${combinedErr}`,
      steps,
      activity,
      activityKind,
      idle,
      replied,
      replyAsk,
      failure,
      mtime,
    };
      this.sessionSummaries.set(String(member.sessionId), {
        seq,
        state: member.state,
        err: errStr,
        summary,
      });
      return summary;
    } catch {
      return coldFallback();
    }
  }

  private buildRosterAndMsgs(instance: SwarmInstance) {
    this.swarms.syncLiveStatesForUi(instance);
    const membersObj: Record<string, Record<string, unknown>> = {};
    for (const m of instance.members.values()) {
      const role = roleOfMember(m.name);
      const nonMainChans = m.channels.filter((c) => c !== 'main');
      const storedChannels =
        role === 'coordinator' || role === 'narrator' || role === 'monitor'
          ? null
          : nonMainChans;
      membersObj[m.name] = {
        conversation_id: String(m.sessionId),
        model: `${m.provider}/${m.model}`,
        role,
        wake_mode: m.wakeMode === 'all' ? 'anything' : 'mentions',
        wait_since: m.waitSince,
        last_read_seq: m.lastReadSeq,
        killed: m.state === 'killed',
        workspace_mode: m.workspaceMode,
        workspace: m.workspacePath,
        ...(storedChannels !== null ? { channels: storedChannels } : {}),
      };
    }

    const rawMsgs = instance.board.allMessages().map((m) => ({
      seq: m.seq,
      agent: m.author,
      text: m.text,
      time: m.timestamp,
      ...(m.channel !== 'main' ? { channel: m.channel } : {}),
    }));

    const nonMainChannels = instance.board
      .allChannels()
      .filter((c) => c.name !== 'main')
      .map((c) => ({
        name: c.name,
        topic: c.topic,
        created_by: c.createdBy,
        archived: c.archived,
      }));

    const roster = {
      title: instance.title || 'Swarm',
      members: membersObj,
    };

    return { roster, rawMsgs, nonMainChannels };
  }

  private computeDerived(instance: SwarmInstance): DerivedBoardResult {
    const { roster, rawMsgs, nonMainChannels } = this.buildRosterAndMsgs(instance);
    const names = Object.keys(roster.members);
    const chanSig = nonMainChannels
      .map((c) => `${c.name}:${c.archived ? 1 : 0}:${c.topic}`)
      .join('|');
    const boardKey = `${instance.swarmId}:${rawMsgs.length}:${instance.board.headSeq}:${chanSig}`;

    const appendPostedFrames = (
      out: Map<string, { path: string; seq: number; caption: string; dataUrl?: string }>,
      r: { members?: Record<string, Record<string, unknown>> },
      msgs: Array<Record<string, unknown>>,
    ) => {
      for (const m of msgs) {
        const who = r.members?.[String(m.agent ?? '')];
        if (!who || who.role === 'coordinator' || isRoleWorker(String(m.agent ?? ''), who)) {
          continue;
        }
        for (const g of String(m.text ?? '').matchAll(SHOT_LINE_RE)) {
          const uiPath = normalizeUiFramePath(g[1]!);
          const frameData = this.readFrameDataUrlForInstance(instance, uiPath);
          out.delete(uiPath);
          out.set(uiPath, {
            path: uiPath,
            seq: Number(m.seq) || 0,
            caption: String(g[2] || '').slice(0, 80),
            ...(frameData ? { dataUrl: frameData } : {}),
          });
        }
      }
    };

    return computeDerivedBoard(
      `dsh:${instance.swarmId}`,
      boardKey,
      0,
      roster,
      names,
      rawMsgs,
      nonMainChannels.length ? { channels: nonMainChannels } : null,
      {
        roleOf: roleOfMember,
        isRoleWorker,
        boardTimeMs,
        channelAddressees,
        appendPostedFrames,
        maxPostedFrames: MAX_POSTED_FRAMES,
      },
    );
  }

  private synthesizeAutoPlanIfGrouped(instance: SwarmInstance): Record<string, unknown> | null {
    const workers = [...instance.members.values()].filter(
      (m) => m.name !== 'coordinator' && !isRoleWorker(m.name),
    );
    if (workers.length < 2) return null;

    const nonMainChans = instance.board.allChannels().filter((c) => c.name !== 'main' && !c.archived);
    const prefixGroups = new Map<string, string[]>();
    for (const w of workers) {
      if (w.groupPrefix) {
        const arr = prefixGroups.get(w.groupPrefix) ?? [];
        arr.push(w.name);
        prefixGroups.set(w.groupPrefix, arr);
      }
    }

    // Auto-synthesize threads only when explicit channels or sharded prefixes exist
    if (nonMainChans.length === 0 && prefixGroups.size === 0) {
      return null;
    }

    const tasks: Record<string, string> = {};
    for (const w of workers) {
      tasks[w.name] =
        w.brief
          .split('\n')[0]!
          .replace(/^@[a-z0-9_-]+[\s,:–—-]*/i, '')
          .slice(0, 80) || w.name;
    }

    const threads: Array<{ id: string; title: string; goal: string; tasks: string[] }> = [];
    if (nonMainChans.length > 0) {
      for (const ch of nonMainChans) {
        const chWorkers = workers.filter((w) => w.channels.includes(ch.name)).map((w) => w.name);
        if (chWorkers.length > 0) {
          threads.push({
            id: `ch-${ch.name}`,
            title: `#${ch.name}`,
            goal: ch.topic,
            tasks: chWorkers,
          });
        }
      }
    } else {
      for (const [prefix, names] of prefixGroups) {
        threads.push({
          id: `grp-${prefix}`,
          title: prefix,
          goal: `${names.length} sharded workers`,
          tasks: names,
        });
      }
    }

    if (threads.length === 0) return null;
    return {
      goal: {
        title: instance.title || 'Active Swarm',
        line: `${workers.length} collaborating workers`,
      },
      tasks,
      threads,
    };
  }

  private buildFullSnapshot(instance: SwarmInstance) {
    const id = String(instance.coordinatorId);
    const { roster, rawMsgs, nonMainChannels } = this.buildRosterAndMsgs(instance);
    const names = Object.keys(roster.members);
    const summaries = new Map<string, MemberSessionSummary>();
    for (const name of names) {
      const rec = instance.members.get(name)!;
      summaries.set(name, this.summarizeMemberSession(rec));
    }

    const trKeys = names.map((n) => `${n}:${summaries.get(n)!.key}`).join(',');
    const vf = readSwarmViewFiles(instance.swarmId, instance.swarmViewDir);

    // Enrich narrator reel frames with dataUrl when available so Electron/RPC works seamlessly
    if (vf.view.json && typeof vf.view.json.reel === 'object' && vf.view.json.reel !== null) {
      const reelObj = vf.view.json.reel as { frames?: Array<Record<string, unknown>> };
      if (Array.isArray(reelObj.frames)) {
        reelObj.frames = reelObj.frames.map((f) => {
          if (!f || typeof f.path !== 'string') return f;
          const uiPath = normalizeUiFramePath(f.path);
          const dataUrl = this.readFrameDataUrlForInstance(instance, uiPath);
          return {
            ...f,
            path: uiPath,
            ...(dataUrl ? { dataUrl } : {}),
          };
        });
      }
    }

    const derived = this.computeDerived(instance);
    const { messages, posts, edgeList, channels, posted, rosterToken, summary } = derived;

    const pf = readCachedFile(join(instance.swarmViewDir, 'plan.json'), VIEW_MAX_BYTES);
    let plan: Record<string, unknown> | null = null;
    if (pf.size >= 0 && !pf.tooLarge) {
      try {
        const parsed = JSON.parse(pf.text ?? '');
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          plan = parsed as Record<string, unknown>;
        }
      } catch {
        // ignore malformed plan.json
      }
    }
    if (!plan && !vf.view.json) {
      plan = this.synthesizeAutoPlanIfGrouped(instance);
    }

    const allowedFiles = this.collectAllowedFiles(instance, vf.view.json);
    const now = Date.now();
    const head = rawMsgs.length ? Number(rawMsgs[rawMsgs.length - 1]!.seq) || rawMsgs.length : 0;

    const members = names.map((name) => {
      const m = roster.members[name]!;
      const rec = instance.members.get(name)!;
      const tr = summaries.get(name)!;
      const role = roleOfMember(name, m);
      const last = Number(m.last_read_seq) || 0;

      let unread = Math.max(0, head - last);
      let chanFields: Record<string, unknown> = {};
      if (channels.length) {
        const storedRole = typeof m.role === 'string' ? m.role : '';
        const current = currentChannels(
          name,
          Array.isArray(m.channels) ? (m.channels as string[]) : null,
          rawMsgs,
        );
        unread = visibleUnread(name, storedRole, current, rawMsgs, last, channels);
        chanFields = {
          channels: effectiveChannels(storedRole, current, name).filter(
            (c) => typeof c === 'string',
          ),
        };
      }

      const liveAgent = this.ctx.get('agents')?.get(rec.sessionId);
      const status =
        rec.state === 'killed'
          ? 'killed'
          : liveAgent !== undefined
            ? liveAgent.status === 'running'
              ? 'working'
              : 'waiting'
            : rec.state === 'working' && !tr.idle
              ? 'working'
              : 'waiting';

      return {
        name,
        conversation_id: String(rec.sessionId),
        model: `${rec.provider}/${rec.model}`,
        role,
        wake_mode: m.wake_mode || '',
        status,
        wait_since: Number(m.wait_since) || 0,
        last_read_seq: last,
        unread,
        last_nudged_seq: rec.lastDeliveredSeq,
        last_park_blocked_seq: 0,
        killed: rec.state === 'killed',
        steps: tr.steps,
        activity: tr.activity,
        activityKind: tr.activityKind,
        replied: tr.replied,
        replyAsk: tr.replyAsk,
        narrator: narratorRank(name, m) >= 0,
        roleWorker: isRoleWorker(name, m),
        failure: tr.failure,
        transcriptMtime: tr.mtime,
        workspace_mode: rec.workspaceMode,
        workspace: rec.workspacePath,
        ...(posts.get(name) ?? { posts: 0, lastPostSeq: 0, lastPostTime: '', lastPostTs: null }),
        ...chanFields,
      };
    });

    members.sort(
      (a, b) =>
        (a.role === 'coordinator' ? 0 : 1) - (b.role === 'coordinator' ? 0 : 1) ||
        a.name.localeCompare(b.name),
    );

    const narratorName = pickNarrator(roster);
    const nm = narratorName ? members.find((m) => m.name === narratorName) ?? null : null;
    const narratorState = !nm
      ? 'absent'
      : nm.killed
        ? 'killed'
        : nm.failure
          ? 'paused'
          : nm.status === 'waiting'
            ? 'waiting'
            : 'working';

    const systemAttention: Array<Record<string, unknown>> = [];
    for (const m of members) {
      if (m.killed || m.narrator || m.roleWorker) continue;
      if (m.failure) {
        systemAttention.push({
          id: `sys-${m.name}-${m.failure.kind}`,
          kind: m.failure.kind,
          member: m.name,
          conversation_id: m.conversation_id,
          text: `${m.name}: last step failed (${m.failure.kind === 'quota' ? 'quota' : 'error'})`,
          detail: m.failure.text,
        });
      } else if (m.status === 'working' && m.transcriptMtime && now - m.transcriptMtime > STUCK_MS) {
        systemAttention.push({
          id: `sys-${m.name}-stuck`,
          kind: 'stuck',
          member: m.name,
          conversation_id: m.conversation_id,
          text: `${m.name}: no progress, and not waiting on the board`,
          detail: '',
          since: m.transcriptMtime,
        });
      }
    }

    const stuckSig = systemAttention.map((s) => String(s.id)).join(',');
    const chanSig = nonMainChannels.map((c) => `${c.name}:${c.archived ? 1 : 0}`).join(',');
    const etagRaw = `${instance.swarmId}|${instance.updatedAt}|${head}|${roster.title}|${chanSig}|${trKeys}|${vf.etag}|${pf.mtime}:${pf.size}|${stuckSig}`;

    const out: Record<string, unknown> = {
      id,
      title: instance.title || 'Untitled swarm',
      appData: instance.persistDir,
      dir: instance.swarmViewDir,
      etag: etagRaw,
      head,
      members,
      messages,
      ...(channels.length ? { channels } : {}),
      edges: edgeList,
      narrator: nm
        ? {
            name: nm.name,
            conversation_id: nm.conversation_id,
            state: narratorState,
            reason: nm.failure?.kind ?? '',
            detail: nm.failure?.text ?? '',
            last_read_seq: nm.last_read_seq,
            transcriptMtime: nm.transcriptMtime,
          }
        : null,
      narratorState,
      view: vf.view,
      ...(plan ? { plan } : {}),
      ...(posted.length ? { frames: posted } : {}),
      builtinOverview: true,
      graphTab: true,
      rawTab: true,
      allowedFiles,
      urlHosts: ['localhost', '127.0.0.1', '[::1]'],
      systemAttention,
    };

    Object.defineProperty(out, '_rosterKey', { value: rosterToken });
    Object.defineProperty(out, '_summary', { value: summary });
    Object.defineProperty(out, '_viewRefs', { value: vf.refs });
    return out;
  }

  private readRawFilesForInstance(instance: SwarmInstance) {
    const { roster, rawMsgs } = this.buildRosterAndMsgs(instance);
    const vf = readSwarmViewFiles(instance.swarmId, instance.swarmViewDir);
    return {
      members: JSON.stringify(roster, null, 2),
      board: rawMsgs.map((m) => JSON.stringify(m)).join('\n') + (rawMsgs.length ? '\n' : ''),
      view: vf.rawJson,
    };
  }

  private allowedRootsForInstance(instance: SwarmInstance): string[] {
    const candidates = new Set<string>([
      instance.swarmViewDir,
      instance.workspacesRoot,
      join(tmpdir(), 'dsh-swarm'),
    ]);
    const coord = instance.members.get('coordinator');
    if (coord?.workspacePath) candidates.add(coord.workspacePath);

    const roots: string[] = [];
    for (const c of candidates) {
      try {
        if (existsSync(c)) {
          const rp = realpathSync(c);
          roots.push(rp.endsWith(sep) ? rp : rp + sep);
        }
      } catch {
        // ignore
      }
    }
    return roots;
  }

  private resolveSafeFileUnderInstance(instance: SwarmInstance, rawTarget: string): string | null {
    const candidate = fromUiFramePath(rawTarget.trim());
    if (!candidate || candidate.length > 4096 || !isAbsolute(candidate)) return null;
    if (/[\0%]/.test(candidate)) return null;
    try {
      const real = realpathSync(candidate);
      const st = statSync(real);
      if (!st.isFile()) return null;
      const roots = this.allowedRootsForInstance(instance);
      const realNorm = process.platform === 'win32' ? real.toLowerCase() : real;
      const allowed = roots.some((r) =>
        realNorm.startsWith(process.platform === 'win32' ? r.toLowerCase() : r),
      );
      return allowed ? real : null;
    } catch {
      return null;
    }
  }

  private collectAllowedFiles(
    instance: SwarmInstance,
    viewJson: Record<string, unknown> | null,
  ): Record<string, string> {
    const out: Record<string, string> = {};
    if (!viewJson) return out;
    let seen = 0;
    for (const key of ['attention', 'workstreams', 'milestones', 'risks']) {
      const arr = viewJson[key];
      if (!Array.isArray(arr)) continue;
      for (const item of arr) {
        const actions = (item as { actions?: unknown })?.actions;
        if (!Array.isArray(actions)) continue;
        for (const a of actions) {
          const act = a as { type?: unknown; target?: unknown };
          if (act?.type !== 'file' || typeof act.target !== 'string' || Object.hasOwn(out, act.target)) {
            continue;
          }
          if (++seen > 64) return out;
          const real = this.resolveSafeFileUnderInstance(instance, act.target);
          if (real) out[act.target] = pathToFileURL(real).href;
        }
      }
    }
    return out;
  }

  private readFrameDataUrlForInstance(instance: SwarmInstance, uiPath: string): string | null {
    const ext = extname(uiPath).toLowerCase();
    const mime = FRAME_EXT_MIMES[ext];
    if (!mime) return null;
    const real = this.resolveSafeFileUnderInstance(instance, uiPath);
    if (!real) return null;
    try {
      const st = statSync(real);
      if (st.size > MAX_FRAME_BYTES) return null;
      const b64 = readFileSync(real).toString('base64');
      return `data:${mime};base64,${b64}`;
    } catch {
      return null;
    }
  }

  private readFrameFile(
    convId: string,
    targetPath: string,
  ): { mimeType: string; bytes: Buffer } | null {
    if (!convId || !SAFE_SESSION_ID_RE.test(convId) || !targetPath) return null;
    const resolved = this.swarms.resolveInstanceForSession(convId);
    if (!resolved) return null;
    const ext = extname(targetPath).toLowerCase();
    const mimeType = FRAME_EXT_MIMES[ext];
    if (!mimeType) return null;
    const real = this.resolveSafeFileUnderInstance(resolved.instance, targetPath);
    if (!real) return null;
    try {
      const st = statSync(real);
      if (st.size > MAX_FRAME_BYTES) return null;
      return { mimeType, bytes: readFileSync(real) };
    } catch {
      return null;
    }
  }

  handleApiRaw(query: Record<string, string>) {
    const conv = query.conversationId || '';
    if (!conv || !SAFE_SESSION_ID_RE.test(conv)) {
      return { conversationId: conv || null, swarm: null, raw: null };
    }
    const resolved = this.swarms.resolveInstanceForSession(conv);
    if (!resolved) {
      return { conversationId: conv, swarm: null, raw: null };
    }
    return {
      conversationId: conv,
      swarm: String(resolved.instance.coordinatorId),
      raw: this.readRawFilesForInstance(resolved.instance),
    };
  }

  handleApiMessages(query: Record<string, string>) {
    const conv = query.conversationId || '';
    if (!conv || !SAFE_SESSION_ID_RE.test(conv)) {
      return { conversationId: conv || null, swarm: null, messages: [] };
    }
    const resolved = this.swarms.resolveInstanceForSession(conv);
    if (!resolved) {
      return { conversationId: conv, swarm: null, messages: [] };
    }
    const derived = this.computeDerived(resolved.instance);
    return {
      conversationId: conv,
      swarm: String(resolved.instance.coordinatorId),
      ...sliceEarlierMessages(derived, query),
    };
  }

  handleApiSwarm(query: Record<string, string>) {
    const conv = query.conversationId || '';
    if (!conv || !SAFE_SESSION_ID_RE.test(conv)) {
      return { conversationId: conv || null, swarm: null, member: null };
    }
    const resolved = this.swarms.resolveInstanceForSession(conv);
    if (!resolved) {
      return { conversationId: conv, swarm: null, member: null };
    }

    const { instance, memberName } = resolved;
    const swarm = String(instance.coordinatorId);
    const snap = this.buildFullSnapshot(instance) as Record<string, unknown> & {
      _rosterKey: string;
      _summary: Record<string, unknown>;
      _viewRefs: number[];
      etag: string;
      messages: Array<Record<string, unknown>>;
      members: Array<Record<string, unknown>>;
      channels?: Array<{ name: string; archived?: boolean }>;
    };

    const etag = createHash('sha256')
      .update(`${swarm}|${memberName}|${snap.etag}`)
      .digest('hex')
      .slice(0, 32);

    if (query.etag && query.etag === etag) {
      return { conversationId: conv, swarm, member: memberName, unchanged: true, etag };
    }

    const omitRaw = query.omitRaw === '1' || query.omitRaw === 'true';
    const tailCount = parsePositiveInt(query.tail);

    let unseenObj: { unseen?: number[] } = {};
    if (memberName && snap.channels?.length) {
      const me = snap.members.find((m) => m.name === memberName);
      if (me) {
        const { visible } = memberView(
          String(me.name),
          String(me.role ?? ''),
          Array.isArray(me.channels) ? (me.channels as string[]) : undefined,
          snap.messages,
          snap.channels,
        );
        unseenObj = {
          unseen: snap.messages
            .filter((_, i) => !visible[i])
            .map((m) => Number(m.seq) || 0),
        };
      }
    }

    const base: Record<string, unknown> = {
      conversationId: conv,
      swarm,
      member: memberName,
      ...snap,
      ...(omitRaw ? {} : { raw: this.readRawFilesForInstance(instance) }),
      ...unseenObj,
      etag,
    };

    const hasCursor =
      query.since !== undefined &&
      query.since !== '' &&
      query.known !== undefined &&
      query.known !== '';
    if (!hasCursor && !omitRaw && !tailCount) {
      return base;
    }

    const since = Number(query.since);
    const known = Number(query.known);
    const prefixOk =
      hasCursor &&
      Boolean(query.rosterKey) &&
      query.rosterKey === snap._rosterKey &&
      Number.isInteger(since) &&
      Number.isInteger(known) &&
      since >= 0 &&
      known >= 0 &&
      ((known === 0 && since === 0 && snap.messages.length === 0) ||
        (known > 0 && known <= snap.messages.length && Number(snap.messages[known - 1]?.seq) === since));

    const appendTail = prefixOk ? snap.messages.slice(known) : null;
    const canDelta = Boolean(appendTail) && !appendTail!.some((m) => m.control);
    const prefixLen = canDelta ? known : snap.messages.length;
    const endOffset = tailCount > 0 && prefixLen > tailCount ? prefixLen - tailCount : 0;
    const isTailed = endOffset > 0;
    const viewKey = isTailed ? prefixViewKey(snap, endOffset) : '';
    const tailFields = !canDelta && isTailed ? buildTailFields(snap, tailCount) : null;
    const deltaPins =
      canDelta && isTailed && (query.viewKey ?? '') !== viewKey
        ? { pinnedMessages: buildPinnedMessages(snap, endOffset) }
        : null;
    const firstUnread = isTailed
      ? findFirstUnreadSeq(snap, memberName, unseenObj.unseen, endOffset)
      : 0;

    return {
      ...base,
      rosterKey: snap._rosterKey,
      ...(viewKey ? { viewKey } : {}),
      ...(firstUnread > 0 ? { firstUnreadSeq: firstUnread } : {}),
      ...(canDelta
        ? { messages: appendTail, delta: true, since, ...deltaPins }
        : tailFields || {}),
    };
  }
}
