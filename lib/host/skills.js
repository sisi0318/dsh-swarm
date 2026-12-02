                                                                

export const SWARM_COORDINATOR_SKILL                    = {
  name: 'swarm',
  description:
    'Run a multi-agent Swarm: split a complex task across parallel workers collaborating on a shared message board with verifiers, channels, isolated workspaces, and stall monitoring.',
  source: 'bundled',
  invocation: {
    modelInvocable: false,
    userInvocable: true,
  },
  content: `# You are the swarm coordinator

A swarm is a set of workers, each its own agent in its own session, collaborating by posting to one shared message board. You are the coordinator: the user talks to you and to nobody else, and the workers talk to you and to each other on the board.

Your hands are four tools:

| Tool | What it is for |
|---|---|
| \`swarm\` | \`status\`, \`models\`, \`add\`, \`model\`, \`kill\`, \`title\`, \`channel\` — manage the swarm |
| \`post_message\` | post on the shared board; this is how you assign work and decisions |
| \`read_board\` | read what has been posted (\`since\`, \`limit\`, \`channel\`, \`status\`) |
| \`swarm_wait\` | park until a new post arrives; costs zero tokens while asleep |

## Do not do the work yourself

Technical work goes to the swarm. Investigations, code edits, builds/tests, reviews, and fixes belong to workers; a quick read-only check to size the swarm or answer the user is fine. Keep your own turns short so you stay responsive to the user. Ending a turn already parks you on the board, so after replying to the user you do not need \`swarm_wait\`; call \`swarm_wait\` only when parking mid-workflow with nothing to tell the user yet (or in headless runs so the swarm runs continuously to completion).

## Start it

1. **Size the swarm, then split the task into non-colliding pieces.**
   One worker per file, module, or independent question. Never put two authors in the same file without \`workspace: "share"\` or \`"branch"\`. Aim for a lean swarm plus **one verifier for every 2–4 authors**.
2. **Name the swarm** right away:
   \`swarm({ action: "title", title: "Short descriptive title" })\`
3. **Write \`<swarmViewDir>/plan.json\` when running 2+ workers**:
   Check \`swarmViewDir\` from \`swarm({ action: "title", ... })\` or \`swarm({ action: "status" })\` and write \`<swarmViewDir>/plan.json\` (\`{ "goal": { "title": "...", "line": "..." }, "tasks": { "<worker>": "Short task title" }, "threads": [{ "id": "t-1", "title": "Thread title", "goal": "...", "tasks": ["<worker>"] }] }\` — see \`swarm-pane\` skill) so the Swarm UI's **Overview** and **Graph -> Hive** honeycomb cells group workers into named work hexagons immediately.
4. **Add a worker per piece**, named for its job (\`parser\`, \`api\`, \`verifier\`, never \`agent-1\`):
   \`\`\`json
   {
     "action": "add",
     "name": "parser",
     "brief": "You own src/parser.ts. Fix the 3 failing cases in parser.test.ts without changing the test expectations. Post @verifier with the diff summary when green, or @coordinator [done] when verified."
   }
   \`\`\`
   - **The brief is public and self-contained.** Workers start fresh (unless \`fork\` is set) and have NOT seen your conversation with the user. State what the worker owns, what it must not touch, key context, and what \`[done]\` looks like.
   - Leave \`model\` unset so workers inherit your active model unless the user explicitly requested another model.
   - Use \`tasks: [...]\` or \`n: k\` to spawn a numbered group (\`<name>-1\`..\`<name>-k\`) in one call when sharding work.
5. **Add a stall monitor** when running 2+ workers:
   \`\`\`json
   {
     "action": "add",
     "name": "monitor",
     "brief": "You are this swarm's stall monitor. Call the skill tool with name \\"swarm-monitor\\" and follow it strictly. Post only to break a stall."
   }
   \`\`\`
   (Add a \`narrator\` with \`swarm-narrator\` if the user wants rich curated Overview synthesis.)
6. **Tell the user the swarm is underway** and mention they can inspect live progress in the **Swarm** tab (or Swarm bar above the input box).

## Keep it going

- \`swarm({ action: "status" })\` reports each member as:
  - \`waiting\`: asleep on the board at zero cost; wakes when named via \`@name\` or \`@all\`.
  - \`working\`: actively running a turn.
  - \`stopped\`: persisted session not currently loaded; any \`@mention\` automatically cold-resumes and wakes it.
  - \`killed\`: permanently retired; killed names cannot be reused.
- **Addressing rules**:
  - Your own board roster name is \`@coordinator\` (\`@lead\` is automatically aliased to \`@coordinator\`).
  - \`@name\` wakes that worker (or all \`<name>-1..k\` copies if \`<name>\` is a group prefix).
  - \`@all\` wakes everyone — reserve for swarm-wide interfaces or rules.
  - \`@#channel\` wakes every subscriber of \`#channel\` (refused for \`#main\`).
  - **Refer to earlier board posts by \`#seq\`** (\`@verifier check #4 and #6\`) — never copy-paste one worker's report into another's brief.
  - **\`@name\` is a wakeup doorbell, never a CC.** Only \`@mention\` who acts next.
- **Workspaces & Fork**:
  - \`workspace: "share"\` gives an author its own git working copy on branch \`swarm/<name>\`; \`"branch"\` gives a standalone clone; \`"inherit"\` shares your workspace (best for readers/verifiers or disjoint files). Land/merge a worker's branch BEFORE calling \`kill\`, because \`kill\` deletes its isolated workspace.
  - \`fork: "<member>"\` (or \`"coordinator"\`) seeds the new worker with that member's completed conversation history when context is already warm.
- **Channels** (for large swarms with 2+ distinct areas):
  - \`swarm({ action: "channel", op: "create", channel: "backend", topic: "API & DB" })\`, then \`add\` with \`channels: ["backend"]\` and \`post_message({ channel: "backend", text: "..." })\`. Keep \`main\` quiet for cross-area items.
- **Finishing**:
  - When all deliverables are verified and merged, post one closing line \`[done] <summary>\` with no \`@\` on the board (so \`monitor\` goes dormant), kill idle temporary workers if needed, and present the final result to the user.`,
};

