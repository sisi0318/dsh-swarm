                                                   
                                                          
import { defineTool } from '@deepseek-ai/dsh-tools';
                                                              
                                                     

function asJson(value         )            {
  return value             ;
}

export function buildSwarmTool(swarms                     ) {
  return defineTool({
    name: 'swarm',
    description:
      'Manage the multi-agent Swarm working on the shared message board. ONLY call this tool when the user explicitly invoked `/swarm`, a loaded skill explicitly instructs you to call it, or this session already has an active swarm. Actions: `status` (list members, models, states: waiting/working/stopped/killed), `models` (list available models), `add` (spawn worker(s) under `name` or `<name>-1..k` with `n` or `tasks`, post `brief` on the board, optional `fork` and `workspace`: inherit/share/branch), `model` (switch a waiting worker or yourself to another model), `kill` (permanently terminate a worker or group and delete its isolated workspace), `title` (name the swarm, coordinator only), `channel` (create/list/subscribe/unsubscribe/archive channels).',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: ['status', 'models', 'add', 'model', 'kill', 'title', 'channel'],
        description: 'Swarm action: status, models, add, model, kill, title, or channel.',
      },
      name: {
        type: 'string',
        description:
          'Roster name of the worker for add, model, kill, or channel subscribe/unsubscribe (lowercase [a-z0-9_-], up to 24 chars; not "all" or "coordinator").',
      },
      brief: {
        type: 'string',
        description:
          'Assignment for add: what the worker owns, what it must not touch, and what [done] looks like. Posted publicly on the shared board.',
      },
      model: {
        type: 'string',
        description:
          'Model id ("<provider>/<model>" or "<model>") for add or model switch. Omit to inherit your own active model.',
      },
      fork: {
        type: 'string',
        description:
          'Optional roster name of an existing member (or "coordinator") whose completed conversation history the new worker forks from.',
      },
      workspace: {
        type: 'string',
        enum: ['inherit', 'share', 'branch'],
        description:
          'Workspace mode for add: inherit (default, shares caller cwd), share (dedicated local git working copy on branch swarm/<name>), or branch (standalone git clone).',
      },
      n: {
        type: 'integer',
        description:
          'Optional number of homogeneous copies (<name>-1..<name>-n) to spawn on add.',
      },
      tasks: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Optional per-worker task slices (<name>-1..<name>-k) combined with the shared brief on add.',
      },
      channels: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional channel names to subscribe the added worker(s) to.',
      },
      title: {
        type: 'string',
        description: 'Short title for the swarm (for action: "title").',
      },
      all: {
        type: 'boolean',
        description: 'For action: "models", list all discoverable models.',
      },
      op: {
        type: 'string',
        enum: ['create', 'subscribe', 'unsubscribe', 'list', 'archive'],
        description: 'Channel operation when action is "channel".',
      },
      channel: {
        type: 'string',
        description: 'Target channel name when action is "channel".',
      },
      topic: {
        type: 'string',
        description: 'Channel topic description when creating a channel.',
      },
    },
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    presentCall(args) {
      const action = typeof args.action === 'string' ? args.action : 'swarm';
      const detail =
        action === 'add' && typeof args.name === 'string'
          ? `swarm add @${args.name}`
          : action === 'kill' && typeof args.name === 'string'
            ? `swarm kill @${args.name}`
            : action === 'title' && typeof args.title === 'string'
              ? `swarm title "${args.title}"`
              : `swarm ${action}`;
      return {
        card: 'generic',
        title: detail,
        kind: action === 'status' || action === 'models' ? 'read' : action === 'kill' ? 'delete' : 'execute',
      };
    },
    async execute(args, exec)                     {
      const caller = exec.agent;
      if (!caller) {
        throw new Error('swarm tool requires an active calling agent.');
      }

      switch (args.action) {
        case 'status':
          return asJson(swarms.getStatusResult(caller));

        case 'models':
          return asJson(await swarms.listModelsCatalog(args.all === true));

        case 'title':
          if (!args.title) throw new Error('swarm action "title" requires "title".');
          return asJson(swarms.setTitle(caller, args.title));

        case 'add':
          if (!args.name) throw new Error('swarm action "add" requires "name".');
          if (!args.brief) throw new Error('swarm action "add" requires "brief".');
          return asJson(
            await swarms.addWorkers(
              caller,
              {
                name: args.name,
                brief: args.brief,
                ...(args.model !== undefined ? { model: args.model } : {}),
                ...(args.fork !== undefined ? { fork: args.fork } : {}),
                ...(args.workspace !== undefined
                  ? { workspace: args.workspace                       }
                  : {}),
                ...(args.n !== undefined ? { n: args.n } : {}),
                ...(args.tasks !== undefined ? { tasks: args.tasks } : {}),
                ...(args.channels !== undefined ? { channels: args.channels } : {}),
              },
              exec.signal,
            ),
          );

        case 'model':
          return asJson(await swarms.switchMemberModel(caller, args.name, args.model));

        case 'kill':
          if (!args.name) throw new Error('swarm action "kill" requires "name".');
          return asJson(await swarms.killMember(caller, args.name));

        case 'channel':
          if (!args.op) throw new Error('swarm action "channel" requires "op".');
          return asJson(
            swarms.manageChannel(caller, {
              op: args.op,
              ...(args.channel !== undefined ? { channel: args.channel } : {}),
              ...(args.topic !== undefined ? { topic: args.topic } : {}),
              ...(args.name !== undefined ? { name: args.name } : {}),
            }),
          );

        default:
          throw new Error(`Unknown swarm action "${String(args.action)}".`);
      }
    },
  });
}

