import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

// Resolve @deepseek-ai/* peer packages from ~/.dsh/profiles/node_modules
const dshHome = process.env.DSH_HOME || join(process.env.USERPROFILE || process.env.HOME, '.dsh');
const fallbackReq = createRequire(join(dshHome, 'profiles', 'web', 'package.json'));

const { SwarmBoard, parsePostMetadata, validateWorkerBaseName } = await import('../lib/host/board.js');
const { provisionWorkerWorkspace, cleanupWorkerWorkspace } = await import('../lib/host/workspace.js');

test('SwarmBoard parses @mentions, @#channels, @all, [done], [stall], and refuses @#main', () => {
  const meta = parsePostMetadata('@verifier @parser-1 [done] Fixed parser tests! See @#backend\nScreenshot: /tmp/a.png | Updated layout');
  assert.deepEqual(meta.mentions, ['verifier', 'parser-1']);
  assert.deepEqual(meta.channelMentions, ['backend']);
  assert.equal(meta.broadcastAll, false);
  assert.equal(meta.isDone, true);
  assert.equal(meta.isStall, false);
  assert.deepEqual(meta.screenshot, { path: '/tmp/a.png', caption: 'Updated layout' });

  const leadAlias = parsePostMetadata('@lead @coordinator [done] Verified.');
  assert.deepEqual(leadAlias.mentions, ['coordinator']);
  assert.equal(leadAlias.isDone, true);

  const board = new SwarmBoard();
  assert.throws(() => board.post('coordinator', 'Hello @#main wake up!'), /@#main/);

  assert.throws(() => validateWorkerBaseName('coordinator'), /reserved/);
  assert.throws(() => validateWorkerBaseName('lead'), /reserved/);
  assert.throws(() => validateWorkerBaseName('all'), /reserved/);
  assert.throws(() => validateWorkerBaseName('BadUpper'), /Invalid worker name/);
  validateWorkerBaseName('parser-1');
});

test('SwarmBoard channel visibility and wakeup doorbell matching', () => {
  const board = new SwarmBoard();
  board.createChannel('backend', 'Backend API', 'coordinator');
  board.createChannel('ui', 'Frontend UI', 'coordinator');

  const parserMember = {
    name: 'worker-1',
    groupPrefix: 'worker',
    sessionId: 's-1',
    parentSessionId: 's-coord',
    addedBy: 'coordinator',
    brief: 'do backend',
    workspaceMode: 'inherit',
    workspacePath: '/tmp',
    baseWorkspacePath: '/tmp',
    ownedWorkspace: false,
    provider: 'mock',
    model: 'm1',
    channels: ['backend', 'main'],
    state: 'waiting',
    wakeMode: 'mentions',
    waitSince: 0,
    lastReadSeq: 0,
    lastDeliveredSeq: 0,
    createdAt: new Date().toISOString(),
  };

  const narratorMember = {
    ...parserMember,
    name: 'narrator',
    groupPrefix: undefined,
    channels: ['main'],
    wakeMode: 'all',
  };

  // Post in #ui without mentioning worker-1 -> should NOT wake worker-1, SHOULD wake narrator
  const m1 = board.post('ui-dev', 'Working on button styles', 'ui');
  assert.equal(board.doesPostWakeMember(m1, parserMember), false);
  assert.equal(board.doesPostWakeMember(m1, narratorMember), true);
  assert.equal(
    board.read({ viewerName: 'worker-1', viewerChannels: ['backend', 'main'], since: 0 }).messages.length,
    0,
  );
  // Privileged observer sees #ui
  assert.equal(
    board.read({ viewerName: 'narrator', viewerChannels: ['main'], since: 0 }).messages.length,
    1,
  );

  // Group prefix mention @worker from #ui crosses channels and wakes worker-1!
  const m2 = board.post('coordinator', '@worker please check API contract', 'ui');
  assert.equal(board.doesPostWakeMember(m2, parserMember), true);

  // Channel mention @#backend wakes subscribers of #backend
  parserMember.waitSince = m2.seq;
  const m3 = board.post('coordinator', '@#backend is schema frozen?', 'main');
  assert.equal(board.doesPostWakeMember(m3, parserMember), true);
});

test('Workspace provisioning supports inherit, share, branch, and safe cleanup', async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'dsh-swarm-ws-test-'));
  const repoDir = join(tempRoot, 'repo');
  const wsRoot = join(tempRoot, 'workspaces');

  try {
    execFileSync('git', ['init', repoDir], { stdio: 'ignore' });
    execFileSync('git', ['-C', repoDir, 'config', 'user.email', 'test@example.com'], { stdio: 'ignore' });
    execFileSync('git', ['-C', repoDir, 'config', 'user.name', 'Test'], { stdio: 'ignore' });
    writeFileSync(join(repoDir, 'hello.txt'), 'v1\n', 'utf8');
    execFileSync('git', ['-C', repoDir, 'add', '.'], { stdio: 'ignore' });
    execFileSync('git', ['-C', repoDir, 'commit', '-m', 'init'], { stdio: 'ignore' });

    const shared = await provisionWorkerWorkspace({
      mode: 'share',
      baseCwd: repoDir,
      workspacesRoot: wsRoot,
      workerName: 'author-a',
    });
    assert.equal(shared.ownedWorkspace, true);
    assert.equal(existsSync(join(shared.workspacePath, 'hello.txt')), true);
    const branchOut = execFileSync('git', ['-C', shared.workspacePath, 'branch', '--show-current'], {
      encoding: 'utf8',
    }).trim();
    assert.equal(branchOut, 'swarm/author-a');

    await cleanupWorkerWorkspace(wsRoot, shared.workspacePath, shared.ownedWorkspace);
    assert.equal(existsSync(shared.workspacePath), false);
    assert.equal(existsSync(join(repoDir, 'hello.txt')), true);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('End-to-end Swarm integration on real @deepseek-ai/cordis + dsh-agent-loop', async () => {
  const cordisPkg = fallbackReq.resolve('@deepseek-ai/cordis');
  const llmPkg = fallbackReq.resolve('@deepseek-ai/dsh-llm');
  const sessionPkg = fallbackReq.resolve('@deepseek-ai/dsh-session');
  const agentPkg = fallbackReq.resolve('@deepseek-ai/dsh-agent');
  const loopPkg = fallbackReq.resolve('@deepseek-ai/dsh-agent-loop');
  const sysPromptPkg = fallbackReq.resolve('@deepseek-ai/dsh-system-prompt');
  const toolsPkg = fallbackReq.resolve('@deepseek-ai/dsh-tools');
  const skillPkg = fallbackReq.resolve('@deepseek-ai/dsh-skill');
  const commandsPkg = fallbackReq.resolve('@deepseek-ai/dsh-commands');
  const projPkg = fallbackReq.resolve('@deepseek-ai/dsh-session-projection');

  const { Context } = await import(pathToFileURL(cordisPkg).href);
  const { default: LlmRuntime, LlmAdapter, CallId, createUserMessage } = await import(pathToFileURL(llmPkg).href);
  const { default: SessionStore, SessionId } = await import(pathToFileURL(sessionPkg).href);
  const { default: AgentRegistry } = await import(pathToFileURL(agentPkg).href);
  const { default: AgentLoop } = await import(pathToFileURL(loopPkg).href);
  const { default: SystemPrompt } = await import(pathToFileURL(sysPromptPkg).href);
  const { default: ToolRuntime } = await import(pathToFileURL(toolsPkg).href);
  const { default: SkillRegistry } = await import(pathToFileURL(skillPkg).href);
  const { default: CommandRuntime } = await import(pathToFileURL(commandsPkg).href);
  const { default: SessionProjectionRegistry } = await import(pathToFileURL(projPkg).href);

  const tempHome = mkdtempSync(join(tmpdir(), 'dsh-swarm-e2e-'));
  const prevHome = process.env.DSH_HOME;
  process.env.DSH_HOME = tempHome;

  // Scripted deterministic multi-agent collaboration over LlmAdapter:
  // 1. Coordinator names the swarm, spawns @worker, and parks.
  // 2. @worker executes its brief and posts `@coordinator [done] Slice complete!`, waking Coordinator!
  // 3. Coordinator reads the wakeup, posts closing `[done] All finished`, and replies to user.
  let coordStep = 0;
  let workerStep = 0;
  let coordinatorWokenWithDone = false;

  function* emitToolCalls(calls) {
    for (let i = 0; i < calls.length; i++) {
      const c = calls[i];
      yield { type: 'block-start', index: i, blockType: 'tool-call' };
      yield {
        type: 'block-end',
        index: i,
        block: {
          type: 'tool-call',
          id: c.id,
          name: c.name,
          arguments: JSON.stringify(c.args),
        },
      };
    }
    yield { type: 'usage', usage: { inputTokens: 20, outputTokens: 15 } };
    yield { type: 'finish', reason: { kind: 'tool-calls' } };
  }

  function* emitText(text) {
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'text-delta', index: 0, text };
    yield { type: 'block-end', index: 0, block: { type: 'text', text } };
    yield { type: 'usage', usage: { inputTokens: 15, outputTokens: 10 } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }

  let coordSystemPrompt = null;
  let coordToolsJson = null;
  let coordAfterSwarmToolsJson = null;
  let workerSystemPrompt = null;
  let workerToolsJson = null;

  class MockSwarmLlmAdapter extends LlmAdapter {
    providerInfo(provider) {
      return { id: provider, name: 'Mock Provider' };
    }
    async listModels(provider) {
      return [
        { provider, id: 'mock-fast', name: 'Mock Fast' },
        { provider, id: 'mock-pro', name: 'Mock Pro' },
      ];
    }
    async resolveModel(provider, model) {
      return { provider, id: model, name: model };
    }
    async *stream(options) {
      const systemText = options.system ?? '';
      const allMsgsText = JSON.stringify(options.messages ?? []);
      const isWorker = allMsgsText.includes('<swarm_worker>');
      const lastMsgText = JSON.stringify(options.messages[options.messages.length - 1] ?? '');
      const toolsJson = JSON.stringify(options.tools ?? []);

      if (isWorker) {
        if (workerSystemPrompt === null) {
          workerSystemPrompt = systemText;
          workerToolsJson = toolsJson;
        }
        workerStep += 1;
        if (workerStep === 1) {
          yield* emitToolCalls([
            {
              id: CallId('call-worker-post-1'),
              name: 'post_message',
              args: { text: '@coordinator [done] Implemented feature X and verified tests pass!' },
            },
          ]);
          return;
        }
        yield* emitText('Posted completion to board; parking now.');
        return;
      }

      // Coordinator turns
      coordStep += 1;
      if (coordStep === 1) {
        coordSystemPrompt = systemText;
        coordToolsJson = toolsJson;
        yield* emitToolCalls([
          {
            id: CallId('call-coord-title'),
            name: 'swarm',
            args: { action: 'title', title: 'Feature X Swarm' },
          },
          {
            id: CallId('call-coord-add'),
            name: 'swarm',
            args: {
              action: 'add',
              name: 'builder',
              brief: 'Implement feature X and report [done] to @coordinator.',
            },
          },
        ]);
        return;
      }

      if (coordStep === 2) {
        coordAfterSwarmToolsJson = toolsJson;
        yield* emitText('Swarm launched with @builder; waiting for board report.');
        return;
      }

      if (lastMsgText.includes('Implemented feature X')) {
        coordinatorWokenWithDone = true;
      }

      if (coordStep === 3) {
        yield* emitToolCalls([
          {
            id: CallId('call-coord-done'),
            name: 'post_message',
            args: { text: '[done] Feature X delivered by @builder.' },
          },
        ]);
        return;
      }

      yield* emitText('Swarm completed Feature X!');
    }
  }

  const root = new Context();
  try {
    await root.plugin(LlmRuntime);
    await root.plugin(SessionStore);
    await root.plugin(SessionProjectionRegistry);
    await root.plugin(SystemPrompt, { persona: 'You are a helpful coding assistant.' });
    await root.plugin(ToolRuntime);
    await root.plugin(SkillRegistry);
    await root.plugin(CommandRuntime);
    await root.plugin(AgentRegistry);
    await root.plugin(AgentLoop, { agents: [] });

    const swarmPlugin = await import('../lib/index.js');
    await root.plugin(swarmPlugin);

    root.llm.registerAdapter(['mock'], new MockSwarmLlmAdapter());

    // Verify /swarm skill and /swarm-status command registered
    const skills = await root.skills.list();
    assert.ok(skills.some((s) => s.name === 'swarm' && s.invocation.userInvocable === true));
    assert.ok(skills.some((s) => s.name === 'swarm-monitor' && s.invocation.modelInvocable === true));

    const coordHandle = await root.agents.create({
      sessionId: SessionId('coord-session-1'),
      meta: { cwd: tempHome },
      agentOptions: { provider: 'mock', model: 'mock-fast' },
    });

    // Trigger coordinator with /swarm prompt
    coordHandle.agent.followup(
      createUserMessage({
        content: [{ type: 'text', text: '/swarm Build feature X' }],
        source: { kind: 'user' },
      }),
    );

    // Wait until worker wakes coordinator and coordinator posts final [done]
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      const proj = root.swarms.getProjection('coord-session-1');
      if (coordinatorWokenWithDone && proj && proj.headSeq >= 3 && coordHandle.agent.status === 'idle') {
        break;
      }
      await new Promise((r) => setTimeout(r, 50));
    }

    assert.equal(coordinatorWokenWithDone, true, 'Worker @coordinator [done] post must wake coordinator');
    // Verify 100% byte-for-byte KV-cache prefix identity across Coordinator (before/after /swarm) and Worker
    assert.ok(coordSystemPrompt && workerSystemPrompt, 'Expected both coordinator and worker LLM calls');
    assert.equal(coordAfterSwarmToolsJson, coordToolsJson, 'Coordinator [tools] prefix must not mutate mid-session');
    assert.equal(workerToolsJson, coordToolsJson, 'Coordinator and Worker must share 100% identical [tools] prefix');
    assert.equal(workerSystemPrompt, coordSystemPrompt, 'Coordinator and Worker must share 100% identical systemPrompt prefix');
    assert.equal(workerSystemPrompt.includes('<swarm_worker>'), false, 'Per-worker identity must not pollute systemPrompt');
    // Verify ZERO custom `swarm/snapshot` events polluted the coordinator's session log (Format V4 safety)
    const coordEvents = coordHandle.agent.session.events ?? coordHandle.agent.session.snapshotEvents?.() ?? [];
    assert.equal(
      coordEvents.some((ev) => ev.type === 'swarm/snapshot'),
      false,
      'Must never append unknown swarm/snapshot events to DSH Session log',
    );
    const projection = root.swarms.getProjection('coord-session-1');
    assert.ok(projection);
    assert.equal(projection.title, 'Feature X Swarm');
    assert.equal(projection.headSeq, 3);
    assert.ok(projection.members.some((m) => m.name === 'builder'));
    assert.equal(projection.overview?.workstreams?.[0]?.state, 'done');

    // Test /swarm-status human command
    const cmdExec = await root.commands.execute(
      coordHandle.agent,
      '/swarm-status',
      [],
      new AbortController().signal,
    );
    assert.equal(cmdExec?.result.kind, 'success');
    assert.match(cmdExec?.result.text ?? '', /Feature X Swarm/);

    // Test model switch & kill
    await root.swarms.killMemberRpc({ sessionId: 'coord-session-1', name: 'builder' });
    const afterKill = root.swarms.getProjection('coord-session-1');
    assert.equal(afterKill?.members.find((m) => m.name === 'builder')?.state, 'killed');

    // Test model switch, sharded add,swarm_wait, and retired-name refusal
    const sharded = await root.swarms.getProjection('coord-session-1');
    assert.ok(sharded);

    // Retired killed name cannot be reused
    await assert.rejects(
      () =>
        coordHandle.agent.ctx.get('tools')
          ? root.tools.execute({
              callId: CallId('c-reuse'),
              name: 'swarm',
              arguments: { action: 'add', name: 'builder', brief: 'reuse killed name' },
              signal: new AbortController().signal,
              agent: coordHandle.agent,
            }).then((r) => {
              if (r.isError) throw new Error(r.error.message);
              return r;
            })
          : Promise.reject(new Error('missing tools')),
      /cannot be reused/,
    );

    // Switch coordinator model + spawn sharded group with fork: "coordinator"
    const modelSwitchRes = await root.tools.execute({
      callId: CallId('c-model'),
      name: 'swarm',
      arguments: { action: 'model', model: 'mock/mock-pro' },
      signal: new AbortController().signal,
      agent: coordHandle.agent,
    });
    assert.equal(modelSwitchRes.isError, false);
    assert.equal(modelSwitchRes.value.fullModel, 'mock/mock-pro');

    const shardedAddRes = await root.tools.execute({
      callId: CallId('c-shard'),
      name: 'swarm',
      arguments: {
        action: 'add',
        name: 'shard',
        brief: 'Audit module slice',
        tasks: ['Slice A', 'Slice B'],
        fork: 'coordinator',
      },
      signal: new AbortController().signal,
      agent: coordHandle.agent,
    });
    assert.equal(shardedAddRes.isError, false);
    assert.equal(shardedAddRes.value.added.length, 2);
    assert.equal(shardedAddRes.value.added[0].name, 'shard-1');
    assert.equal(shardedAddRes.value.added[1].name, 'shard-2');
    assert.equal(shardedAddRes.value.added[0].model, 'mock/mock-pro');

    // Verify full 5-tab Swarm Board UI snapshot (Overview, Board, Members, Graph/Hive, Raw)
    const snap1 = root.swarms.getBoardSnapshot('coord-session-1');
    assert.equal(snap1.builtinOverview, true);
    assert.equal(snap1.graphTab, true);
    assert.equal(snap1.rawTab, true);
    assert.equal(snap1.title, 'Feature X Swarm');
    assert.equal(snap1.member, 'coordinator');
    assert.ok(Array.isArray(snap1.edges) && snap1.edges.length >= 2, 'Should compute @mention edges');
    assert.ok(snap1.plan && Array.isArray(snap1.plan.threads), 'Sharded workers should auto-synthesize Hive plan threads');
    assert.ok(snap1.raw && typeof snap1.raw.members === 'string' && typeof snap1.raw.board === 'string');

    // Verify etag hit returns unchanged: true
    const snapUnchanged = root.swarms.getBoardSnapshot('coord-session-1', { etag: snap1.etag });
    assert.equal(snapUnchanged.unchanged, true);

    // Verify resolving from a worker's own sessionId highlights that worker as `member`
    const shard1SessionId = shardedAddRes.value.added[0].sessionId;
    const workerSnap = root.swarms.getBoardSnapshot(shard1SessionId, { omitRaw: '1' });
    assert.equal(workerSnap.swarm, 'coord-session-1');
    assert.equal(workerSnap.member, 'shard-1');
    assert.equal(workerSnap.raw, undefined);

    // Verify coordinator plan.json overrides auto-plan for custom Hive hexagon threads
    writeFileSync(
      join(projection.swarmViewDir, 'plan.json'),
      JSON.stringify({
        goal: { title: 'Custom Hive Goal', line: '2 threads' },
        tasks: { 'shard-1': 'Slice A task', 'shard-2': 'Slice B task' },
        threads: [
          { id: 't-a', title: 'Thread Alpha', tasks: ['shard-1'] },
          { id: 't-b', title: 'Thread Beta', tasks: ['shard-2'] },
        ],
      }),
      'utf8',
    );
    const snapWithPlan = root.swarms.getBoardSnapshot('coord-session-1');
    assert.equal(snapWithPlan.plan.goal.title, 'Custom Hive Goal');
    assert.equal(snapWithPlan.plan.threads.length, 2);

    // Verify embedded HTML bundle contains Hive, Graph, Overview, Members, Board, Raw & GIF export
    const { BoardUiService } = await import('../lib/host/board-ui-server.js');
    const uiSvc = new BoardUiService(root, root.swarms);
    const bundle = uiSvc.getEmbeddedBundle();
    assert.match(bundle.htmlTemplate, /id="gview-hive"/);
    assert.match(bundle.htmlTemplate, /id="tabbtn-graph"/);
    assert.match(bundle.htmlTemplate, /id="graph-export-gif"/);
    assert.ok(bundle.narratorBootstrapJs.includes('window.narrator'));

    // Kill entire sharded group by prefix "shard"
    const groupKillRes = await root.tools.execute({
      callId: CallId('c-kill-group'),
      name: 'swarm',
      arguments: { action: 'kill', name: 'shard' },
      signal: new AbortController().signal,
      agent: coordHandle.agent,
    });
    assert.equal(groupKillRes.isError, false);
    assert.deepEqual(groupKillRes.value.killed, ['shard-1', 'shard-2']);

    await coordHandle.dispose();
  } finally {
    await root.fiber.dispose();
    if (prevHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prevHome;
    rmSync(tempHome, { recursive: true, force: true });
  }
});

test('dsh >=0.2.2 Desktop compat: connection.rpc.handle with strict owner.webServer and Session.snapshotEvents()', async () => {
  const { Context, Service } = await import('@deepseek-ai/cordis');
  const { LlmRuntime } = await import('@deepseek-ai/dsh-llm');
  const { SessionStore } = await import('@deepseek-ai/dsh-session');
  const { SessionProjectionRegistry } = await import('@deepseek-ai/dsh-session-projection');
  const { SystemPrompt } = await import('@deepseek-ai/dsh-system-prompt');
  const { ToolRuntime } = await import('@deepseek-ai/dsh-tools');
  const { AgentRegistry } = await import('@deepseek-ai/dsh-agent');
  const { AgentLoop } = await import('@deepseek-ai/dsh-agent-loop');
  const {
    buildSubagentCatalogEntry,
    buildSubagentDescriptor,
    getSessionEvents,
    getSessionSeedLength,
    swarmNoticeSource,
  } = await import('../lib/host/dsh-compat.js');

  // 0. Verify Format V4 message source never uses retired `kind: 'plugin'`
  const noticeSrc = swarmNoticeSource('Swarm brief');
  assert.notEqual(noticeSrc.kind, 'plugin');
  assert.equal(noticeSrc.kind, 'team-message');

  // 1. Verify getSessionEvents / getSessionSeedLength & subagent v3 descriptor/catalog on dsh@0.2.2-rc.5
  const descV4 = buildSubagentDescriptor({
    label: '@builder',
    agentProvider: 'deepseek',
    agentModel: 'deepseek-chat',
    sessionVersion: 4,
  });
  assert.equal(descV4.version, 3);
  assert.equal(descV4.mode, 'continuable');
  const descV3 = buildSubagentDescriptor({
    label: '@builder',
    agentProvider: 'deepseek',
    agentModel: 'deepseek-chat',
    sessionVersion: 3,
  });
  assert.equal(descV3.version, 2);
  const catNamed = buildSubagentCatalogEntry({
    childId: 'session-child-1',
    childCreatedAt: 1700000000000,
    label: '@builder-1',
    memberName: 'builder-1',
  });
  assert.equal(catNamed.version, 3);
  assert.equal(catNamed.name, 'builder-1');
  const catUnderscore = buildSubagentCatalogEntry({
    childId: 'session-child-2',
    childCreatedAt: 1700000000000,
    label: '@api_flow',
    memberName: 'api_flow',
  });
  assert.equal(catUnderscore.version, 1);
  assert.equal(catUnderscore.name, undefined);
  const v022Session = {
    seq: 3,
    header: { id: 's-1', isSeeded: true },
    inheritedEventCount: 1,
    snapshotEvents: () => [
      { seq: 0, type: 'turn/start', time: 1, data: {} },
      { seq: 1, type: 'step/start', time: 2, data: {} },
      { seq: 2, type: 'tool/call', time: 3, data: { name: 'read_file', arguments: '{"path":"/tmp/a.ts"}' } },
    ],
  };
  assert.equal(getSessionEvents(v022Session).length, 3);
  assert.equal(getSessionSeedLength(v022Session), 1);

  // 2. Verify dsh-swarm registers BOTH /swarm-rpc and /swarm-ui when connection.rpc.handle accesses owner.webServer
  const registeredPrefixes = [];
  class MockWebServer extends Service {
    constructor(ctx) {
      super(ctx, 'webServer');
    }
    register(route) {
      registeredPrefixes.push(route.path);
      return () => {};
    }
  }
  class MockStrictConnection extends Service {
    constructor(ctx) {
      super(ctx, 'connection');
    }
    get rpc() {
      const owner = this.ctx;
      return {
        handle: (channel, _handler) =>
          owner.effect(() => owner.webServer.register({ kind: 'prefix', path: channel, handler: () => {} })),
      };
    }
  }

  const root = new Context();
  try {
    await root.plugin(LlmRuntime);
    await root.plugin(SessionStore);
    await root.plugin(SessionProjectionRegistry);
    await root.plugin(SystemPrompt, { persona: 'test' });
    await root.plugin(ToolRuntime);
    await root.plugin(AgentRegistry);
    await root.plugin(AgentLoop, { agents: [] });
    await root.plugin(MockWebServer);
    await root.plugin(MockStrictConnection);

    const swarmPlugin = await import('../lib/index.js');
    await root.plugin(swarmPlugin);

    await new Promise((r) => setTimeout(r, 50));
    assert.ok(registeredPrefixes.includes('/swarm-rpc'), `Expected /swarm-rpc in ${JSON.stringify(registeredPrefixes)}`);
    assert.ok(registeredPrefixes.includes('/swarm-ui'), `Expected /swarm-ui in ${JSON.stringify(registeredPrefixes)}`);
  } finally {
    await root.fiber.dispose();
  }
});
