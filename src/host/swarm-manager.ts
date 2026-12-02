import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, watch, type FSWatcher } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Context } from '@deepseek-ai/cordis';
import type { Agent, AgentHandle, ModelSelectionRef } from '@deepseek-ai/dsh-agent';
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session';

declare module '@deepseek-ai/dsh-session' {
  interface SessionEventMap {
    'swarm/snapshot': Record<string, unknown>;
    'subagent/descriptor': Record<string, unknown>;
    'subagent/catalog': Record<string, unknown>;
  }
}
import {
  applyDelegatedPolicies,
  attachWorkerModelSelection,
  buildSubagentCatalogEntry,
  buildSubagentDescriptor,
  buildUserMessage,
  captureParentPolicies,
  composeWorkerFromParent,
  getDelegationDepth,
  getSessionEvents,
  makeSessionId,
  resolveDshHomeDir,
  swarmNoticeSource,
} from './dsh-compat.ts';
import {
  isPrivilegedObserver,
  SwarmBoard,
  validateChannelName,
  validateWorkerBaseName,
} from './board.ts';
import {
  formatBoardWakeupMessage,
  formatInitialWorkerPrompt,
  formatModelSwitchNotice,
} from './prompts.ts';
import type {
  SwarmAddOptions,
  SwarmBoardMessage,
  SwarmChannelActionOptions,
  SwarmChannelInfo,
  SwarmMemberPublic,
  SwarmMemberRecord,
  SwarmOverviewData,
  SwarmProjectionView,
  SwarmService,
} from './types.ts';
import { cleanupWorkerWorkspace, provisionWorkerWorkspace } from './workspace.ts';

function isDaemonObserverName(name: string): boolean {
  return (
    name === 'monitor' ||
    /^monitor-\d+$/.test(name) ||
    name === 'narrator' ||
    /^narrator-\d+$/.test(name)
  );
}

function completedTurnPrefix(events: readonly SessionEvent[]): SessionEvent[] {
  let lastEndIndex = -1;
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i]?.type === 'turn/end') {
      lastEndIndex = i;
      break;
    }
  }
  if (lastEndIndex < 0) return [];
  return events.slice(0, lastEndIndex + 1);
}

function safeIdSegment(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]/g, '_');
}

interface WorkerTimerEntry {
  id: string;
  memberName: string;
  intervalSeconds: number;
  prompt: string;
  createdAt: string;
  nextFireAt: string;
  quiescentTicks: number;
  handle: ReturnType<typeof setInterval>;
}

interface PersistedSwarmState {
  version: 1;
  swarmId: string;
  coordinatorSessionId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  retiredNames: string[];
  channels: SwarmChannelInfo[];
  members: SwarmMemberRecord[];
  messages: SwarmBoardMessage[];
}

export class SwarmInstance {
  readonly swarmId: string;
  readonly coordinatorId: SessionId;
  title: string;
  readonly createdAt: string;
  updatedAt: string;
  readonly persistDir: string;
  readonly workspacesRoot: string;
  readonly swarmViewDir: string;
  readonly board: SwarmBoard;
  readonly members = new Map<string, SwarmMemberRecord>();
  readonly retiredNames = new Set<string>();
  readonly handles = new Map<string, AgentHandle>();
  readonly modelRefs = new Map<string, ModelSelectionRef>();
  readonly timers = new Map<string, WorkerTimerEntry>();
  wakeupTimer: ReturnType<typeof setTimeout> | undefined;
  persistChain: Promise<void> = Promise.resolve();
  viewWatcher: FSWatcher | undefined;
  coordinatorFinished = false;
  readonly wakeSignalListeners = new Set<() => void>();

  constructor(options: {
    swarmId: string;
    coordinatorId: SessionId;
    title?: string;
    createdAt?: string;
    updatedAt?: string;
    persistDir: string;
    workspacesRoot: string;
    swarmViewDir: string;
    board: SwarmBoard;
    members?: SwarmMemberRecord[];
    retiredNames?: string[];
  }) {
    this.swarmId = options.swarmId;
    this.coordinatorId = options.coordinatorId;
    this.title = options.title ?? '';
    const now = new Date().toISOString();
    this.createdAt = options.createdAt ?? now;
    this.updatedAt = options.updatedAt ?? now;
    this.persistDir = options.persistDir;
    this.workspacesRoot = options.workspacesRoot;
    this.swarmViewDir = options.swarmViewDir;
    this.board = options.board;
    if (options.retiredNames) {
      for (const n of options.retiredNames) this.retiredNames.add(n);
    }
    if (options.members) {
      for (const m of options.members) {
        this.members.set(m.name, { ...m });
      }
    }
  }

  notifyWakeWaiters(): void {
    for (const fn of [...this.wakeSignalListeners]) {
      try {
        fn();
      } catch {
        // ignore
      }
    }
  }
}

export type ScopedToolInstaller = (agentCtx: Context, isWorker: boolean) => void;

export class SwarmRuntimeService implements SwarmService {
  private readonly ctx: Context;
  private readonly instances = new Map<string, SwarmInstance>();
  private readonly agentMembership = new Map<string, { coordinatorId: SessionId; memberName: string }>();
  private readonly coordinatorToolsInstalled = new WeakSet<Agent>();
  private readonly coordinatorModelOverrides = new WeakMap<
    Agent,
    { provider: string; model: string }
  >();
  private scopedInstaller: ScopedToolInstaller | undefined;
  private disposed = false;

  constructor(ctx: Context) {
    this.ctx = ctx;
  }

  setScopedToolInstaller(installer: ScopedToolInstaller): void {
    this.scopedInstaller = installer;
  }

