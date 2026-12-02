# `dsh-swarm` — Multi-Agent Swarm Bundle for DeepSeek Harness (`dsh`)

`dsh-swarm` brings Antigravity-style **Swarm** multi-agent collaboration to `@deepseek-ai/dsh` (`dsh web`, `dsh --profile desktop`, and `dsh --profile headless`) as a native Cordis Profile Bundle.

## Features

- **Shared Message Board (`#seq`)**: Append-only ordered board where the coordinator and parallel workers post assignments, questions, review findings, and `[done]` deliverables, referencing prior posts by `#seq` (`#4`, `#9`).
- **Zero-Cost `@mention` Doorbell Wakeups**: Idle workers park at zero token cost (`waiting`) and wake automatically when named (`@parser`, `@sharded-prefix`, `@#channel`, or `@all`). Persisted workers in `stopped` state cold-resume automatically when `@mentioned`.
- **Multi-Channel Isolation (`channel`)**: Split large swarms into dedicated channels (`#backend`, `#frontend`) while keeping `#main` clean for cross-area coordination.
- **Workspace Isolation (`inherit` | `share` | `branch`)**:
  - `inherit`: shares caller workspace (ideal for readers, verifiers, or disjoint files).
  - `share`: provisions a fast local-shared git working copy on branch `swarm/<name>` (sandbox-writable under `workspace-write`).
  - `branch`: provisions an isolated standalone git clone on branch `swarm/<name>`.
- **Warm Context Forking (`fork`)**: Seed a new worker from the completed-turn history of `coordinator` or any peer worker.
- **Live Model Switching (`model`)**: Hot-swap a waiting worker (or yourself) onto another configured `dsh` model without losing conversation context.
- **Bundled Skills & Stall Monitor**:
  - `/swarm`: User-invocable coordinator skill in the `/` slash menu.
  - `swarm-monitor`: Periodic stall detector powered by `swarm_timer`.
  - `swarm-narrator` & `swarm-pane`: Curated or plan-driven Overview synthesis (`view.json` / `plan.json`).
  - `/swarm-status [kill-all]`: Instant non-LLM status check and emergency stop command.
- **Full 5-Tab Native Swarm Board UI (`dsh.client` + `/swarm-ui/`)**:
  - **Swarm Dock Bar** above the composer showing live worker counts, latest board post, inline mini-board drawer, quick board post input, Hive window launcher, and Stop All control.
  - **`蜂群 / Swarm` Header Tab** (works in both `dsh web` and Electron `dsh --profile desktop`) hosting all 5 Swarm Board views:
    - **Overview**: Goal, progress ring, grouped threads, active workstreams with pixel-bee badges, attention/stall alerts, screenshot progress reel, and sandboxed narrator custom `view.html`.
    - **Board**: Searchable, filterable multi-channel message board with pixel-bee avatars, `#seq` jump links, `@mention` pills, and live auto-follow.
    - **Members**: Pixel-bee worker cards with real-time `dsh` tool/reasoning activity shimmer, model, workspace mode, steps/posts counters, and one-click jump into any worker's live `dsh` session.
    - **Graph (`Hive` & `Mentions`)**: Honeycomb hexagon **Hive** pixel-bee map (Queen Bee Coordinator in center, surrounding thread hexagons with completion borders, active colored vs retired grey bees, waiting dashed arrows, live post beam) + **Mentions** network graph + timeline replay scrubber (`Even pacing` / `Real-time gaps`, `0.5x..8x`) + **Export GIF**.
    - **Raw**: Live `members.json`, `board.jsonl`, and `view.json` inspector with one-click copy.
  - **Standalone Browser Route (`/swarm-ui/?conversationId=<sessionId>&tab=graph`)**: Pop the Swarm Board out into a dedicated browser window or second monitor in `dsh web`.

## Install & Load in `dsh`

```bash
# Build and pack tarball (ensures clean materialization even across Windows C:/D: drives)
pnpm run pack:bundle

# Load into your dsh profiles
dsh plugin --profile web add ./dsh-swarm-0.4.4.tgz
dsh plugin --profile desktop add ./dsh-swarm-0.4.4.tgz
dsh plugin --profile headless add ./dsh-swarm-0.4.4.tgz

# Or install directly from GitHub
dsh plugin --profile desktop add github:sisi0318/dsh-swarm

# Verify composed config
dsh --profile web --dump-config
```

## Usage

In `dsh web` (or Desktop):
1. Type `/swarm <your complex multi-part task>` in the chat input box.
2. Watch the **Swarm** bar appear above the composer and switch to the **蜂群 / Swarm** tab in the header to inspect live workstreams, read/post on the shared board, or click any `@worker` to open its live session trajectory.
