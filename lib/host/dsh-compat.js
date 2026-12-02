import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
                                                   
                                                                       
                                                                      
                                                                                 

export function getSessionEvents(session         )                          {
  const s = session                
                                     
                                                   
                                  
   ;
  if (Array.isArray(s.events)) return s.events;
  if (typeof s.snapshotEvents === 'function') {
    const snap = s.snapshotEvents();
    if (Array.isArray(snap)) return snap;
  }
  if (Array.isArray(s.log)) return s.log;
  return [];
}

export function getSessionSeedLength(session         )         {
  const s = session                
                                 
                                     
   ;
  if (typeof s.header?.seedLength === 'number') return s.header.seedLength;
  if (typeof s.inheritedEventCount === 'number') return s.inheritedEventCount;
  return 0;
}

function deepFreeze   (obj   )    {
  if (obj === null || typeof obj !== 'object' || Object.isFrozen(obj)) return obj;
  Object.freeze(obj);
  for (const val of Object.values(obj                           )) {
    deepFreeze(val);
  }
  return obj;
}

export function makeSessionId(id        )            {
  return id             ;
}

export function resolveDshHomeDir()         {
  const envHome = process.env.DSH_HOME?.trim();
  return envHome ? envHome : join(homedir(), '.dsh');
}

export function swarmNoticeSource(summary        )                        {
  const trimmed = summary.replace(/\s+/g, ' ').trim();
  const bounded = trimmed.length > 116 ? `${trimmed.slice(0, 115)}…` : trimmed;
  // Format V4 (dsh >= 0.2.2) forbids `kind: 'plugin'` and requires a producer-owned kind.
  // `team-message` is accepted by both V3 and V4 and renders as a collapsed team trigger notice in UI.
  return {
    kind: 'team-message',
    form: 'notice',
    summary: bounded || 'Swarm board update',
  }                                    ;
}

export function buildUserMessage(input   
                          
                                
 )              {
  return deepFreeze({
    id: randomUUID()                     ,
    role: 'user'         ,
    content: input.content,
    source: input.source,
  });
}

export function getDelegationDepth(agent       )         {
  const runtime = (agent.options                              ).subagentDepth;
  return Math.max(agent.session.header.delegationDepth ?? 0, runtime ?? 0);
}

export function captureParentPolicies(parent       )   
                        
                           
  {
  const sandboxPolicy = (parent.ctx                                                                                           ).get('sandboxPolicy');
  const approval = (parent.ctx                                              ).get('approval');
  return {
    sandboxMode: sandboxPolicy?.overrideOf?.(parent.session),
    approvalPolicy: approval === undefined ? undefined : 'never',
  };
}

export function applyDelegatedPolicies(
  childSession         ,
  overrides                                                     ,
)       {
  const rawSession = childSession                
                                                                  
   ;
  if (overrides.sandboxMode !== undefined) {
    rawSession.append('sandbox/mode', {
      mode: overrides.sandboxMode,
      source: 'delegation',
    });
  }
  if (overrides.approvalPolicy !== undefined) {
    rawSession.append('approval/policy', {
      policy: overrides.approvalPolicy,
      source: 'delegation',
    });
  }
}

export function composeWorkerFromParent(childCtx         , parent       )       {
  const presets = (childCtx                
                                                                                       
   ).get('agentPresets');
  presets?.composeFrom?.(childCtx, parent.ctx);

  const sysPrompt = (childCtx                
                                                                                                               
   ).get('systemPrompt') ?? childCtx.systemPrompt;

  sysPrompt?.context({
    name: 'subagent:delegation',
    order: 120,
    text: 'You are a delegated swarm worker agent. Focus strictly on your assigned scope and coordinate via the shared board.',
  });
}

export function attachWorkerModelSelection(
  agentCtx         ,
  selection                   ,
)             {
  const disposeAssembly = agentCtx.on(
    'system-prompt/assemble',
    async (_assembly, _context, next) => {
      const selected = selection.current;
      const assembled = await next();
      selection.assembled = selected;
      if (selected === undefined) return assembled;
      return {
        ...assembled,
        variables: {
          ...assembled.variables,
          provider: selected.provider,
          model: selected.model,
        },
      };
    },
  );
  const disposeRequest = agentCtx.on('agent/request', async (_payload, next) => {
    const resolved = await next();
    const selected = selection.assembled;
    if (selected === undefined) return resolved;
    const { reasoningEffort: _inheritedEffort, ...withoutInheritedEffort } = resolved;
    return {
      ...withoutInheritedEffort,
      provider: selected.provider,
      model: selected.model,
      ...(selected.reasoningEffort === undefined
        ? {}
        : { reasoningEffort: selected.reasoningEffort }),
    };
  });
  return () => {
    disposeAssembly();
    disposeRequest();
  };
}

export function buildSubagentDescriptor(input   
                
                        
                     
                          
 )                          {
  // dsh-session format v4 (dsh >= 0.2.2 Desktop) requires subagent/descriptor version 3;
  // older CLI releases (< 0.2.2, format v3) use version 2.
  const version = (input.sessionVersion ?? 4) >= 4 ? 3 : 2;
  return deepFreeze({
    version,
    mode: 'continuable',
    provider: 'swarm',
    label: input.label,
    agentProvider: input.agentProvider,
    agentModel: input.agentModel,
  });
}

const VALID_CATALOG_AGENT_NAME_RE = /^[a-z][a-z0-9-]{0,31}$/u;

export function buildSubagentCatalogEntry(input   
                  
                         
                
                     
 )                          {
  const validName =
    VALID_CATALOG_AGENT_NAME_RE.test(input.memberName) && input.memberName !== 'lead';
  if (validName) {
    return deepFreeze({
      version: 3,
      childId: input.childId,
      childCreatedAt: Math.max(0, Math.floor(input.childCreatedAt)),
      mode: 'continuable',
      label: input.label,
      name: input.memberName,
    });
  }
  return deepFreeze({
    version: 1,
    childId: input.childId,
    childCreatedAt: Math.max(0, Math.floor(input.childCreatedAt)),
    mode: 'continuable',
    label: input.label,
  });
}


//# sourceURL=host\dsh-compat.js