  installLifecycleListeners(): () => Promise<void> {
    const ctx = this.ctx;

    ctx.on('agent/status', ({ agent, status }) => {
      if (this.disposed) return;
      const membership = this.resolveMemberContext(agent);
      if (!membership) return;
      const instance = this.instances.get(String(membership.coordinatorId));
      if (!instance) return;
      const record = instance.members.get(membership.memberName);
      if (!record || record.state === 'killed') return;

      record.state = status === 'running' ? 'working' : 'waiting';
      instance.updatedAt = new Date().toISOString();
      if (status === 'idle') {
        this.persistAndProject(instance);
      } else {
        this.publishProjection(instance);
      }
      instance.notifyWakeWaiters();

      if (status === 'idle') {
        this.scheduleWakeupPass(instance);
      }
    });

    ctx.on('agent/error', ({ agent, error }) => {
      if (this.disposed) return;
      const membership = this.resolveMemberContext(agent);
      if (!membership) return;
      const instance = this.instances.get(String(membership.coordinatorId));
      if (!instance) return;
      const record = instance.members.get(membership.memberName);
      if (!record || record.state === 'killed') return;
      record.lastError = error instanceof Error ? error.message : String(error);
      instance.updatedAt = new Date().toISOString();
      this.publishProjection(instance);
    });

    ctx.on('agent/pre-step', async ({ agent, messages }, next) => {
      // Pre-install board tools when user invokes /swarm skill or types /swarm
      if (!this.coordinatorToolsInstalled.has(agent) && !this.agentMembership.has(String(agent.id))) {
        const invokedSwarm = messages.some((m) => {
          if (m.source.kind === 'skill-invocation' && (m.source as { name?: string }).name === 'swarm') {
            return true;
          }
          return m.content.some(
            (b) => b.type === 'text' && /^\/swarm(?:\s|$)/i.test(b.text.trim()),
          );
        });
        if (invokedSwarm) {
          this.ensureCoordinatorBoardTools(agent);
        }
      }
      return next();
    });

    // Headless mode multi-round keep-alive: keep root coordinator alive while workers are active
    ctx.on('agent/turn-stopping', async ({ agent, signal }) => {
      if (this.disposed) return;
      if (ctx.get('appExit') === undefined) return; // Web/interactive mode parks naturally between turns
      const instance = this.instances.get(String(agent.id));
      if (!instance || instance.coordinatorFinished) return;
      const coord = instance.members.get('coordinator');
      if (!coord) return;

      while (!this.disposed && !signal.aborted && !instance.coordinatorFinished) {
        const unread = instance.board.matchingUnreadForMember(coord);
        if (unread.length > 0) {
          const lastUnread = unread[unread.length - 1]!;
          const maxSeq = lastUnread.seq;
          coord.lastDeliveredSeq = maxSeq;
          coord.waitSince = maxSeq;
          coord.lastReadSeq = Math.max(coord.lastReadSeq, maxSeq);
          agent.steer(
            buildUserMessage({
              content: [
                {
                  type: 'text',
                  text: formatBoardWakeupMessage({
                    recipientName: 'coordinator',
                    messages: unread,
                    headSeq: instance.board.headSeq,
                  }),
                },
              ],
              source: swarmNoticeSource(
                `蜂群看板新动态 (#${maxSeq} @${lastUnread.author}，共 ${unread.length} 条)`,
              ),
            }),
          );
          this.publishProjection(instance);
          return;
        }

        const anyWorking = [...instance.members.values()].some(
          (m) =>
            m.name !== 'coordinator' &&
            !isDaemonObserverName(m.name) &&
            m.state === 'working',
        );
        if (!anyWorking) {
          // Brief settle grace to catch microtask wakeups
          await new Promise((r) => setTimeout(r, 120));
          const recheckUnread = instance.board.matchingUnreadForMember(coord);
          if (recheckUnread.length > 0) continue;
          const recheckWorking = [...instance.members.values()].some(
            (m) =>
              m.name !== 'coordinator' &&
              !isDaemonObserverName(m.name) &&
              m.state === 'working',
          );
          if (!recheckWorking) return;
        }

        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer);
            instance.wakeSignalListeners.delete(done);
            signal.removeEventListener('abort', done);
            resolve();
          };
          const timer = setTimeout(done, 1000);
          instance.wakeSignalListeners.add(done);
          signal.addEventListener('abort', done, { once: true });
        });
      }
    });

    return async () => {
      this.disposed = true;
      const teardowns: Promise<unknown>[] = [];
      for (const instance of this.instances.values()) {
        if (instance.wakeupTimer !== undefined) {
          clearTimeout(instance.wakeupTimer);
          instance.wakeupTimer = undefined;
        }
        instance.viewWatcher?.close();
        for (const timer of instance.timers.values()) {
          clearInterval(timer.handle);
        }
        instance.timers.clear();
        for (const handle of instance.handles.values()) {
          teardowns.push(handle.dispose());
        }
        instance.handles.clear();
        teardowns.push(instance.persistChain);
      }
      await Promise.allSettled(teardowns);
      this.instances.clear();
      this.agentMembership.clear();
    };
  }

  ensureCoordinatorBoardTools(coordinator: Agent): void {
    if (this.coordinatorToolsInstalled.has(coordinator)) return;
    if (this.scopedInstaller === undefined) return;
    try {
      this.scopedInstaller(coordinator.ctx, false);
      this.coordinatorToolsInstalled.add(coordinator);
    } catch {
      // Already registered or agent disposed
    }
  }

  resolveMemberContext(agent: Agent): { coordinatorId: SessionId; memberName: string } | undefined {
    const known = this.agentMembership.get(String(agent.id));
    if (known !== undefined) return known;
    const loaded = this.loadOrGetExistingInstance(agent.id);
    if (loaded !== undefined) {
      const mapping = { coordinatorId: agent.id, memberName: 'coordinator' };
      this.agentMembership.set(String(agent.id), mapping);
      this.ensureCoordinatorBoardTools(agent);
      return mapping;
    }
    return undefined;
  }

  private swarmPathsFor(coordinatorId: SessionId): {
    persistDir: string;
    workspacesRoot: string;
    swarmViewDir: string;
  } {
    const safe = safeIdSegment(String(coordinatorId));
    const persistDir = join(resolveDshHomeDir(), 'swarms', safe);
    // Writable under DSH `workspace-write` sandbox: os.tmpdir() is in writableRoots()
    const tempBase = join(tmpdir(), 'dsh-swarm', safe);
    const workspacesRoot = join(tempBase, 'workspaces');
    const swarmViewDir = join(tempBase, 'swarm_view');
    return { persistDir, workspacesRoot, swarmViewDir };
  }

  private loadOrGetExistingInstance(coordinatorId: SessionId): SwarmInstance | undefined {
    const key = String(coordinatorId);
    const existing = this.instances.get(key);
    if (existing !== undefined) return existing;

    const paths = this.swarmPathsFor(coordinatorId);
    const stateFile = join(paths.persistDir, 'state.json');
    if (!existsSync(stateFile)) return undefined;

    try {
      const raw = JSON.parse(readFileSync(stateFile, 'utf8')) as PersistedSwarmState;
      if (raw.version !== 1) return undefined;
      mkdirSync(paths.swarmViewDir, { recursive: true });
      const members = raw.members.map((m) => ({
        ...m,
        sessionId: makeSessionId(String(m.sessionId)),
        parentSessionId: makeSessionId(String(m.parentSessionId)),
        state:
          m.state === 'killed'
            ? ('killed' as const)
            : m.name === 'coordinator'
              ? ('waiting' as const)
              : ('stopped' as const),
      }));
      const board = new SwarmBoard(raw.messages, raw.channels);
      const instance = new SwarmInstance({
        swarmId: raw.swarmId,
        coordinatorId,
        title: raw.title,
        createdAt: raw.createdAt,
        updatedAt: raw.updatedAt,
        persistDir: paths.persistDir,
        workspacesRoot: paths.workspacesRoot,
        swarmViewDir: paths.swarmViewDir,
        board,
        members,
        retiredNames: raw.retiredNames,
      });
      this.attachViewWatcher(instance);
      this.instances.set(key, instance);
      for (const m of members) {
        if (m.state !== 'killed') {
          this.agentMembership.set(String(m.sessionId), {
            coordinatorId,
            memberName: m.name,
          });
        }
      }
      return instance;
    } catch (error) {
      this.ctx.logger.warn(`dsh-swarm: failed to reload persisted swarm state: ${String(error)}`);
      return undefined;
    }
  }

  private ensureInstanceForCoordinator(coordinator: Agent): SwarmInstance {
    const existing = this.loadOrGetExistingInstance(coordinator.id);
    if (existing !== undefined) {
      const coordRecord = existing.members.get('coordinator');
      if (coordRecord) {
        coordRecord.state = coordinator.status === 'running' ? 'working' : 'waiting';
      }
      this.ensureCoordinatorBoardTools(coordinator);
      return existing;
    }

    const paths = this.swarmPathsFor(coordinator.id);
    mkdirSync(paths.persistDir, { recursive: true });
    mkdirSync(paths.swarmViewDir, { recursive: true });

    const { provider, model } = this.activeModelOf(coordinator);
    const cwd = coordinator.session.header.cwd ?? process.cwd();
    const now = new Date().toISOString();

    const coordRecord: SwarmMemberRecord = {
      name: 'coordinator',
      sessionId: coordinator.id,
      parentSessionId: coordinator.id,
      addedBy: 'user',
      brief: 'Swarm coordinator',
      workspaceMode: 'inherit',
      workspacePath: cwd,
      baseWorkspacePath: cwd,
      ownedWorkspace: false,
      provider,
      model,
      channels: ['main'],
      state: coordinator.status === 'running' ? 'working' : 'waiting',
      wakeMode: 'mentions',
      waitSince: 0,
      lastReadSeq: 0,
      lastDeliveredSeq: 0,
      createdAt: now,
    };

    const instance = new SwarmInstance({
      swarmId: `swarm-${randomUUID().slice(0, 8)}`,
      coordinatorId: coordinator.id,
      title: '',
      createdAt: now,
      updatedAt: now,
      persistDir: paths.persistDir,
      workspacesRoot: paths.workspacesRoot,
      swarmViewDir: paths.swarmViewDir,
      board: new SwarmBoard(),
      members: [coordRecord],
    });

    this.instances.set(String(coordinator.id), instance);
    this.agentMembership.set(String(coordinator.id), {
      coordinatorId: coordinator.id,
      memberName: 'coordinator',
    });
    this.ensureCoordinatorBoardTools(coordinator);
    this.attachViewWatcher(instance);
    this.persistAndProject(instance);
    return instance;
  }

  private attachViewWatcher(instance: SwarmInstance): void {
    try {
      instance.viewWatcher = watch(instance.swarmViewDir, (_eventType, filename) => {
        if (!filename) return;
        if (filename === 'view.json' || filename === 'view.html' || filename === 'plan.json') {
          instance.updatedAt = new Date().toISOString();
          this.publishProjection(instance);
        }
      });
      instance.viewWatcher.unref?.();
    } catch {
      // Non-fatal if fs.watch is unsupported on a virtual FS
    }
  }

  private activeModelOf(agent: Agent): { provider: string; model: string } {
    const override = this.coordinatorModelOverrides.get(agent);
    if (override !== undefined) return override;
    const defaultSel = this.ctx.get('agentDefaultModel')?.currentSelection();
    return {
      provider: agent.options.provider ?? defaultSel?.provider ?? 'deepseek-official',
      model: agent.options.model ?? defaultSel?.model ?? 'deepseek-v4-flash',
    };
  }

  async listModelsCatalog(all = false): Promise<{
    currentDefault: { provider: string; model: string };
    models: Array<{
      id: string;
      provider: string;
      providerName: string;
      model: string;
      displayName: string;
    }>;
  }> {
    const llm = this.ctx.get('llm');
    const defaultSel = this.ctx.get('agentDefaultModel')?.currentSelection() ?? {
      provider: 'deepseek-official',
      model: 'deepseek-v4-flash',
    };
    if (!llm) {
      return {
        currentDefault: { provider: defaultSel.provider, model: defaultSel.model },
        models: [
          {
            id: `${defaultSel.provider}/${defaultSel.model}`,
            provider: defaultSel.provider,
            providerName: defaultSel.provider,
            model: defaultSel.model,
            displayName: defaultSel.model,
          },
        ],
      };
    }

    const providers = llm.listProviders();
    const out: Array<{
      id: string;
      provider: string;
      providerName: string;
      model: string;
      displayName: string;
    }> = [];

    for (const p of providers) {
      try {
        const listed = await llm.listModels(p.id);
        const slice = all ? listed : listed.slice(0, 25);
        for (const m of slice) {
          out.push({
            id: `${p.id}/${m.id}`,
            provider: p.id,
            providerName: p.name ?? p.id,
            model: m.id,
            displayName: m.name ?? m.id,
          });
        }
      } catch {
        // Adapter without model listing
      }
    }

    if (out.length === 0) {
      out.push({
        id: `${defaultSel.provider}/${defaultSel.model}`,
        provider: defaultSel.provider,
        providerName: defaultSel.provider,
        model: defaultSel.model,
        displayName: defaultSel.model,
      });
    }

    return {
      currentDefault: { provider: defaultSel.provider, model: defaultSel.model },
      models: out,
    };
  }

  private async resolveModelSpec(
    requested: string | undefined,
    fallback: { provider: string; model: string },
  ): Promise<{ provider: string; model: string }> {
    if (!requested || !requested.trim()) {
      return { ...fallback };
    }
    const spec = requested.trim();
    const catalog = await this.listModelsCatalog(true);

    const exactFull = catalog.models.find(
      (m) => m.id.toLowerCase() === spec.toLowerCase(),
    );
    if (exactFull) {
      return { provider: exactFull.provider, model: exactFull.model };
    }

    const exactModel = catalog.models.find(
      (m) =>
        m.model.toLowerCase() === spec.toLowerCase() ||
        m.displayName.toLowerCase() === spec.toLowerCase(),
    );
    if (exactModel) {
      return { provider: exactModel.provider, model: exactModel.model };
    }

    const slashIdx = spec.indexOf('/');
    if (slashIdx > 0) {
      const providerCandidate = spec.slice(0, slashIdx);
      const modelCandidate = spec.slice(slashIdx + 1);
      const llm = this.ctx.get('llm');
      const registeredProviders = llm?.listProviders().map((p) => p.id) ?? [];
      if (registeredProviders.length === 0 || registeredProviders.includes(providerCandidate)) {
        return { provider: providerCandidate, model: modelCandidate };
      }
    }

    return { provider: fallback.provider, model: spec };
  }

  syncLiveStatesForUi(instance: SwarmInstance): void {
    this.syncLiveMemberStates(instance);
  }

  private syncLiveMemberStates(instance: SwarmInstance): void {
    const agents = this.ctx.get('agents');
    if (!agents) return;
    for (const m of instance.members.values()) {
      if (m.state === 'killed') continue;
      const live = agents.get(m.sessionId);
      if (live !== undefined) {
        m.state = live.status === 'running' ? 'working' : 'waiting';
      } else if (m.name === 'coordinator') {
        // A cold/restarted coordinator not currently running in memory is idle/waiting, not working.
        m.state = 'waiting';
      } else {
        m.state = 'stopped';
      }
    }
  }

  getStatusResult(caller: Agent) {
    const membership = this.resolveMemberContext(caller);
    const instance = membership
      ? this.loadOrGetExistingInstance(membership.coordinatorId)
      : this.loadOrGetExistingInstance(caller.id);

    if (!instance) {
      return {
        active: false,
        title: '',
        headSeq: 0,
        swarmViewDir: '',
        members: [],
        channels: [],
        open_board: '',
      };
    }

    this.syncLiveMemberStates(instance);
    return {
      active: true,
      swarmId: instance.swarmId,
      title: instance.title,
      headSeq: instance.board.headSeq,
      swarmViewDir: instance.swarmViewDir,
      members: [...instance.members.values()].map((m) => this.toPublicMember(m)),
      channels: instance.board.publicChannels(instance.members.values()),
      open_board: `[Swarm "${instance.title || instance.swarmId}" — open the "Swarm" tab in the session header to view Overview & Shared Board]`,
    };
  }

  setTitle(caller: Agent, title: string) {
    const membership = this.resolveMemberContext(caller);
    if (membership && membership.memberName !== 'coordinator') {
      throw new Error('Only the coordinator may set the swarm title.');
    }
    const instance = this.ensureInstanceForCoordinator(caller);
    instance.title = title.trim();
    instance.updatedAt = new Date().toISOString();
    this.persistAndProject(instance);
    return {
      swarmId: instance.swarmId,
      title: instance.title,
      swarmViewDir: instance.swarmViewDir,
    };
  }

  manageChannel(caller: Agent, opts: SwarmChannelActionOptions) {
    const membership = this.resolveMemberContext(caller);
    const instance = membership
      ? this.instances.get(String(membership.coordinatorId)) ??
        this.loadOrGetExistingInstance(membership.coordinatorId)!
      : this.ensureInstanceForCoordinator(caller);
    const callerName = membership?.memberName ?? 'coordinator';

    switch (opts.op) {
      case 'list':
        return {
          channels: instance.board.publicChannels(instance.members.values()),
        };

      case 'create': {
        if (!opts.channel) throw new Error('channel op "create" requires "channel".');
        const created = instance.board.createChannel(
          opts.channel.trim().toLowerCase(),
          opts.topic ?? '',
          callerName,
        );
        instance.updatedAt = new Date().toISOString();
        this.persistAndProject(instance);
        return { channel: created, channels: instance.board.publicChannels(instance.members.values()) };
      }

      case 'archive': {
        if (!opts.channel) throw new Error('channel op "archive" requires "channel".');
        const archived = instance.board.archiveChannel(opts.channel.trim().toLowerCase());
        instance.updatedAt = new Date().toISOString();
        this.persistAndProject(instance);
        return { channel: archived, channels: instance.board.publicChannels(instance.members.values()) };
      }

      case 'subscribe':
      case 'unsubscribe': {
        if (!opts.channel) throw new Error(`channel op "${opts.op}" requires "channel".`);
        const chName = opts.channel.trim().toLowerCase();
        validateChannelName(chName);
        if (chName === 'main') {
          throw new Error('Every member is always subscribed to "#main".');
        }
        const ch = instance.board.getChannel(chName);
        if (!ch) throw new Error(`Channel "#${chName}" does not exist.`);

        const targetName = (opts.name?.trim().toLowerCase()) || callerName;
        const target = instance.members.get(targetName);
        if (!target || target.state === 'killed') {
          throw new Error(`Active member "${targetName}" not found.`);
        }
        if (
          callerName !== 'coordinator' &&
          targetName !== callerName &&
          target.addedBy !== callerName
        ) {
          throw new Error(
            `Worker "@${callerName}" may only subscribe/unsubscribe itself or helpers it added.`,
          );
        }

        if (opts.op === 'subscribe') {
          if (!target.channels.includes(chName)) {
            target.channels.push(chName);
          }
        } else {
          target.channels = target.channels.filter((c) => c !== chName);
          if (target.channels.length === 0) target.channels = ['main'];
        }
        instance.updatedAt = new Date().toISOString();
        this.persistAndProject(instance);
        return {
          member: target.name,
          channels: target.channels,
        };
      }

      default:
        throw new Error(`Unknown channel op "${String(opts.op)}".`);
    }
  }

  async addWorkers(caller: Agent, opts: SwarmAddOptions, signal?: AbortSignal) {
    const baseName = opts.name.trim().toLowerCase();
    validateWorkerBaseName(baseName);
    if (!opts.brief || !opts.brief.trim()) {
      throw new Error('swarm add requires a non-empty "brief" explaining what the worker owns and what done looks like.');
    }

    const membership = this.resolveMemberContext(caller);
    const instance = membership
      ? this.instances.get(String(membership.coordinatorId)) ??
        this.loadOrGetExistingInstance(membership.coordinatorId)!
      : this.ensureInstanceForCoordinator(caller);
    const adderName = membership?.memberName ?? 'coordinator';
    const adderRecord = instance.members.get(adderName)!;

    if (opts.n !== undefined && opts.tasks !== undefined) {
      throw new Error('Specify at most one of "n" or "tasks" on swarm add.');
    }
    if (opts.n !== undefined && (!Number.isInteger(opts.n) || opts.n < 1 || opts.n > 32)) {
      throw new Error('"n" must be an integer between 1 and 32.');
    }
    if (opts.tasks !== undefined && (opts.tasks.length < 1 || opts.tasks.length > 32)) {
      throw new Error('"tasks" must contain between 1 and 32 task slices.');
    }

    const specs: Array<{ workerName: string; groupPrefix?: string; fullBrief: string }> = [];
    if (opts.tasks !== undefined) {
      for (let i = 0; i < opts.tasks.length; i++) {
        const workerName = `${baseName}-${i + 1}`;
        validateWorkerBaseName(workerName);
        specs.push({
          workerName,
          groupPrefix: baseName,
          fullBrief: `${opts.brief.trim()}\n\n### Assigned Slice (${i + 1}/${opts.tasks.length})\n${opts.tasks[i]!.trim()}`,
        });
      }
    } else if (opts.n !== undefined && opts.n > 1) {
      for (let i = 0; i < opts.n; i++) {
        const workerName = `${baseName}-${i + 1}`;
        validateWorkerBaseName(workerName);
        specs.push({
          workerName,
          groupPrefix: baseName,
          fullBrief: opts.brief.trim(),
        });
      }
    } else {
      specs.push({
        workerName: baseName,
        fullBrief: opts.brief.trim(),
      });
    }

    for (const s of specs) {
      if (instance.members.has(s.workerName) || instance.retiredNames.has(s.workerName)) {
        const existing = instance.members.get(s.workerName);
        if (existing?.state === 'killed' || instance.retiredNames.has(s.workerName)) {
          throw new Error(
            `Worker name "${s.workerName}" was previously killed and cannot be reused — add a fresh name such as "${s.workerName}-2".`,
          );
        }
        throw new Error(`Worker "${s.workerName}" already exists in this swarm.`);
      }
    }

    // Validate channels
    let memberChannels: string[];
    if (opts.channels && opts.channels.length > 0) {
      memberChannels = [];
      for (const rawCh of opts.channels) {
        const ch = rawCh.trim().toLowerCase();
        if (!instance.board.getChannel(ch)) {
          throw new Error(`Channel "#${ch}" does not exist — create it first with swarm({ action: "channel", op: "create", channel: "${ch}" }).`);
        }
        if (!memberChannels.includes(ch)) memberChannels.push(ch);
      }
      if (!memberChannels.includes('main')) memberChannels.push('main');
    } else {
      memberChannels = adderName === 'coordinator' ? ['main'] : [...adderRecord.channels];
    }

    // Resolve model (defaults to caller's active model)
    const callerModel = this.activeModelOf(caller);
    const resolvedModel = await this.resolveModelSpec(opts.model, callerModel);

    // Resolve optional fork seed
    let forkSeed: SessionEvent[] = [];
    if (opts.fork !== undefined && opts.fork.trim() !== '') {
      const forkName = opts.fork.trim().toLowerCase();
      const forkTarget = instance.members.get(forkName);
      if (!forkTarget) {
        throw new Error(`Cannot fork from unknown member "${forkName}".`);
      }
      const liveSource = this.ctx.agents.get(forkTarget.sessionId);
      if (liveSource !== undefined) {
        forkSeed = completedTurnPrefix(getSessionEvents(liveSource.session));
      } else {
        const persistence = this.ctx.get('sessionPersistence');
        if (persistence !== undefined) {
          const loaded = await persistence.readFrom(forkTarget.sessionId, 0, signal);
          forkSeed = completedTurnPrefix(loaded);
        }
      }
    }

    const workspaceMode = opts.workspace ?? 'inherit';
    const baseCwd = adderRecord.workspacePath || caller.session.header.cwd || process.cwd();
    const firstChannel = memberChannels[0] ?? 'main';

    const added: Array<{
      name: string;
      sessionId: string;
      model: string;
      workspaceMode: string;
      workspacePath: string;
      briefSeq: number;
    }> = [];

    // 1. Provision workspaces and materialize worker Agents BEFORE posting briefs to the board,
    //    so any creation error rolls back cleanly with zero orphan posts on the board.
    const staged: Array<{
      spec: (typeof specs)[number];
      record: SwarmMemberRecord;
      handle: AgentHandle;
    }> = [];

    try {
      for (const spec of specs) {
        signal?.throwIfAborted();
        const provisioned = await provisionWorkerWorkspace({
          mode: workspaceMode,
          baseCwd,
          workspacesRoot: instance.workspacesRoot,
          workerName: spec.workerName,
        });

        const workerSessionId = makeSessionId(
          `swarm-${instance.swarmId}-${spec.workerName}-${randomUUID().slice(0, 6)}`,
        );
        const now = new Date().toISOString();
        const record: SwarmMemberRecord = {
          name: spec.workerName,
          ...(spec.groupPrefix !== undefined ? { groupPrefix: spec.groupPrefix } : {}),
          sessionId: workerSessionId,
          parentSessionId: adderRecord.sessionId,
          addedBy: adderName,
          brief: spec.fullBrief,
          workspaceMode,
          workspacePath: provisioned.workspacePath,
          baseWorkspacePath: baseCwd,
          ownedWorkspace: provisioned.ownedWorkspace,
          provider: resolvedModel.provider,
          model: resolvedModel.model,
          channels: [...memberChannels],
          state: 'working',
          wakeMode: 'mentions',
          waitSince: 0,
          lastReadSeq: 0,
          lastDeliveredSeq: 0,
          createdAt: now,
        };
        instance.members.set(record.name, record);
        this.agentMembership.set(String(record.sessionId), {
          coordinatorId: instance.coordinatorId,
          memberName: record.name,
        });

        try {
          const handle = await this.createWorkerAgent(instance, caller, record, forkSeed, signal);
          instance.handles.set(record.name, handle);
          staged.push({ spec, record, handle });
        } catch (err) {
          instance.members.delete(record.name);
          this.agentMembership.delete(String(record.sessionId));
          await cleanupWorkerWorkspace(
            instance.workspacesRoot,
            record.workspacePath,
            record.ownedWorkspace,
          );
          throw err;
        }
      }
    } catch (batchErr) {
      // Roll back any earlier workers created in this multi-add batch
      for (const item of staged) {
        instance.handles.delete(item.record.name);
        instance.members.delete(item.record.name);
        this.agentMembership.delete(String(item.record.sessionId));
        await item.handle.dispose().catch(() => {});
        await cleanupWorkerWorkspace(
          instance.workspacesRoot,
          item.record.workspacePath,
          item.record.ownedWorkspace,
        );
      }
      throw batchErr;
    }

    // 2. All worker Agents are live -> post public briefs on the board and kick off initial turns
    const postedItems: Array<{
      record: SwarmMemberRecord;
      handle: AgentHandle;
      briefPost: SwarmBoardMessage;
    }> = [];

    for (const { spec, record, handle } of staged) {
      const briefPost = instance.board.post(
        adderName,
        `@${spec.workerName} ${spec.fullBrief}`,
        firstChannel,
      );
      adderRecord.lastPostSeq = briefPost.seq;
      adderRecord.lastPostTime = briefPost.timestamp;
      adderRecord.lastReadSeq = Math.max(adderRecord.lastReadSeq, briefPost.seq);
      adderRecord.lastDeliveredSeq = Math.max(adderRecord.lastDeliveredSeq, briefPost.seq);
      postedItems.push({ record, handle, briefPost });
    }

    const startupHeadSeq = instance.board.headSeq;
    for (const { record, handle, briefPost } of postedItems) {
      record.waitSince = startupHeadSeq;
      record.lastReadSeq = startupHeadSeq;
      record.lastDeliveredSeq = startupHeadSeq;

      const initialPrompt = formatInitialWorkerPrompt({
        member: record,
        briefPost,
        headSeq: startupHeadSeq,
        swarmTitle: instance.title,
        swarmViewDir: instance.swarmViewDir,
      });
      handle.agent.followup(
        buildUserMessage({
          content: [{ type: 'text', text: initialPrompt }],
          source: swarmNoticeSource(`分配蜂群任务 @${record.name} (#${briefPost.seq})`),
        }),
      );

      added.push({
        name: record.name,
        sessionId: String(record.sessionId),
        model: `${record.provider}/${record.model}`,
        workspaceMode: record.workspaceMode,
        workspacePath: record.workspacePath,
        briefSeq: briefPost.seq,
      });
    }

    instance.updatedAt = new Date().toISOString();
    this.persistAndProject(instance);
    this.scheduleWakeupPass(instance);

    return {
      swarmId: instance.swarmId,
      title: instance.title,
      swarmViewDir: instance.swarmViewDir,
      headSeq: instance.board.headSeq,
      added,
      open_board: `[Swarm "${instance.title || instance.swarmId}" — open the "Swarm" tab in the session header to view Overview & Shared Board]`,
    };
  }

  private async createWorkerAgent(
    instance: SwarmInstance,
    parentAgent: Agent,
    record: SwarmMemberRecord,
    forkSeed: SessionEvent[],
    signal?: AbortSignal,
  ): Promise<AgentHandle> {
    const childDepth = getDelegationDepth(parentAgent) + 1;
    const inheritedPolicy = captureParentPolicies(parentAgent);
    const agentPreset = parentAgent.ctx.get('agentPresets')?.composedPreset(parentAgent.ctx);
    const selectionRef: ModelSelectionRef = {
      current: {
        provider: record.provider,
        model: record.model,
      },
      assembled: undefined,
    };
    instance.modelRefs.set(record.name, selectionRef);

    const parentSessionVersion = (parentAgent.session.header as { version?: number }).version ?? 4;
    const descriptor = buildSubagentDescriptor({
      label: `@${record.name}`,
      agentProvider: record.provider,
      agentModel: record.model,
      sessionVersion: parentSessionVersion,
    });

    let descriptorAppended = false;

    const handle = await parentAgent.ctx.agents.create({
      sessionId: record.sessionId,
      meta: {
        cwd: record.workspacePath,
        ...(agentPreset !== undefined ? { agentPreset } : {}),
        parentSession: record.parentSessionId,
        origin: 'subagent',
        delegationDepth: childDepth,
        ...(forkSeed.length > 0 ? { seedLength: forkSeed.length, isSeeded: true } : {}),
      },
      ...(forkSeed.length > 0 ? { seed: forkSeed, inheritedEventCount: forkSeed.length } : {}),
      agentOptions: {
        provider: record.provider,
        model: record.model,
      },
      ...(signal !== undefined ? { signal } : {}),
      setup: (childCtx) => {
        const childAgent = childCtx.get('agent');
        if (childAgent) {
          applyDelegatedPolicies(childAgent.session, inheritedPolicy);
        }
        composeWorkerFromParent(childCtx, parentAgent);
        attachWorkerModelSelection(childCtx, selectionRef);

        // Keep `systemPrompt.section` 100% identical between coordinator and all workers
        // for cross-agent & forked KV-cache prefix sharing; per-worker identity & protocol
        // are frozen once inside `formatInitialWorkerPrompt(...)`.
        this.scopedInstaller?.(childCtx, true);

        childCtx.on('agent/pre-step', async ({ agent }, next) => {
          const decision = await next();
          if (!descriptorAppended && decision.kind === 'enter') {
            descriptorAppended = true;
            try {
              agent.session.append('subagent/descriptor', descriptor);
            } catch {
              // ignore if already appended
            }
          }
          return decision;
        });
      },
    });

    // Append `subagent/descriptor` immediately after creation so the worker conversation is
    // openable right away in DSH Desktop (`uiWorkspace.openSession`) even before step 1 completes.
    if (!descriptorAppended) {
      descriptorAppended = true;
      try {
        const childVersion = (handle.agent.session.header as { version?: number }).version ?? parentSessionVersion;
        const childDescriptor = buildSubagentDescriptor({
          label: `@${record.name}`,
          agentProvider: record.provider,
          agentModel: record.model,
          sessionVersion: childVersion,
        });
        handle.agent.session.append('subagent/descriptor', childDescriptor);
      } catch {
        descriptorAppended = false;
      }
    }

    // Register the worker in parent's `subagent/catalog` on dsh >= 0.2.2 (session format v4)
    // so DSH's native Subagents switcher & breadcrumb also display every Swarm worker.
    if (parentSessionVersion >= 4) {
      try {
        const childCreatedAt =
          (handle.agent.session.header as { createdAt?: number }).createdAt ?? Date.now();
        parentAgent.session.append(
          'subagent/catalog',
          buildSubagentCatalogEntry({
            childId: String(record.sessionId),
            childCreatedAt,
            label: `@${record.name}`,
            memberName: record.name,
          }),
        );
      } catch {
        // non-fatal if parent session does not accept catalog events
      }
    }

    return handle;
  }

  private async resumeWorkerAgent(
    instance: SwarmInstance,
    record: SwarmMemberRecord,
  ): Promise<Agent> {
    const existingLive = this.ctx.agents.get(record.sessionId);
    if (existingLive !== undefined) return existingLive;

    const coordAgent = this.ctx.agents.get(instance.coordinatorId);
    const selectionRef: ModelSelectionRef = {
      current: {
        provider: record.provider,
        model: record.model,
      },
      assembled: undefined,
    };
    instance.modelRefs.set(record.name, selectionRef);

    const handle = await (coordAgent?.ctx ?? this.ctx).agents.resume({
      resumeSessionId: record.sessionId,
      agentOptions: {
        provider: record.provider,
        model: record.model,
      },
      setup: (childCtx) => {
        const finishWorkerSetup = () => {
          attachWorkerModelSelection(childCtx, selectionRef);
          // Worker identity/protocol is already persisted in message #1; keep systemPrompt
          // identical across coordinator and workers to preserve KV prefix cache.
          this.scopedInstaller?.(childCtx, true);
        };

        if (coordAgent !== undefined) {
          composeWorkerFromParent(childCtx, coordAgent);
        } else {
          const presetId = childCtx.get('agent')?.session.header.agentPreset;
          if (presetId !== undefined) {
            return childCtx
              .get('agentPresets')
              ?.mount(childCtx, presetId)
              .then(() => {
                finishWorkerSetup();
              });
          }
        }
        finishWorkerSetup();
      },
    });

    instance.handles.set(record.name, handle);
    record.state = handle.agent.status === 'running' ? 'working' : 'waiting';
    return handle.agent;
  }

  async switchMemberModel(caller: Agent, targetNameArg: string | undefined, modelArg: string | undefined) {
    const membership = this.resolveMemberContext(caller);
    const instance = membership
      ? this.instances.get(String(membership.coordinatorId)) ??
        this.loadOrGetExistingInstance(membership.coordinatorId)!
      : this.ensureInstanceForCoordinator(caller);
    const callerName = membership?.memberName ?? 'coordinator';
    const targetName = (targetNameArg?.trim().toLowerCase()) || callerName;

    const target = instance.members.get(targetName);
    if (!target || target.state === 'killed') {
      throw new Error(`Active member "${targetName}" not found.`);
    }

    if (
      callerName !== 'coordinator' &&
      targetName !== callerName &&
      target.addedBy !== callerName
    ) {
      throw new Error(`Worker "@${callerName}" may only switch its own model or a helper it added.`);
    }

    this.syncLiveMemberStates(instance);
    if (targetName !== callerName && target.state === 'working') {
      throw new Error(
        `Member "@${targetName}" is currently "working" — wait until it is "waiting" before switching its model.`,
      );
    }

    const fallbackModel = this.activeModelOf(caller);
    const resolved = await this.resolveModelSpec(modelArg, fallbackModel);

    target.provider = resolved.provider;
    target.model = resolved.model;
    target.lastError = undefined;

    if (targetName === 'coordinator') {
      const coordAgent = this.ctx.agents.get(instance.coordinatorId);
      if (coordAgent) {
        const hadOverride = this.coordinatorModelOverrides.has(coordAgent);
        this.coordinatorModelOverrides.set(coordAgent, resolved);
        if (!hadOverride) {
          coordAgent.ctx.on('agent/request', async ({ agent }, next) => {
            const base = await next();
            const override = this.coordinatorModelOverrides.get(agent);
            if (!override) return base;
            return {
              ...base,
              provider: override.provider,
              model: override.model,
            };
          });
        }
      }
    } else {
      const selRef = instance.modelRefs.get(targetName);
      if (selRef) {
        selRef.current = {
          provider: resolved.provider,
          model: resolved.model,
        };
      }
      const liveWorker = this.ctx.agents.get(target.sessionId);
      const notice = buildUserMessage({
        content: [
          {
            type: 'text',
            text: formatModelSwitchNotice({
              memberName: target.name,
              provider: resolved.provider,
              model: resolved.model,
              switchedBy: callerName,
            }),
          },
        ],
        source: swarmNoticeSource(`模型已切换为 ${resolved.provider}/${resolved.model}`),
      });
      if (liveWorker) {
        if (targetName === callerName) {
          liveWorker.inject(notice);
        } else {
          liveWorker.followup(notice);
        }
      }
    }

    instance.updatedAt = new Date().toISOString();
    this.persistAndProject(instance);

    return {
      member: target.name,
      provider: target.provider,
      model: target.model,
      fullModel: `${target.provider}/${target.model}`,
    };
  }

  async killMember(caller: Agent, nameArg: string): Promise<{ killed: string[] }> {
    const rawName = nameArg.trim().toLowerCase();
    if (!rawName) throw new Error('swarm kill requires "name".');
    if (rawName === 'coordinator' || rawName === 'all') {
      throw new Error(`Cannot kill "${rawName}".`);
    }

    const membership = this.resolveMemberContext(caller);
    const instance = membership
      ? this.instances.get(String(membership.coordinatorId)) ??
        this.loadOrGetExistingInstance(membership.coordinatorId)
      : this.loadOrGetExistingInstance(caller.id);
    if (!instance) {
      throw new Error('No active swarm in this session.');
    }
    const callerName = membership?.memberName ?? 'coordinator';

    // Match single worker OR numbered group prefix
    const targets: SwarmMemberRecord[] = [];
    const exact = instance.members.get(rawName);
    if (exact && exact.state !== 'killed') {
      targets.push(exact);
    } else {
      for (const m of instance.members.values()) {
        if (m.state !== 'killed' && m.groupPrefix === rawName) {
          targets.push(m);
        }
      }
    }

    if (targets.length === 0) {
      throw new Error(`No live member or group named "${rawName}" found.`);
    }

    for (const t of targets) {
      if (callerName !== 'coordinator' && t.addedBy !== callerName) {
        throw new Error(
          `Worker "@${callerName}" may only kill helpers it added ("@${t.name}" was added by "@${t.addedBy}").`,
        );
      }
    }

    const killedNames: string[] = [];
    for (const t of targets) {
      await this.terminateSingleMember(instance, t);
      killedNames.push(t.name);
    }

    instance.updatedAt = new Date().toISOString();
    this.persistAndProject(instance);
    instance.notifyWakeWaiters();

    return { killed: killedNames };
  }

  private async terminateSingleMember(
    instance: SwarmInstance,
    record: SwarmMemberRecord,
  ): Promise<void> {
    record.state = 'killed';
    record.killedAt = new Date().toISOString();
    instance.retiredNames.add(record.name);
    this.agentMembership.delete(String(record.sessionId));

    // Stop any timers owned by this worker
    for (const [timerId, timer] of [...instance.timers.entries()]) {
      if (timer.memberName === record.name) {
        clearInterval(timer.handle);
        instance.timers.delete(timerId);
      }
    }

    const handle = instance.handles.get(record.name);
    instance.handles.delete(record.name);
    instance.modelRefs.delete(record.name);
    if (handle !== undefined) {
      try {
        await handle.dispose();
      } catch {
        // Ignore teardown race
      }
    }

    await cleanupWorkerWorkspace(
      instance.workspacesRoot,
      record.workspacePath,
      record.ownedWorkspace,
    );
  }

  postMessage(caller: Agent, text: string, channelArg?: string): SwarmBoardMessage {
    const membership = this.resolveMemberContext(caller);
    const instance = membership
      ? this.instances.get(String(membership.coordinatorId)) ??
        this.loadOrGetExistingInstance(membership.coordinatorId)!
      : this.ensureInstanceForCoordinator(caller);
    const authorName = membership?.memberName ?? 'coordinator';
    const authorRecord = instance.members.get(authorName)!;

    const targetChannel =
      channelArg?.trim().toLowerCase() || (authorRecord.channels[0] ?? 'main');

    const msg = instance.board.post(authorName, text, targetChannel);
    authorRecord.lastPostSeq = msg.seq;
    authorRecord.lastPostTime = msg.timestamp;
    authorRecord.lastReadSeq = Math.max(authorRecord.lastReadSeq, msg.seq);
    authorRecord.lastDeliveredSeq = Math.max(authorRecord.lastDeliveredSeq, msg.seq);

    if (authorName === 'coordinator' && msg.isDone) {
      const noMentions =
        msg.mentions.length === 0 && !msg.broadcastAll && msg.channelMentions.length === 0;
      if (noMentions) {
        instance.coordinatorFinished = true;
      }
      // Stop monitor timers automatically when coordinator posts closing [done]
      // (whether unmentioned or broadcast to @all) so settled swarms never keep ticking.
      if (noMentions || msg.broadcastAll) {
        for (const [timerId, timer] of [...instance.timers.entries()]) {
          clearInterval(timer.handle);
          instance.timers.delete(timerId);
        }
      }
    } else if (authorName === 'coordinator') {
      instance.coordinatorFinished = false;
    }

    instance.updatedAt = new Date().toISOString();
    this.persistAndProject(instance);
    this.scheduleWakeupPass(instance);
    instance.notifyWakeWaiters();

    return msg;
  }

  readBoard(
    caller: Agent,
    options: { since?: number; limit?: number; channel?: string; status?: boolean; maxChars?: number },
  ) {
    const membership = this.resolveMemberContext(caller);
    const instance = membership
      ? this.instances.get(String(membership.coordinatorId)) ??
        this.loadOrGetExistingInstance(membership.coordinatorId)
      : this.loadOrGetExistingInstance(caller.id);

    if (!instance) {
      return {
        headSeq: 0,
        hasMore: false,
        messages: [] as SwarmBoardMessage[],
        ...(options.status ? { members: [] as SwarmMemberPublic[] } : {}),
      };
    }

    const viewerName = membership?.memberName ?? 'coordinator';
    const viewerRecord = instance.members.get(viewerName);
    const viewerChannels = viewerRecord?.channels ?? ['main'];

    const res = instance.board.read({
      viewerName,
      viewerChannels,
      ...(viewerRecord?.groupPrefix !== undefined ? { viewerGroupPrefix: viewerRecord.groupPrefix } : {}),
      since: options.since,
      limit: options.limit,
      channel: options.channel,
    });

    if (viewerRecord) {
      if (res.messages.length > 0) {
        const lastInBatch = res.messages[res.messages.length - 1]!.seq;
        viewerRecord.lastReadSeq = Math.max(viewerRecord.lastReadSeq, lastInBatch);
      } else if (!res.hasMore && (options.channel === undefined || options.channel === '' || options.channel === '*')) {
        viewerRecord.lastReadSeq = Math.max(viewerRecord.lastReadSeq, res.headSeq);
      }
    }

    if (options.status) {
      this.syncLiveMemberStates(instance);
    }

    const maxChars =
      typeof options.maxChars === 'number' && Number.isFinite(options.maxChars) && options.maxChars > 0
        ? Math.max(40, Math.floor(options.maxChars))
        : 0;

    const messages =
      maxChars > 0
        ? res.messages.map((m) =>
            m.text.length > maxChars
              ? {
                  ...m,
                  text: `${m.text.slice(0, maxChars).trimEnd()}… [truncated ${m.text.length - maxChars} chars]`,
                }
              : m,
          )
        : res.messages;

    return {
      headSeq: res.headSeq,
      hasMore: res.hasMore,
      messages,
      ...(options.status
        ? { members: [...instance.members.values()].map((m) => this.toPublicMember(m)) }
        : {}),
    };
  }

  waitOnBoard(
    caller: Agent,
    options: { since?: number; mentionsOnly?: boolean },
    concludeTurn: () => void,
  ): {
    status: 'woke' | 'parked';
    headSeq: number;
    since: number;
    mentionsOnly: boolean;
    messages: SwarmBoardMessage[];
  } {
    const membership = this.resolveMemberContext(caller);
    const instance = membership
      ? this.instances.get(String(membership.coordinatorId)) ??
        this.loadOrGetExistingInstance(membership.coordinatorId)!
      : this.ensureInstanceForCoordinator(caller);
    const memberName = membership?.memberName ?? 'coordinator';
    const record = instance.members.get(memberName)!;

    const mentionsOnly = options.mentionsOnly ?? true;
    const since =
      options.since !== undefined
        ? Math.max(0, Math.floor(options.since))
        : record.lastReadSeq;

    record.wakeMode = mentionsOnly ? 'mentions' : 'all';
    record.waitSince = since;

    // Check immediately if matching posts seq > since ALREADY arrived while caller was busy!
    const immediateTriggers = instance.board
      .allMessages()
      .filter((m) => m.seq > since && instance.board.doesPostWakeMember(m, record));

    if (immediateTriggers.length > 0) {
      const visibleUnread = instance.board
        .allMessages()
        .filter(
          (m) =>
            m.seq > since &&
            m.author !== record.name &&
            (instance.board.canMemberSeeChannel(record.name, record.channels, m) ||
              instance.board.doesPostWakeMember(m, record)),
        );
      const maxSeq = visibleUnread[visibleUnread.length - 1]!.seq;
      record.lastReadSeq = Math.max(record.lastReadSeq, maxSeq);
      record.lastDeliveredSeq = Math.max(record.lastDeliveredSeq, maxSeq);
      record.waitSince = maxSeq;
      instance.updatedAt = new Date().toISOString();
      this.persistAndProject(instance);
      return {
        status: 'woke',
        headSeq: instance.board.headSeq,
        since: maxSeq,
        mentionsOnly,
        messages: visibleUnread,
      };
    }

    // Nothing new yet -> park cleanly by concluding the current turn at zero token/timeout cost
    record.lastDeliveredSeq = Math.max(record.lastDeliveredSeq, since);
    concludeTurn();
    instance.updatedAt = new Date().toISOString();
    this.persistAndProject(instance);
    return {
      status: 'parked',
      headSeq: instance.board.headSeq,
      since,
      mentionsOnly,
      messages: [],
    };
  }

  manageWorkerTimer(
    caller: Agent,
    options: {
      action: 'start' | 'stop' | 'list';
      intervalSeconds?: number;
      prompt?: string;
      timerId?: string;
    },
  ) {
    const membership = this.resolveMemberContext(caller);
    if (!membership) {
      throw new Error('swarm_timer is only available inside an active swarm.');
    }
    const instance = this.instances.get(String(membership.coordinatorId));
    if (!instance) {
      throw new Error('Swarm instance is not loaded.');
    }
    const memberName = membership.memberName;

    if (options.action === 'list') {
      const list = [...instance.timers.values()]
        .filter((t) => t.memberName === memberName)
        .map((t) => ({
          timerId: t.id,
          intervalSeconds: t.intervalSeconds,
          prompt: t.prompt,
          nextFireAt: t.nextFireAt,
        }));
      return { timers: list };
    }

    if (options.action === 'stop') {
      const stopped: string[] = [];
      for (const [id, entry] of [...instance.timers.entries()]) {
        if (entry.memberName !== memberName) continue;
        if (options.timerId !== undefined && options.timerId !== id) continue;
        clearInterval(entry.handle);
        instance.timers.delete(id);
        stopped.push(id);
      }
      return { stopped };
    }

    // Start: ensure at most one live timer per worker unless explicitly managing multiple
    for (const [id, entry] of [...instance.timers.entries()]) {
      if (entry.memberName === memberName) {
        clearInterval(entry.handle);
        instance.timers.delete(id);
      }
    }

    const intervalSeconds = Math.max(15, Math.min(3600, Math.floor(options.intervalSeconds ?? 180)));
    const prompt = (options.prompt?.trim()) || '[monitor] tick: check the swarm for a stall';
    const timerId = `timer-${memberName}-${randomUUID().slice(0, 6)}`;
    const now = Date.now();

    const isQuiescentSwarm = (): boolean => {
      this.syncLiveMemberStates(instance);
      for (const m of instance.members.values()) {
        if (m.state === 'killed' || isDaemonObserverName(m.name)) continue;
        const liveAgent = this.ctx.agents.get(m.sessionId);
        if (m.state === 'working' || liveAgent?.status === 'running') {
          return false;
        }
        if (instance.board.matchingUnreadForMember(m).length > 0) {
          return false;
        }
      }
      return true;
    };

    const entry: WorkerTimerEntry = {
      id: timerId,
      memberName,
      intervalSeconds,
      prompt,
      createdAt: new Date(now).toISOString(),
      nextFireAt: new Date(now + intervalSeconds * 1000).toISOString(),
      quiescentTicks: 0,
      handle: setInterval(() => {
        if (this.disposed) return;
        const record = instance.members.get(memberName);
        if (!record || record.state === 'killed' || instance.coordinatorFinished) {
          clearInterval(entry.handle);
          instance.timers.delete(timerId);
          return;
        }
        entry.nextFireAt = new Date(Date.now() + intervalSeconds * 1000).toISOString();

        // Zero-cost quiescence guard: if every non-daemon member (including coordinator)
        // is idle/waiting/killed with zero unread board posts, skip waking the monitor;
        // after 2 consecutive quiescent ticks, auto-stop the timer so settled swarms never burn tokens.
        if (isQuiescentSwarm()) {
          entry.quiescentTicks += 1;
          if (entry.quiescentTicks >= 2) {
            clearInterval(entry.handle);
            instance.timers.delete(timerId);
          }
          return;
        }
        entry.quiescentTicks = 0;

        const live = this.ctx.agents.get(record.sessionId);
        if (!live || live.status === 'running') return;
        live.followup(
          buildUserMessage({
            content: [{ type: 'text', text: prompt }],
            source: swarmNoticeSource(`蜂群监控定时巡检 (@${memberName})`),
          }),
        );
      }, intervalSeconds * 1000),
    };
    entry.handle.unref?.();
    instance.timers.set(timerId, entry);

    return {
      timerId,
      intervalSeconds,
      nextFireAt: entry.nextFireAt,
    };
  }

  private scheduleWakeupPass(instance: SwarmInstance): void {
    if (this.disposed) return;
    if (instance.wakeupTimer !== undefined) return;
    // Coalesce bursts of simultaneous worker posts into a single wakeup turn
    // to reduce redundant LLM turns and keep prefix cache utilization high.
    instance.wakeupTimer = setTimeout(() => {
      instance.wakeupTimer = undefined;
      this.ctx.agents.withoutInitiator(() => {
        this.runWakeupPass(instance).catch((error) => {
          this.ctx.logger.warn(`dsh-swarm: wakeup pass error: ${String(error)}`);
        });
      });
    }, 250);
  }

  private async runWakeupPass(instance: SwarmInstance): Promise<void> {
    if (this.disposed) return;
    this.syncLiveMemberStates(instance);

    let stateChanged = false;

    for (const member of instance.members.values()) {
      if (this.disposed) return;
      if (member.state === 'killed' || member.state === 'working') continue;

      // In headless mode, coordinator wakeups are steered inside agent/turn-stopping when running
      const unread = instance.board.matchingUnreadForMember(member);
      if (unread.length === 0) continue;

      let targetAgent = this.ctx.agents.get(member.sessionId);
      if (targetAgent === undefined) {
        if (member.name === 'coordinator') continue;
        try {
          targetAgent = await this.resumeWorkerAgent(instance, member);
        } catch (error) {
          member.lastError = `Resume failed: ${error instanceof Error ? error.message : String(error)}`;
          stateChanged = true;
          continue;
        }
      }

      if (targetAgent.status === 'running') {
        member.state = 'working';
        continue;
      }

      const lastUnread = unread[unread.length - 1]!;
      const maxSeq = lastUnread.seq;
      member.lastDeliveredSeq = maxSeq;
      member.waitSince = maxSeq;
      member.lastReadSeq = Math.max(member.lastReadSeq, maxSeq);
      member.state = 'working';
      stateChanged = true;

      targetAgent.followup(
        buildUserMessage({
          content: [
            {
              type: 'text',
              text: formatBoardWakeupMessage({
                recipientName: member.name,
                messages: unread,
                headSeq: instance.board.headSeq,
              }),
            },
          ],
          source: swarmNoticeSource(
            `蜂群看板唤醒 @${member.name} (#${maxSeq} 来自 @${lastUnread.author}，共 ${unread.length} 条)`,
          ),
        }),
      );
    }

    if (stateChanged) {
      instance.updatedAt = new Date().toISOString();
      this.persistAndProject(instance);
    }
  }

  private toPublicMember(m: SwarmMemberRecord): SwarmMemberPublic {
    return {
      name: m.name,
      ...(m.groupPrefix !== undefined ? { groupPrefix: m.groupPrefix } : {}),
      sessionId: String(m.sessionId),
      parentSessionId: String(m.parentSessionId),
      addedBy: m.addedBy,
      state: m.state,
      provider: m.provider,
      model: m.model,
      workspaceMode: m.workspaceMode,
      workspacePath: m.workspacePath,
      channels: [...m.channels],
      wakeMode: m.wakeMode,
      waitSince: m.waitSince,
      lastReadSeq: m.lastReadSeq,
      ...(m.lastPostSeq !== undefined ? { lastPostSeq: m.lastPostSeq } : {}),
      ...(m.lastPostTime !== undefined ? { lastPostTime: m.lastPostTime } : {}),
      ...(m.lastError !== undefined ? { lastError: m.lastError } : {}),
    };
  }

  private buildOverview(instance: SwarmInstance): SwarmOverviewData {
    // 1. Prefer narrator's view.json if valid
    const viewFile = join(instance.swarmViewDir, 'view.json');
    if (existsSync(viewFile)) {
      try {
        const raw = JSON.parse(readFileSync(viewFile, 'utf8')) as Record<string, unknown>;
        if (typeof raw === 'object' && raw !== null) {
          return {
            source: 'narrator',
            headline: typeof raw.headline === 'string' ? raw.headline : undefined,
            goal: raw.goal as SwarmOverviewData['goal'],
            runningSummary: typeof raw.running_summary === 'string' ? raw.running_summary : undefined,
            phase: raw.phase as SwarmOverviewData['phase'],
            threads: Array.isArray(raw.threads) ? (raw.threads as SwarmOverviewData['threads']) : undefined,
            workstreams: Array.isArray(raw.workstreams)
              ? (raw.workstreams as SwarmOverviewData['workstreams'])
              : undefined,
            attention: Array.isArray(raw.attention)
              ? (raw.attention as SwarmOverviewData['attention'])
              : undefined,
            milestones: Array.isArray(raw.milestones)
              ? (raw.milestones as SwarmOverviewData['milestones'])
              : undefined,
            risks: Array.isArray(raw.risks) ? (raw.risks as SwarmOverviewData['risks']) : undefined,
            now:
              typeof raw.now === 'object' && raw.now !== null
                ? (raw.now as Record<string, string>)
                : undefined,
            feedbackAck: raw.feedback_ack as SwarmOverviewData['feedbackAck'],
            updatedAt: typeof raw.updated_at === 'string' ? raw.updated_at : instance.updatedAt,
          };
        }
      } catch {
        // Ignore half-written file, fall back to plan/live
      }
    }

    // 2. Live synthesis enriched with coordinator's optional plan.json
    let planGoal: { title: string; line: string } | undefined;
    let planTasks: Record<string, string> = {};
    let planThreads: Array<{ id: string; title: string; goal?: string; tasks?: string[] }> | undefined;

    const planFile = join(instance.swarmViewDir, 'plan.json');
    if (existsSync(planFile)) {
      try {
        const rawPlan = JSON.parse(readFileSync(planFile, 'utf8')) as Record<string, unknown>;
        if (typeof rawPlan.goal === 'object' && rawPlan.goal !== null) {
          const g = rawPlan.goal as Record<string, unknown>;
          if (typeof g.title === 'string') {
            planGoal = { title: g.title, line: typeof g.line === 'string' ? g.line : '' };
          }
        }
        if (typeof rawPlan.tasks === 'object' && rawPlan.tasks !== null) {
          planTasks = rawPlan.tasks as Record<string, string>;
        }
        if (Array.isArray(rawPlan.threads)) {
          planThreads = rawPlan.threads as typeof planThreads;
        }
      } catch {
        // Ignore malformed plan.json
      }
    }

    const allMessages = instance.board.allMessages();
    const workers = [...instance.members.values()].filter(
      (m) => m.name !== 'coordinator' && !isDaemonObserverName(m.name),
    );
    const doneByAuthor = new Set<string>();
    const milestones: Array<{ id: string; text: string }> = [];
    const attention: SwarmOverviewData['attention'] = [];

    for (const msg of allMessages) {
      if (msg.isDone) {
        doneByAuthor.add(msg.author);
        const summary = msg.text.replace(/^(?:@[#a-z0-9_-]+\s+)*\[done\]\s*/i, '').slice(0, 120);
        milestones.push({
          id: `m-${msg.seq}`,
          text: `#${msg.seq} @${msg.author}: ${summary}`,
        });
      }
      if (msg.isStall) {
        attention.push({
          id: `stall-${msg.seq}`,
          kind: 'stuck',
          severity: 'high',
          title: `Stall reported at #${msg.seq}`,
          why: msg.text.slice(0, 160),
        });
      }
    }

    for (const m of instance.members.values()) {
      if (m.lastError) {
        attention.push({
          id: `err-${m.name}`,
          kind: 'error',
          severity: 'high',
          title: `@${m.name} encountered an error`,
          why: m.lastError.slice(0, 160),
        });
      }
    }

    const workstreams: NonNullable<SwarmOverviewData['workstreams']> = workers.map((w) => {
      const state =
        w.lastError !== undefined
          ? 'failed'
          : doneByAuthor.has(w.name)
            ? 'done'
            : w.state === 'working'
              ? 'active'
              : w.state === 'killed'
                ? 'done'
                : 'queued';
      const title =
        planTasks[w.name] ??
        w.brief.split('\n')[0]!.replace(/^@[a-z0-9_-]+\s+/i, '').slice(0, 72);
      const lastMsg =
        w.lastPostSeq !== undefined ? allMessages[w.lastPostSeq - 1] : undefined;
      const note = lastMsg
        ? `#${lastMsg.seq}: ${lastMsg.text.slice(0, 90)}`
        : w.state === 'working'
          ? 'Working on initial brief'
          : `State: ${w.state}`;
      return {
        id: `ws-${w.name}`,
        title,
        owners: [w.name],
        state,
        note,
      };
    });

    const workingCount = workers.filter((w) => w.state === 'working').length;
    const doneCount = workstreams.filter((ws) => ws.state === 'done').length;

    const threads: NonNullable<SwarmOverviewData['threads']> =
      planThreads && planThreads.length > 0
        ? planThreads.map((pt) => ({
            id: pt.id,
            title: pt.title,
            goal: pt.goal,
            workstreams: (pt.tasks ?? []).map((t) => `ws-${t}`),
          }))
        : [
            {
              id: 't-main',
              title: instance.title || 'Swarm Workstreams',
              goal: `${doneCount}/${workers.length} worker streams completed`,
              now:
                workingCount > 0
                  ? `${workingCount} worker(s) actively running`
                  : instance.coordinatorFinished
                    ? 'Completed'
                    : 'Waiting for next step',
              workstreams: workstreams.map((ws) => ws.id),
              attention: attention.map((a) => a.id),
            },
          ];

    return {
      source: planGoal !== undefined ? 'plan' : 'live',
      headline:
        planGoal?.line ||
        `${workers.length} worker(s) · ${workingCount} working · ${allMessages.length} board posts`,
      goal: planGoal ?? {
        title: instance.title || 'Active Multi-Agent Swarm',
        line: `${doneCount} of ${workers.length} streams reported [done]`,
      },
      runningSummary:
        workingCount > 0
          ? `${workingCount} agent(s) currently working across ${instance.board.allChannels().length} channel(s).`
          : instance.coordinatorFinished
            ? 'Swarm marked [done] by coordinator.'
            : 'All workers currently parked on the board.',
      threads,
      workstreams,
      attention: attention.slice(-6),
      milestones: milestones.slice(-8),
      updatedAt: instance.updatedAt,
    };
  }

  buildProjectionView(instance: SwarmInstance): SwarmProjectionView {
    this.syncLiveMemberStates(instance);
    const allMsgs = instance.board.allMessages();
    const recentPosts = allMsgs.slice(-60);
    return {
      swarmId: instance.swarmId,
      coordinatorSessionId: String(instance.coordinatorId),
      title: instance.title,
      createdAt: instance.createdAt,
      updatedAt: instance.updatedAt,
      headSeq: instance.board.headSeq,
      swarmViewDir: instance.swarmViewDir,
      members: [...instance.members.values()].map((m) => this.toPublicMember(m)),
      channels: instance.board.publicChannels(instance.members.values()),
      recentPosts,
      overview: this.buildOverview(instance),
    };
  }

  private publishProjection(_instance: SwarmInstance): void {
    // Do NOT append custom `swarm/snapshot` events to DSH Session logs:
    // Session Format V4 (dsh >= 0.2.2) refuses to load logs containing unknown
    // event types not marked `ignorable: true`, and `Session.append()` does not
    // expose an `ignorable` option. All live Swarm UI state is served via
    // `/swarm-rpc/projection` & `/swarm-ui/api/swarm` and persisted in ~/.dsh/swarms/.
  }

  private persistAndProject(instance: SwarmInstance): void {
    this.publishProjection(instance);

    const payload: PersistedSwarmState = {
      version: 1,
      swarmId: instance.swarmId,
      coordinatorSessionId: String(instance.coordinatorId),
      title: instance.title,
      createdAt: instance.createdAt,
      updatedAt: instance.updatedAt,
      retiredNames: [...instance.retiredNames],
      channels: instance.board.allChannels(),
      members: [...instance.members.values()],
      messages: [...instance.board.allMessages()],
    };

    const json = JSON.stringify(payload, null, 2);
    instance.persistChain = instance.persistChain
      .then(async () => {
        await mkdir(instance.persistDir, { recursive: true });
        const tmpFile = join(instance.persistDir, 'state.json.tmp');
        const outFile = join(instance.persistDir, 'state.json');
        await writeFile(tmpFile, json, 'utf8');
        await rename(tmpFile, outFile);
      })
      .catch((error) => {
        this.ctx.logger.warn(`dsh-swarm: failed writing state.json: ${String(error)}`);
      });
  }

  // ── Client UI RPC Surface ───────────────────────────────────────────────────

  resolveInstanceForSession(
    sessionIdStr: string,
  ): { instance: SwarmInstance; memberName: string } | undefined {
    const trimmed = sessionIdStr.trim();
    if (!trimmed) return undefined;

    const direct = this.loadOrGetExistingInstance(makeSessionId(trimmed));
    if (direct) return { instance: direct, memberName: 'coordinator' };

    const mapped = this.agentMembership.get(trimmed);
    if (mapped) {
      const inst = this.loadOrGetExistingInstance(mapped.coordinatorId);
      if (inst) return { instance: inst, memberName: mapped.memberName };
    }

    // Check any loaded instances (including killed members)
    for (const inst of this.instances.values()) {
      for (const m of inst.members.values()) {
        if (String(m.sessionId) === trimmed) {
          return { instance: inst, memberName: m.name };
        }
      }
    }

    // Cold scan persisted swarms on disk (e.g. opening a worker session directly after restart)
    try {
      const rootDir = join(resolveDshHomeDir(), 'swarms');
      if (existsSync(rootDir)) {
        for (const sub of readdirSync(rootDir)) {
          const stateFile = join(rootDir, sub, 'state.json');
          if (!existsSync(stateFile)) continue;
          const raw = JSON.parse(readFileSync(stateFile, 'utf8')) as PersistedSwarmState;
          if (raw.version !== 1 || typeof raw.coordinatorSessionId !== 'string') continue;
          const hit = Array.isArray(raw.members)
            ? raw.members.find((m) => String(m?.sessionId) === trimmed)
            : undefined;
          if (hit) {
            const inst = this.loadOrGetExistingInstance(makeSessionId(raw.coordinatorSessionId));
            if (inst) return { instance: inst, memberName: hit.name };
          }
        }
      }
    } catch {
      // ignore disk scan error
    }

    return undefined;
  }

  private resolveCoordinatorIdForUi(sessionIdStr: string): SessionId | undefined {
    return this.resolveInstanceForSession(sessionIdStr)?.instance.coordinatorId;
  }

  getProjection(sessionIdStr: string): SwarmProjectionView | null {
    const coordId = this.resolveCoordinatorIdForUi(sessionIdStr);
    if (!coordId) return null;
    const instance = this.loadOrGetExistingInstance(coordId);
    if (!instance) return null;
    return this.buildProjectionView(instance);
  }

  readBoardRpc(params: {
    sessionId: string;
    since?: number;
    limit?: number;
    channel?: string;
  }) {
    const coordId = this.resolveCoordinatorIdForUi(params.sessionId);
    if (!coordId) {
      return {
        headSeq: 0,
        hasMore: false,
        messages: [] as SwarmBoardMessage[],
        channels: [],
      };
    }
    const instance = this.loadOrGetExistingInstance(coordId);
    if (!instance) {
      return {
        headSeq: 0,
        hasMore: false,
        messages: [] as SwarmBoardMessage[],
        channels: [],
      };
    }
    const res = instance.board.read({
      viewerName: 'coordinator',
      viewerChannels: ['main'],
      since: params.since ?? 0,
      limit: params.limit ?? 200,
      channel: params.channel || '*',
    });
    return {
      headSeq: res.headSeq,
      hasMore: res.hasMore,
      messages: res.messages,
      channels: instance.board.publicChannels(instance.members.values()),
    };
  }

  postHumanMessageRpc(params: {
    sessionId: string;
    text: string;
    channel?: string;
  }): SwarmBoardMessage {
    const coordId = this.resolveCoordinatorIdForUi(params.sessionId);
    if (!coordId) throw new Error('No active swarm for this session.');
    const instance = this.loadOrGetExistingInstance(coordId);
    if (!instance) throw new Error('No active swarm for this session.');

    const msg = instance.board.post(
      'coordinator',
      params.text,
      params.channel?.trim().toLowerCase() || 'main',
    );
    const coord = instance.members.get('coordinator');
    if (coord) {
      coord.lastPostSeq = msg.seq;
      coord.lastPostTime = msg.timestamp;
      coord.lastReadSeq = Math.max(coord.lastReadSeq, msg.seq);
      coord.lastDeliveredSeq = Math.max(coord.lastDeliveredSeq, msg.seq);
    }
    instance.updatedAt = new Date().toISOString();
    this.persistAndProject(instance);
    this.scheduleWakeupPass(instance);
    instance.notifyWakeWaiters();
    return msg;
  }

  async killMemberRpc(params: {
    sessionId: string;
    name: string;
  }): Promise<{ killed: string[] }> {
    const coordId = this.resolveCoordinatorIdForUi(params.sessionId);
    if (!coordId) throw new Error('No active swarm for this session.');
    const instance = this.loadOrGetExistingInstance(coordId);
    if (!instance) throw new Error('No active swarm for this session.');

    const rawName = params.name.trim().toLowerCase();
    const killed: string[] = [];
    if (rawName === '*all*') {
      for (const m of instance.members.values()) {
        if (m.name !== 'coordinator' && m.state !== 'killed') {
          await this.terminateSingleMember(instance, m);
          killed.push(m.name);
        }
      }
    } else {
      const target = instance.members.get(rawName);
      if (!target || target.state === 'killed' || target.name === 'coordinator') {
        throw new Error(`Cannot kill "${rawName}".`);
      }
      await this.terminateSingleMember(instance, target);
      killed.push(target.name);
    }

    instance.updatedAt = new Date().toISOString();
    this.persistAndProject(instance);
    instance.notifyWakeWaiters();
    return { killed };
  }

  async prepareMemberSessionRpc(params: {
    sessionId: string;
    targetSessionId: string;
  }): Promise<{
    isCoordinator: boolean;
    sessionId: string;
    parentSessionId: string;
    name: string;
    mode: 'continuable';
  }> {
    const resolved =
      this.resolveInstanceForSession(params.sessionId) ??
      this.resolveInstanceForSession(params.targetSessionId);
    if (!resolved) {
      throw new Error('No swarm found for this session.');
    }
    const { instance } = resolved;
    const target = [...instance.members.values()].find(
      (m) => String(m.sessionId) === params.targetSessionId,
    );
    if (!target) {
      return {
        isCoordinator: params.targetSessionId === String(instance.coordinatorId),
        sessionId: params.targetSessionId,
        parentSessionId: String(instance.coordinatorId),
        name: params.targetSessionId === String(instance.coordinatorId) ? 'coordinator' : '',
        mode: 'continuable',
      };
    }

    if (target.name === 'coordinator') {
      return {
        isCoordinator: true,
        sessionId: String(target.sessionId),
        parentSessionId: String(target.parentSessionId),
        name: target.name,
        mode: 'continuable',
      };
    }

    // Ensure the child session has a format-matching `subagent/descriptor` (v3 on dsh >= 0.2.2)
    // so both new and legacy pre-v0.4.0 swarm workers open cleanly in DSH Desktop.
    try {
      const liveSession =
        this.ctx.agents.get(target.sessionId)?.session ??
        this.ctx.get('sessions')?.get(target.sessionId);
      if (liveSession) {
        const ver = (liveSession.header as { version?: number }).version ?? 4;
        const wanted = ver >= 4 ? 3 : 2;
        const events = getSessionEvents(liveSession);
        let latestDescVer = 0;
        for (let i = events.length - 1; i >= 0; i--) {
          if (events[i]?.type === 'subagent/descriptor') {
            latestDescVer = Number((events[i]?.data as { version?: number })?.version) || 0;
            break;
          }
        }
        if (latestDescVer !== wanted) {
          liveSession.append(
            'subagent/descriptor',
            buildSubagentDescriptor({
              label: `@${target.name}`,
              agentProvider: target.provider,
              agentModel: target.model,
              sessionVersion: ver,
            }),
          );
        }
      } else {
        const persistence = this.ctx.get('sessionPersistence');
        if (persistence !== undefined) {
          const loaded = await persistence.readFrom(target.sessionId, 0);
          let latestDescVer = 0;
          for (let i = loaded.length - 1; i >= 0; i--) {
            if (loaded[i]?.type === 'subagent/descriptor') {
              latestDescVer = Number((loaded[i]?.data as { version?: number })?.version) || 0;
              break;
            }
          }
          // Upgrade legacy v2 descriptor on disk cleanly via official Session.append
          if (loaded.length > 0 && latestDescVer === 2) {
            const handle = await this.ctx.agents.resume({
              resumeSessionId: target.sessionId,
              agentOptions: {
                provider: target.provider,
                model: target.model,
              },
            });
            try {
              const ver = (handle.agent.session.header as { version?: number }).version ?? 4;
              if (ver >= 4) {
                handle.agent.session.append(
                  'subagent/descriptor',
                  buildSubagentDescriptor({
                    label: `@${target.name}`,
                    agentProvider: target.provider,
                    agentModel: target.model,
                    sessionVersion: ver,
                  }),
                );
              }
            } finally {
              await handle.dispose();
            }
          }
        }
      }
    } catch {
      // Non-fatal: proceed to open in UI even if descriptor upgrade was not applicable
    }

    return {
      isCoordinator: false,
      sessionId: String(target.sessionId),
      parentSessionId: String(target.parentSessionId),
      name: target.name,
      mode: 'continuable',
    };
  }
}
