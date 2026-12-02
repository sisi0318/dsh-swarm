                                                                 
                                                   
                                                                   
                                                             
                                                          
import { z } from 'zod';
import { BoardUiService } from './host/board-ui-server.js';
import { ALL_SWARM_SKILLS } from './host/skills.js';
import { SwarmRuntimeService } from './host/swarm-manager.js';
import { buildSwarmTool, registerBoardTools } from './host/tools.js';
                                                                         

                                      
                     
                         
   
 

                                                      
                                       
                                      
   
                                  
                                      
   
 

                                     

export const name = 'dsh-swarm';
export const inject = ['agents', 'tools', 'systemPrompt'];

const SWARM_TOOL_PROMPT_GUIDANCE = `Use \`swarm\` and the swarm board tools (\`post_message\`, \`read_board\`, \`swarm_wait\`, \`swarm_timer\`) ONLY when the user explicitly invoked \`/swarm\`, a skill you loaded instructs you to call them, or this conversation already has an active swarm. Do not start or inspect a swarm unprompted; use ordinary subagent tools for single-task delegation.`;

const swarmProjectionSchema = z.custom                            (
  (val) => val === null || (typeof val === 'object' && val !== null && 'swarmId' in val),
);

export function apply(ctx         )       {
  ctx.provide('swarms');
  const swarms = new SwarmRuntimeService(ctx);
  ctx.swarms = swarms;
  const boardUi = new BoardUiService(ctx, swarms);
  (swarms                ).getBoardSnapshot = (sessionId        , query                         ) =>
    boardUi.handleApiSwarm({ conversationId: sessionId, ...(query ?? {}) });

  ctx.effect(function* () {
    yield swarms.installLifecycleListeners();
  }, 'dsh-swarm: runtime');

  // 1. Register ALL Swarm tools statically in a fixed global order so:
  //    - Coordinator never mutates its `[tools]` prefix mid-conversation when `/swarm` starts
  //    - Coordinator and every Worker (including `fork: "coordinator"`) share a 100% identical
  //      `[tools] + [systemPrompt]` KV-cache prefix from turn 1.
  ctx.tools.register(buildSwarmTool(swarms));
  registerBoardTools(ctx, swarms);
  ctx.systemPrompt.section({
    name: 'tool:swarm',
    order: 165,
    text: SWARM_TOOL_PROMPT_GUIDANCE,
  });

  // 2. Bundled Swarm skills (`/swarm` user-invocable + `swarm-monitor`, `swarm-narrator`, `swarm-pane`)
  ctx.inject(['skills'], (skillCtx) => {
    for (const skill of ALL_SWARM_SKILLS) {
      skillCtx.skills.register(skill);
    }
  });

  // 3. Human `/swarm-status` utility command for instant non-LLM status & emergency stop
  ctx.inject(['commands'], (cmdCtx) => {
    cmdCtx.commands.register({
      name: 'swarm-status',
      description: 'view active Swarm roster & board summary, or stop all workers (`kill-all`)',
      input: {
        hint: '[kill-all]',
      },
      async handler(invocation                   ) {
        const arg = invocation.rawInput.trim().toLowerCase();
        if (arg === 'kill-all') {
          try {
            const res = await swarms.killMemberRpc({
              sessionId: String(invocation.agent.id),
              name: '*all*',
            });
            return {
              kind: 'success',
              text:
                res.killed.length > 0
                  ? `Stopped ${res.killed.length} worker(s): ${res.killed.map((n) => `@${n}`).join(', ')}`
                  : 'No active workers to stop.',
            };
          } catch (error) {
            return {
              kind: 'error',
              text: error instanceof Error ? error.message : String(error),
            };
          }
        }

        const status = swarms.getStatusResult(invocation.agent);
        if (!status.active) {
          return {
            kind: 'success',
            text: 'No active swarm in this session. Type `/swarm <your task>` to launch a multi-agent swarm.',
          };
        }

        const lines = [
          `Swarm: ${status.title || status.swarmId}`,
          `Board head: #${status.headSeq} | Channels: ${status.channels.map((c) => `#${c.name}`).join(', ')}`,
          '',
          'Members:',
          ...status.members.map(
            (m) =>
              `  - @${m.name} [${m.state}] (${m.provider}/${m.model}, ws:${m.workspaceMode}, read:#${m.lastReadSeq})`,
          ),
          '',
          'Tip: Open the "Swarm" tab in the session header (or use `/swarm-status kill-all` to stop workers).',
        ];
        return {
          kind: 'success',
          text: lines.join('\n'),
        };
      },
    });
  });

  // 4. Live Session Projection (`useProjection("swarm")` in dsh web)
  ctx.inject(['sessionProjections'], (projCtx) => {
    projCtx.sessionProjections.register({
      key: 'swarm',
      stateVersion: 1,
      stateSchema: swarmProjectionSchema,
      init: () => null,
      apply: (state                            , event              ) => {
        if (event.type === 'swarm/snapshot' && typeof event.data === 'object' && event.data !== null) {
          return event.data                                  ;
        }
        return state;
      },
      wire: {
        viewSchema: swarmProjectionSchema,
        view: (state                            ) => state,
      },
    });
  });

  // 5. Dedicated `/swarm-rpc` channel for dsh web/desktop UI controls
  // Inject both `connection` and `webServer`: on dsh >=0.2.2, `connection.rpc.handle()`
  // delegates to `owner.webServer.register(route)`, which can throw under Cordis shadow
  // context if HostConnectionService itself does not inject `webServer`. In that case,
  // mount `/swarm-rpc` directly on `webServer` gated by `connection.requestRejection(req)`.
  ctx.inject(['connection', 'webServer'], (connCtx) => {
    const connection = ((connCtx                                       ).connection ??
      connCtx.get('connection'))   
         
                                                                          
                 
                      
                              
                        
                                 
                                 
                                    
                           
                                              
                                                                                                           
                
                                                                   
                                     
            
         
                 ;
    const webServer = (connCtx                
                   
                           
                                   
                       
                                                                                       
                         
        
     ).webServer;
    if (!connection) return;

    const handleSwarmRpc = async (
      endpoint        ,
      rawPayload         ,
               
                                    
                                                                                                 
    ) => {
      try {
        const payload =
          typeof rawPayload === 'object' && rawPayload !== null
            ? (rawPayload                           )
            : {};
        switch (endpoint) {
          case 'projection': {
            const sessionId = String(payload.sessionId ?? '');
            return { ok: true, value: swarms.getProjection(sessionId) };
          }
          case 'ui-bundle': {
            return { ok: true, value: boardUi.getEmbeddedBundle() };
          }
          case 'ui-fetch': {
            const urlPath = String(payload.path ?? '/api/swarm');
            const sessionId = String(payload.sessionId ?? '');
            return { ok: true, value: boardUi.handleUiFetch(urlPath, sessionId) };
          }
          case 'board': {
            const sessionId = String(payload.sessionId ?? '');
            return {
              ok: true,
              value: swarms.readBoardRpc({
                sessionId,
                ...(typeof payload.since === 'number' ? { since: payload.since } : {}),
                ...(typeof payload.limit === 'number' ? { limit: payload.limit } : {}),
                ...(typeof payload.channel === 'string' ? { channel: payload.channel } : {}),
              }),
            };
          }
          case 'post': {
            const sessionId = String(payload.sessionId ?? '');
            const text = String(payload.text ?? '');
            const channel = typeof payload.channel === 'string' ? payload.channel : undefined;
            return {
              ok: true,
              value: swarms.postHumanMessageRpc({
                sessionId,
                text,
                ...(channel !== undefined ? { channel } : {}),
              }),
            };
          }
          case 'kill': {
            const sessionId = String(payload.sessionId ?? '');
            const targetName = String(payload.name ?? '');
            return {
              ok: true,
              value: await swarms.killMemberRpc({ sessionId, name: targetName }),
            };
          }
          case 'prepare-member': {
            const sessionId = String(payload.sessionId ?? '');
            const targetSessionId = String(payload.targetSessionId ?? '');
            return {
              ok: true,
              value: await swarms.prepareMemberSessionRpc({ sessionId, targetSessionId }),
            };
          }
          default:
            return {
              ok: false,
              error: {
                code: 'not-found',
                message: `Unknown swarm RPC endpoint "${endpoint}"`,
                details: {},
              },
            };
        }
      } catch (error) {
        return {
          ok: false,
          error: {
            code: 'swarm-error',
            message: error instanceof Error ? error.message : String(error),
            details: {},
          },
        };
      }
    };

    let registeredViaConnection = false;
    if (typeof connection.rpc?.handle === 'function') {
      try {
        connection.rpc.handle('/swarm-rpc', handleSwarmRpc, { authority: 'trusted-host' });
        registeredViaConnection = true;
      } catch {
        registeredViaConnection = false;
      }
    }

    if (!registeredViaConnection && webServer) {
      connCtx.effect(
        () =>
          webServer.register({
            kind: 'prefix',
            path: '/swarm-rpc',
            handler: async (req, res) => {
              if (typeof connection.requestRejection === 'function') {
                const rejection = connection.requestRejection(req);
                if (rejection !== undefined) {
                  res.writeHead(rejection, { 'Content-Type': 'text/plain; charset=utf-8' });
                  res.end(rejection === 401 ? 'unauthorized' : 'forbidden');
                  return;
                }
              }
              if (req.method !== 'POST') {
                res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
                res.end('not found');
                return;
              }
              const parsed = new URL(req.url ?? '/swarm-rpc', 'http://dsh.internal');
              const prefix = '/swarm-rpc/';
              const endpoint = parsed.pathname.startsWith(prefix)
                ? parsed.pathname.slice(prefix.length)
                : '';
              if (!endpoint || endpoint.includes('/')) {
                res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
                res.end('not found');
                return;
              }

              const chunks           = [];
              let total = 0;
              for await (const chunk of req) {
                const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                total += buf.length;
                if (total > 8 * 1024 * 1024) {
                  res.writeHead(413, { 'Content-Type': 'text/plain; charset=utf-8' });
                  res.end('payload too large');
                  return;
                }
                chunks.push(buf);
              }

              let body                                                        ;
              try {
                body = JSON.parse(Buffer.concat(chunks).toString('utf8'))     
                                 
                                  
                                    
                 ;
              } catch {
                res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
                res.end('body is not JSON');
                return;
              }

              const rpcId = typeof body?.rpcId === 'string' ? body.rpcId : 'invalid-request';
              const result = await handleSwarmRpc(endpoint, body?.payload);
              res.writeHead(200, {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'no-store',
              });
              res.end(
                JSON.stringify({
                  type: 'server-response',
                  rpcId,
                  result,
                }),
              );
            },
          }),
        'dsh-swarm: /swarm-rpc fallback route',
      );
    }
  });

  // 6. Optional standalone `/swarm-ui` route when `webServer` is present (`dsh web`)
  ctx.inject(['webServer'], (webCtx) => {
    const webServer = (webCtx                
                   
                           
                                   
                       
                                                                                       
                         
        
     ).webServer;
    if (!webServer) return;
    webCtx.effect(() => boardUi.registerWebServerRoutes(webServer), 'dsh-swarm: web-ui');
  });
}


//# sourceURL=index.js