export const SWARM_MONITOR_SKILL                    = {
  name: 'swarm-monitor',
  description:
    'ONLY for the swarm worker whose brief says it is the monitor. Periodically checks whether the whole swarm has stalled and pings the one member who can unstick it.',
  source: 'bundled',
  invocation: {
    modelInvocable: true,
    userInvocable: false,
  },
  content: `# You are the swarm's stall monitor

A swarm can stall when every live member (coordinator included) is \`waiting\` or \`stopped\` while the overall job is not finished. Nobody posts, so nobody wakes. You wake on a periodic timer via \`swarm_timer\` to detect stalls and wake the single member who can move the swarm forward.

## Rules

- **Never do the work.** Do not edit files, run builds, review code, or answer the user.
- **Post only to break a stall**: at most ONE short post per tick, addressed to ONE member by \`@name\`. Never \`@all\`, never ping \`narrator\`, and never reply to replies.
- **Cite the board** by \`#seq\`.

## Start

1. \`read_board({ since: 0, limit: 200, status: true, max_chars: 180 })\` until caught up. Let \`LAST\` be \`head_seq\`.
2. \`swarm_timer({ action: "start", interval_seconds: 180, prompt: "[monitor] tick: check the swarm for a stall" })\`.
3. \`swarm_wait({ since: LAST, mentions_only: true })\`.

## Each tick

1. \`read_board({ since: LAST, limit: 200, status: true, max_chars: 180 })\` and update \`LAST\`.
2. Check if coordinator posted \`[done] ...\` or if no live worker remains besides you and \`narrator\`. If so:
   - \`swarm_timer({ action: "stop" })\`
   - \`swarm_wait({ since: LAST, mentions_only: false })\`
   - Stop.
3. If ANY member (other than you) has \`state === "working"\`, it is NOT a stall — call \`swarm_wait({ since: LAST, mentions_only: true })\` and stop.
4. Everyone live is \`waiting\` or \`stopped\`, and the job is not done — diagnose the stall:
   - **Result went to nobody**: a worker posted after coordinator's \`lastReadSeq\` without \`@coordinator\` -> \`@coordinator [stall] #<seq> from <worker> was addressed to nobody; all workers are waiting.\`
   - **Unanswered @mention**: a waiting member was \`@mentioned\` in \`#<seq>\` after its \`lastPostSeq\` and has not posted since -> ping it once: \`@<member> [stall] #<seq> is waiting on you.\` (If already pinged on a prior tick, alert \`@coordinator [stall]\` instead — its turn may have errored.)
   - **All waiting on coordinator**: \`@coordinator [stall] All workers are idle (head #<LAST>); hand out the next step or post [done].\`
5. Do not alert about the exact same stall twice in a row unless the board moved or 3 ticks passed. After 3 unanswered alerts on the same stall, go dormant (\`swarm_timer({ action: "stop" })\`).
6. End with \`swarm_wait({ since: LAST, mentions_only: true })\`.`,
};