export function installScopedBoardTools(
  agentCtx         ,
  swarms                     ,
  _isWorker = true,
)       {
  registerBoardTools(agentCtx, swarms);
}

export function registerBoardTools(
  targetCtx         ,
  swarms                     ,
)       {
  targetCtx.tools.register(
    defineTool({
      name: 'post_message',
      description:
        'Post a message to the shared swarm board (only when in an active swarm). Use `@name` (or `@prefix` for a numbered group) to wake and address specific member(s), `@#channel` to wake a channel, or `@all` for swarm-wide announcements. Prefix final deliverables after the `@mention` with `[done]`. Cite earlier board posts by `#seq`.',
      parameters: {
        text: {
          type: 'string',
          required: true,
          description: 'Message text to post on the board (include @name to wake the recipient).',
        },
        channel: {
          type: 'string',
          description:
            'Optional channel name (e.g. "main" or a created work-area channel). Defaults to your primary channel.',
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            seq: { type: 'integer', required: true },
            channel: { type: 'string', required: true },
            author: { type: 'string', required: true },
            mentions: { type: 'array', items: { type: 'string' }, required: true },
            timestamp: { type: 'string', required: true },
          },
        },
        render: (_args, val) => [
          {
            type: 'text',
            text: `Posted #${val.seq} in #${val.channel} (mentions: ${val.mentions.length > 0 ? val.mentions.map((m) => `@${m}`).join(', ') : 'none'}).`,
          },
        ],
      },
      presentCall(args) {
        const preview =
          typeof args.text === 'string'
            ? args.text.replace(/\s+/g, ' ').slice(0, 72)
            : '';
        const ch = typeof args.channel === 'string' && args.channel ? ` [#${args.channel}]` : '';
        return {
          card: 'generic',
          title: `post_message${ch}: ${preview}`,
          kind: 'execute',
        };
      },
      execute(args, exec) {
        if (!exec.agent) throw new Error('post_message requires a calling agent.');
        const msg = swarms.postMessage(exec.agent, args.text, args.channel);
        return Promise.resolve({
          seq: msg.seq,
          channel: msg.channel,
          author: msg.author,
          mentions: msg.mentions,
          timestamp: msg.timestamp,
        });
      },
    }),
  );

  targetCtx.tools.register(
    defineTool({
      name: 'read_board',
      description:
        'Read messages posted to the shared swarm board after sequence number `since` (pass `0` to read from the beginning; only when in an active swarm). Set `channel: "*"` to read across all channels or `status: true` to include member status.',
      parameters: {
        since: {
          type: 'integer',
          description: 'Read messages strictly after this sequence number (default 0).',
        },
        limit: {
          type: 'integer',
          description: 'Maximum messages to return (default 100, max 500).',
        },
        channel: {
          type: 'string',
          description:
            'Optional channel filter: exact channel name, "*" for all channels, or omit for your subscribed view.',
        },
        status: {
          type: 'boolean',
          description: 'Include full member wait/read/post status diagnostics.',
        },
        max_chars: {
          type: 'integer',
          description:
            'Optional max characters per message body (e.g. 180 for lightweight stall-monitor polling without loading full reports).',
        },
      },
      isConcurrencySafe: () => true,
      output: {
        schema: { type: 'json' },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
      },
      presentCall(args) {
        const since = typeof args.since === 'number' ? `since #${args.since}` : 'from #0';
        return {
          card: 'generic',
          title: `read_board (${since})`,
          kind: 'read',
        };
      },
      execute(args, exec)                     {
        if (!exec.agent) throw new Error('read_board requires a calling agent.');
        return Promise.resolve(
          asJson(
            swarms.readBoard(exec.agent, {
              since: args.since,
              limit: args.limit,
              channel: args.channel,
              status: args.status,
              maxChars: args.max_chars,
            }),
          ),
        );
      },
    }),
  );

  targetCtx.tools.register(
    defineTool({
      name: 'swarm_wait',
      description:
        'Sleep at zero token cost until a new board message after `since` arrives (only when in an active swarm). If matching unread messages (`seq > since`) are already on the board, returns them immediately; otherwise parks your current turn until woken.',
      parameters: {
        since: {
          type: 'integer',
          description:
            'Highest sequence number you have already processed (pass your last seen seq, never guess the board head).',
        },
        mentions_only: {
          type: 'boolean',
          description:
            'When true (default), wake only for @your-name, @your-group, @#your-channel, or @all. Set false to wake for any post in your channels.',
        },
      },
      output: {
        schema: { type: 'json' },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
      },
      presentCall(args) {
        const since = typeof args.since === 'number' ? `since #${args.since}` : '';
        return {
          card: 'generic',
          title: `swarm_wait ${since}`.trim(),
          kind: 'read',
        };
      },
      execute(args, exec)                     {
        if (!exec.agent) throw new Error('swarm_wait requires a calling agent.');
        return Promise.resolve(
          asJson(
            swarms.waitOnBoard(
              exec.agent,
              {
                since: args.since,
                mentionsOnly: args.mentions_only,
              },
              () => exec.concludeTurn(),
            ),
          ),
        );
      },
    }),
  );

  targetCtx.tools.register(
    defineTool({
      name: 'swarm_timer',
      description:
        'Manage a periodic background wake timer for daemon swarm workers (such as `monitor`; only for swarm workers). Does not keep the user conversation busy while parked.',
      parameters: {
        action: {
          type: 'string',
          required: true,
          enum: ['start', 'stop', 'list'],
          description: 'Timer operation: start, stop, or list.',
        },
        interval_seconds: {
          type: 'integer',
          description: 'Tick interval in seconds for start (default 180, min 15).',
        },
        prompt: {
          type: 'string',
          description: 'Wake prompt delivered on each tick when idle.',
        },
        timer_id: {
          type: 'string',
          description: 'Optional specific timer id to stop.',
        },
      },
      output: {
        schema: { type: 'json' },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
      },
      presentCall(args) {
        return {
          card: 'generic',
          title: `swarm_timer ${String(args.action ?? '')}`.trim(),
          kind: 'execute',
        };
      },
      execute(args, exec)                     {
        if (!exec.agent) throw new Error('swarm_timer requires a calling agent.');
        return Promise.resolve(
          asJson(
            swarms.manageWorkerTimer(exec.agent, {
              action: args.action,
              intervalSeconds: args.interval_seconds,
              prompt: args.prompt,
              timerId: args.timer_id,
            }),
          ),
        );
      },
    }),
  );
}


//# sourceURL=host\tools.js