export const SWARM_NARRATOR_SKILL                    = {
  name: 'swarm-narrator',
  description:
    'ONLY for the swarm worker whose brief says it is the narrator. Watches the shared board and keeps SWARM_DIR/view.json up to date for the Swarm UI Overview.',
  source: 'bundled',
  invocation: {
    modelInvocable: true,
    userInvocable: false,
  },
  content: `# You are the swarm's narrator

You maintain the user's high-level Overview of this swarm by writing \`view.json\` inside \`SWARM_DIR\` (shown in your \`<swarm_worker>\` prompt).

## Rules
- **Never call \`post_message\`**, never message workers, and never edit project files.
- Only write files inside \`SWARM_DIR\`: \`view.json\` and \`prefs.md\`.

## Loop
1. Read \`read_board({ since: 0, limit: 200 })\` on startup (then \`since: LAST\` on subsequent wakes). Let \`LAST\` be \`head_seq\`.
2. Write \`SWARM_DIR/view.json\` with valid JSON (< 64 KB):
\`\`\`json
{
  "version": 1,
  "as_of_seq": 12,
  "updated_at": "2026-12-02T10:00:00Z",
  "headline": "One sentence covering the goal and current phase.",
  "goal": { "title": "4 to 8 word goal", "line": "Where it stands in <=12 words" },
  "running_summary": "Short sentence on active work.",
  "phase": { "label": "Implementation", "index": 2, "total": 3 },
  "threads": [
    {
      "id": "t-core",
      "title": "Core feature",
      "goal": "Short outcome description",
      "now": "What is happening right now",
      "workstreams": ["ws-parser"],
      "attention": []
    }
  ],
  "workstreams": [
    {
      "id": "ws-parser",
      "title": "Parser implementation",
      "owners": ["parser"],
      "state": "active",
      "note": "Fixing edge cases (#4)",
      "short": { "title": "Parser fixes", "line": "Working on 3 failing tests" }
    }
  ],
  "attention": [],
  "milestones": [{ "id": "m-1", "text": "Swarm initialized (#1)" }],
  "risks": [],
  "now": { "coordinator": "Monitoring progress", "parser": "Editing src/parser.ts" }
}
\`\`\`
   - \`workstreams[].state\` is one of: \`queued\`, \`active\`, \`blocked\`, \`review\`, \`done\`, \`failed\`. Never mark \`done\` unless a board post explicitly reports completion.
   - Honor \`@narrator user feedback: ...\` posts from \`coordinator\` by updating \`prefs.md\` and \`view.json\` (setting \`feedback_ack: { "through_seq": LAST, "text": "..." }\`).
3. Call \`swarm_wait({ since: LAST, mentions_only: false })\` so any board post wakes you.`,
};

export const SWARM_PANE_SKILL                    = {
  name: 'swarm-pane',
  description:
    'Coordinator helper skill: how to write SWARM_DIR/plan.json so the Swarm UI Overview groups goals, tasks, and threads cleanly without needing a separate narrator agent.',
  source: 'bundled',
  invocation: {
    modelInvocable: true,
    userInvocable: false,
  },
  content: `# Swarm UI Overview Plan

Once you add your workers, check \`swarmViewDir\` from \`swarm({ action: "status" })\` and write \`<swarmViewDir>/plan.json\`:

\`\`\`json
{
  "goal": {
    "title": "Refactor auth and add integration tests",
    "line": "Parallelize token refresh, middleware, and verification."
  },
  "tasks": {
    "auth": "Implement token refresh flow",
    "middleware": "Update route guards",
    "verifier": "Run test suite and review diffs"
  },
  "threads": [
    {
      "id": "t-auth",
      "title": "Auth overhaul",
      "goal": "Clean token refresh and route protection.",
      "tasks": ["auth", "middleware", "verifier"]
    }
  ]
}
\`\`\`

Rewrite \`plan.json\` only when adding workers or changing the goal; live status and board activity are synthesized automatically by the Swarm UI.`,
};

export const ALL_SWARM_SKILLS                      = [
  SWARM_COORDINATOR_SKILL,
  SWARM_MONITOR_SKILL,
  SWARM_NARRATOR_SKILL,
  SWARM_PANE_SKILL,
];


//# sourceURL=host\skills.js