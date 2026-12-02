const React = require("react");
const h = React.createElement;

const NS = "swarm";

const CSS = `
/* ── Full-bleed viewport adaptation when the "蜂群 / Swarm" tab is active ── */
[class*="_scrollBody"]:has([data-dsh-swarm-view="active"]) {
  overflow: hidden !important;
}
[class*="_scrollBody"]:has([data-dsh-swarm-view="active"]) > [data-slot="conversation.session"],
[class*="_scrollBody"]:has([data-dsh-swarm-view="active"]) [class*="_viewArea"],
[class*="_scrollBody"]:has([data-dsh-swarm-view="active"]) [data-slot="conversation.view"] {
  flex: 1 1 0 !important;
  min-height: 0 !important;
  height: 100% !important;
  display: flex !important;
  flex-direction: column !important;
  overflow: hidden !important;
}
[class*="_scrollBody"]:has([data-dsh-swarm-view="active"]) > [class*="_composerSeat"] {
  display: none !important;
}

/* ── Side-by-side Split Swarm Pane (Antigravity Aux-Pane posture) ── */
html[data-dsh-swarm-split="open"] [class*="_centerCol"] {
  margin-right: var(--dsh-swarm-pane-w, 580px) !important;
  transition: none !important;
}
.dshSwarm_splitPane {
  pointer-events: auto;
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  width: var(--dsh-swarm-pane-w, 580px);
  z-index: 18;
  display: flex;
  flex-direction: column;
  background: var(--dsw-alias-bg-base, #f8f7f3);
  border-left: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.10));
  box-shadow: -4px 0 20px rgba(0, 0, 0, 0.04);
}
.dshSwarm_splitResize {
  position: absolute;
  top: 0;
  bottom: 0;
  left: -4px;
  width: 8px;
  cursor: col-resize;
  z-index: 5;
  touch-action: none;
}
.dshSwarm_splitResize::after {
  content: "";
  position: absolute;
  top: 50%;
  left: 50%;
  width: 4px;
  height: 32px;
  border-radius: 4px;
  transform: translate(-50%, -50%);
  background: rgba(128, 128, 128, 0.35);
  opacity: 0;
  transition: opacity 0.15s ease;
}
.dshSwarm_splitResize:hover::after,
.dshSwarm_splitResize[data-dragging="true"]::after {
  opacity: 1;
}
.dshSwarm_splitTitlebarDrag {
  flex: none;
  height: 38px;
  width: 100%;
  -webkit-app-region: drag;
  background: var(--dsh-swarm-surface, #f8f7f3);
  border-bottom: 1px solid rgba(128, 128, 128, 0.06);
}
.dshSwarm_splitBody {
  flex: 1 1 0;
  min-height: 0;
  position: relative;
  display: flex;
  flex-direction: column;
}
.dshSwarm_splitFloatBtns {
  position: absolute;
  top: 11px;
  right: 12px;
  z-index: 6;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  -webkit-app-region: no-drag;
}
.dshSwarm_iconBtn {
  cursor: pointer;
  width: 26px;
  height: 26px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #5d676f);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
}
.dshSwarm_iconBtn:hover {
  background: rgba(128, 128, 128, 0.12);
  color: var(--dsw-alias-label-primary, #1d1f21);
}

/* ── Full Tab & Embed Frame ── */
.dshSwarm_fullTabRoot {
  box-sizing: border-box;
  flex: 1 1 0;
  width: 100%;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  position: relative;
  overflow: hidden;
}
.dshSwarm_boardFrame {
  border: 0;
  width: 100%;
  height: 100%;
  flex: 1 1 0;
  min-height: 0;
  display: block;
  background: transparent;
}
.dshSwarm_tabFloatBtns {
  position: absolute;
  top: 11px;
  right: 12px;
  z-index: 5;
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.dshSwarm_postPopover {
  position: absolute;
  top: 40px;
  right: 16px;
  z-index: 10;
  width: min(440px, calc(100% - 32px));
  padding: 8px;
  border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(0, 0, 0, 0.12));
  background: var(--dsw-alias-bg-base, #ffffff);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);
  display: flex;
  align-items: center;
  gap: 6px;
}

/* ── Header Utility Button ── */
.dshSwarm_headerBtn {
  cursor: pointer;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.22));
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  border-radius: 8px;
  height: 28px;
  padding: 0 9px;
  font-size: 12px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
}
.dshSwarm_headerBtn:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.10));
  color: var(--dsw-alias-label-primary, inherit);
}
.dshSwarm_headerBtnActive {
  color: var(--dsw-alias-state-business-primary, #4d6bfe);
  border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 45%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 9%, transparent);
}

/* ── Sleek Single-Line Swarm Dock Pill Above Composer ── */
.dshSwarm_dockWrap {
  box-sizing: border-box;
  width: calc(100% - var(--dsh-composer-side-clearance, 16px) * 2 - var(--dsh-composer-dock-inset, 8px) * 4);
  margin: 0 auto 4px auto;
}
.dshSwarm_dockCard {
  box-sizing: border-box;
  width: 100%;
  max-width: calc(var(--dsh-composer-card-max-width, 780px) - 4 * var(--dsh-composer-dock-inset, 8px));
  margin: 0 auto;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.18));
  background: var(--dsw-specific-tip, rgba(128, 128, 128, 0.045));
  border-radius: 10px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.dshSwarm_bar {
  display: flex;
  align-items: center;
  gap: 7px;
  height: 32px;
  padding: 0 8px 0 11px;
  font-size: 12px;
}
.dshSwarm_liveDot {
  width: 6.5px;
  height: 6.5px;
  border-radius: 50%;
  flex: none;
  background: #63984f;
}
.dshSwarm_liveDotBusy {
  background: #63984f;
  box-shadow: 0 0 0 2px rgba(99, 152, 79, 0.24);
  animation: dshSwarmPulse 1.5s ease-in-out infinite;
}
@keyframes dshSwarmPulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.4; }
}
.dshSwarm_title {
  font-weight: 600;
  color: var(--dsw-alias-label-primary, inherit);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 210px;
}
.dshSwarm_meta {
  color: var(--dsw-alias-label-tertiary, #7a828c);
  white-space: nowrap;
  flex: none;
}
.dshSwarm_latest {
  flex: 1;
  min-width: 0;
  color: var(--dsw-alias-label-tertiary, #7a828c);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dshSwarm_barActions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
}
.dshSwarm_btn {
  cursor: pointer;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.22));
  background: var(--dsw-alias-bg-base, transparent);
  color: var(--dsw-alias-label-secondary, inherit);
  border-radius: 6px;
  height: 23px;
  padding: 0 8px;
  font-size: 11.5px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}
.dshSwarm_btn:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.10));
  color: var(--dsw-alias-label-primary, inherit);
}
.dshSwarm_btnPrimary {
  background: var(--dsw-alias-state-business-primary, #4d6bfe);
  color: #fff;
  border-color: transparent;
}
.dshSwarm_btnPrimary:hover {
  opacity: 0.92;
  color: #fff;
  background: var(--dsw-alias-state-business-primary, #4d6bfe);
}
.dshSwarm_btnDanger {
  color: var(--dsw-alias-state-error-primary, #cb3d3d);
}
.dshSwarm_input {
  flex: 1;
  min-width: 0;
  height: 28px;
  padding: 0 9px;
  border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.28));
  background: var(--dsw-alias-bg-base, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 12px;
  outline: none;
}
.dshSwarm_input:focus {
  border-color: var(--dsw-alias-state-business-primary, #4d6bfe);
}
.dshSwarm_select {
  height: 28px;
  padding: 0 6px;
  border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.28));
  background: var(--dsw-alias-bg-base, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 11.5px;
}
`;

const STYLE_ID = "dsh-swarm/ui-v3.css";
if (
  typeof document !== "undefined" &&
  document.querySelector("style[data-plugin-css=" + JSON.stringify(STYLE_ID) + "]") === null
) {
  // Remove any older style tag from hot-reload
  document
    .querySelectorAll('style[data-plugin="dsh-swarm"]')
    .forEach((el) => el.remove());
  const tag = document.createElement("style");
  tag.dataset.plugin = "dsh-swarm";
  tag.dataset.pluginCss = STYLE_ID;
  tag.textContent = CSS;
  document.head.appendChild(tag);
}

const zh = {
  "view.swarm": "蜂群",
  "header.split": "蜂群看板",
  "dock.openHive": "蜂巢图",
  "dock.openBoard": "分栏看板",
  "dock.backCoord": "返回主控",
  "dock.stop": "停止",
  "board.postTip": "向共享看板发帖",
  "board.placeholder": "发到看板（如 @coordinator / @all …）",
  "board.send": "发送",
  "board.newTab": "在浏览器新标签页打开",
  "split.close": "关闭蜂群分栏",
};

const en = {
  "view.swarm": "Swarm",
  "header.split": "Swarm Pane",
  "dock.openHive": "Hive",
  "dock.openBoard": "Split Pane",
  "dock.backCoord": "Coordinator",
  "dock.stop": "Stop",
  "board.postTip": "Post to shared board",
  "board.placeholder": "Post to board (@coordinator / @all …)",
  "board.send": "Post",
  "board.newTab": "Open in browser tab",
  "split.close": "Close Swarm pane",
};

// ── Reactive Split-Pane Store (Side-by-Side Antigravity Aux Pane) ────────────
const splitStore = {
  open: false,
  width: 580,
  sessionId: "",
  targetTab: null,
  targetGview: null,
  navSeq: 0,
  swarmBySession: new Map(),
  listeners: new Set(),
};

function setProjectedSwarmForSession(sessionId, swarm) {
  if (!sessionId) return;
  const prev = splitStore.swarmBySession.get(sessionId) || null;
  const next = swarm || null;
  if (prev === next) return;
  if (next) splitStore.swarmBySession.set(sessionId, next);
  else splitStore.swarmBySession.delete(sessionId);
  if (splitStore.open && splitStore.sessionId === sessionId) {
    notifySplitStore();
  }
}

function notifySplitStore() {
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    if (splitStore.open && splitStore.sessionId) {
      root.dataset.dshSwarmSplit = "open";
      root.style.setProperty("--dsh-swarm-pane-w", `${splitStore.width}px`);
    } else {
      delete root.dataset.dshSwarmSplit;
      root.style.removeProperty("--dsh-swarm-pane-w");
    }
  }
  for (const fn of splitStore.listeners) fn();
}

function setActiveSessionForSplit(sessionId) {
  if (sessionId && splitStore.sessionId !== sessionId) {
    splitStore.sessionId = sessionId;
    notifySplitStore();
  }
}

function toggleSplitPane(sessionId, opts) {
  if (sessionId) splitStore.sessionId = sessionId;
  if (opts && opts.forceOpen) {
    splitStore.open = true;
    splitStore.targetTab = opts.tab || null;
    splitStore.targetGview = opts.gview || null;
    splitStore.navSeq += 1;
  } else {
    splitStore.open = !splitStore.open;
    if (splitStore.open && opts && opts.tab) {
      splitStore.targetTab = opts.tab;
      splitStore.targetGview = opts.gview || null;
      splitStore.navSeq += 1;
    }
  }
  notifySplitStore();
}

function closeSplitPane() {
  if (!splitStore.open) return;
  splitStore.open = false;
  notifySplitStore();
}

function setSplitWidth(px) {
  const maxW = typeof window !== "undefined" ? Math.max(420, window.innerWidth - 460) : 920;
  const clamped = Math.max(380, Math.min(maxW, Math.round(px)));
  if (clamped !== splitStore.width) {
    splitStore.width = clamped;
    notifySplitStore();
  }
}

function useSplitState() {
  const [, force] = React.useReducer((x) => x + 1, 0);
  React.useEffect(() => {
    splitStore.listeners.add(force);
    return () => splitStore.listeners.delete(force);
  }, []);
  return splitStore;
}

// ── Theme Detection (Warm Antigravity Ivory in Light Mode, Deep Dark in Dark Mode) ──
function parseRgbLuminance(cssColor) {
  if (!cssColor || typeof cssColor !== "string") return null;
  const nums = (cssColor.match(/[\d.]+/g) || []).map(Number);
  if (nums.length < 3) return null;
  const scale = cssColor.startsWith("color(") ? 1 : 255;
  return 0.2126 * (nums[0] / scale) + 0.7152 * (nums[1] / scale) + 0.0722 * (nums[2] / scale);
}

function readHostThemeSnapshot() {
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") {
    return { scheme: "light", themeTokens: {} };
  }
  const probe = document.createElement("span");
  probe.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;left:-9999px;top:-9999px;";
  document.body.appendChild(probe);

  const resolveBg = (expr) => {
    probe.style.backgroundColor = "";
    probe.style.backgroundColor = expr;
    const val = getComputedStyle(probe).backgroundColor;
    return val && val !== "rgba(0, 0, 0, 0)" ? val : "";
  };

  const bodyBg = getComputedStyle(document.body).backgroundColor;
  const bg =
    resolveBg("var(--dsw-alias-bg-base)") ||
    (bodyBg && bodyBg !== "rgba(0, 0, 0, 0)" ? bodyBg : "");
  probe.remove();

  const lum = parseRgbLuminance(bg);
  let scheme = "light";
  if (lum !== null) {
    scheme = lum < 0.5 ? "dark" : "light";
  } else if (
    document.documentElement.classList.contains("dark") ||
    document.documentElement.dataset.theme === "dark"
  ) {
    scheme = "dark";
  }

  // Keep Antigravity's warm ivory (#f8f7f3) in Light Mode and dark slate in Dark Mode
  if (scheme === "light") {
    return {
      scheme: "light",
      themeTokens: {
        "--background": "#f8f7f3",
        "--card": "#ffffff",
        "--secondary": "#eceae3",
        "--muted": "#f1efe9",
        "--foreground": "#1d1f21",
        "--secondary-foreground": "#3d4348",
        "--muted-foreground": "#5d676f",
        "--border": "rgba(29, 31, 33, 0.08)",
        "--card-border": "rgba(29, 31, 33, 0.10)",
      },
    };
  }

  return {
    scheme: "dark",
    themeTokens: {
      "--background": bg || "#15161a",
      "--card": "#1e2027",
      "--secondary": "#262932",
      "--muted": "#22252d",
      "--foreground": "#eceef2",
      "--secondary-foreground": "#c8cdd6",
      "--muted-foreground": "#8e96a4",
      "--border": "rgba(255, 255, 255, 0.10)",
      "--card-border": "rgba(255, 255, 255, 0.12)",
    },
  };
}

// ── Automatic Client-Side Fallback for Pre-Restart Host Processes (v0.1 RPCs) ──
function roleOfName(name) {
  if (name === "coordinator") return "coordinator";
  if (/^narrator(?:-\d+)?$/.test(name)) return "narrator";
  if (/^monitor(?:-\d+)?$/.test(name)) return "monitor";
  return "worker";
}

function isRoleWorkerName(name) {
  const r = roleOfName(name);
  return r === "narrator" || r === "monitor";
}

async function synthesizeFallbackUiResponse(rawPath, fallbackSessionId, rpcCall, projectedSwarm) {
  const parsed = new URL(rawPath.startsWith("/") ? rawPath : "/" + rawPath, "http://swarm.local");
  const pathname = parsed.pathname;
  const query = Object.fromEntries(parsed.searchParams.entries());
  const conv = query.conversationId || fallbackSessionId || "";

  if (!conv) {
    return {
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({ conversationId: null, swarm: null, member: null }),
    };
  }

  let projRes = null;
  let boardRes = null;
  try {
    [projRes, boardRes] = await Promise.all([
      rpcCall("projection", { sessionId: conv }).catch(() => null),
      rpcCall("board", { sessionId: conv, since: 0, limit: 500, channel: "*" }).catch(() => null),
    ]);
  } catch {
    // fall through to projectedSwarm
  }

  const proj = (projRes && projRes.ok ? projRes.value : null) || projectedSwarm || null;
  if (!proj) {
    const emptyBody =
      pathname === "/api/swarm/raw"
        ? { conversationId: conv, swarm: null, raw: null }
        : pathname === "/api/swarm/messages"
          ? { conversationId: conv, swarm: null, messages: [] }
          : { conversationId: conv, swarm: null, member: null };
    return {
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(emptyBody),
    };
  }

  const rawMsgs =
    boardRes && boardRes.ok && boardRes.value && Array.isArray(boardRes.value.messages)
      ? boardRes.value.messages
      : proj.recentPosts || [];

  const rosterMembersObj = {};
  for (const m of proj.members || []) {
    rosterMembersObj[m.name] = {
      conversation_id: m.sessionId,
      model: `${m.provider}/${m.model}`,
      role: roleOfName(m.name),
      wake_mode: m.wakeMode === "all" ? "anything" : "mentions",
      wait_since: m.waitSince || 0,
      last_read_seq: m.lastReadSeq || 0,
      killed: m.state === "killed",
      workspace_mode: m.workspaceMode,
      workspace: m.workspacePath,
    };
  }

  if (pathname === "/api/swarm/raw") {
    const rawBoardText =
      rawMsgs
        .map((m) =>
          JSON.stringify({
            seq: m.seq,
            agent: m.author,
            text: m.text,
            time: m.timestamp,
            ...(m.channel && m.channel !== "main" ? { channel: m.channel } : {}),
          }),
        )
        .join("\n") + (rawMsgs.length ? "\n" : "");
    return {
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({
        conversationId: conv,
        swarm: proj.coordinatorSessionId,
        raw: {
          members: JSON.stringify({ title: proj.title || "Swarm", members: rosterMembersObj }, null, 2),
          board: rawBoardText,
          view: proj.overview?.source === "narrator" ? JSON.stringify(proj.overview, null, 2) : "",
        },
      }),
    };
  }

  const names = (proj.members || []).map((m) => m.name);
  const postsMap = new Map();
  const edgesMap = new Map();

  const messages = rawMsgs.map((m) => {
    const seq = Number(m.seq) || 0;
    const agent = String(m.author || "");
    const text = String(m.text || "");
    const time = m.timestamp || "";
    const ts = Number.isFinite(m.timeMs) ? m.timeMs : Date.parse(time) || Date.now();
    const mentions = Array.isArray(m.mentions)
      ? m.mentions.filter((t) => names.includes(t))
      : [];
    const all = Boolean(m.broadcastAll);

    const prevP = postsMap.get(agent) || { posts: 0 };
    postsMap.set(agent, {
      posts: prevP.posts + 1,
      lastPostSeq: seq,
      lastPostTime: time,
      lastPostTs: ts,
    });

    if (!isRoleWorkerName(agent)) {
      const direct = new Set(mentions);
      const targets = new Set(all ? names : mentions);
      targets.delete(agent);
      for (const to of targets) {
        if (isRoleWorkerName(to)) continue;
        const k = `${agent}\0${to}`;
        const e = edgesMap.get(k) || { from: agent, to, count: 0, direct: 0, viaAll: 0 };
        e.count += 1;
        if (direct.has(to)) e.direct += 1;
        else e.viaAll += 1;
        edgesMap.set(k, e);
      }
    }

    return {
      seq,
      agent,
      text,
      time,
      ts,
      mentions,
      all,
      ...(m.channel && m.channel !== "main" ? { channel: m.channel } : {}),
    };
  });

  const head = messages.length ? messages[messages.length - 1].seq : proj.headSeq || 0;
  const members = (proj.members || []).map((m) => {
    const role = roleOfName(m.name);
    const status =
      m.state === "killed" ? "killed" : m.state === "working" ? "working" : "waiting";
    const last = Number(m.lastReadSeq) || 0;
    return {
      name: m.name,
      conversation_id: m.sessionId,
      model: `${m.provider}/${m.model}`,
      role,
      wake_mode: m.wakeMode === "all" ? "anything" : "mentions",
      status,
      wait_since: Number(m.waitSince) || 0,
      last_read_seq: last,
      unread: Math.max(0, head - last),
      last_nudged_seq: last,
      last_park_blocked_seq: 0,
      killed: m.state === "killed",
      steps: postsMap.get(m.name)?.posts ? 1 : 0,
      activity: "",
      activityKind: "",
      replied: false,
      replyAsk: "",
      narrator: role === "narrator",
      roleWorker: isRoleWorkerName(m.name),
      failure: m.lastError ? { kind: "error", text: m.lastError } : null,
      transcriptMtime: Date.now(),
      workspace_mode: m.workspaceMode,
      workspace: m.workspacePath,
      ...(postsMap.get(m.name) || { posts: 0, lastPostSeq: 0, lastPostTime: "", lastPostTs: null }),
    };
  });

  members.sort(
    (a, b) =>
      (a.role === "coordinator" ? 0 : 1) - (b.role === "coordinator" ? 0 : 1) ||
      a.name.localeCompare(b.name),
  );

  const meMember =
    (proj.members || []).find((m) => m.sessionId === conv)?.name || "coordinator";

  const stateSig = members.map((m) => `${m.name}:${m.status}:${m.last_read_seq}`).join(",");
  const etag = `fb_${proj.swarmId}_${head}_${proj.title || ""}_${stateSig}`;
  if (query.etag && query.etag === etag) {
    return {
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({
        conversationId: conv,
        swarm: proj.coordinatorSessionId,
        member: meMember,
        unchanged: true,
        etag,
      }),
    };
  }

  let plan = null;
  if (proj.overview && proj.overview.source === "plan" && Array.isArray(proj.overview.threads)) {
    const tasksMap = {};
    for (const ws of proj.overview.workstreams || []) {
      if (ws.owners && ws.owners[0]) tasksMap[ws.owners[0]] = ws.title;
    }
    plan = {
      goal: proj.overview.goal,
      tasks: tasksMap,
      threads: proj.overview.threads.map((th) => ({
        id: th.id,
        title: th.title,
        goal: th.goal || "",
        tasks: (th.workstreams || []).map((wId) => String(wId).replace(/^ws-/, "")),
      })),
    };
  }

  const nonMainChannels = (proj.channels || [])
    .filter((c) => c.name !== "main")
    .map((c) => ({
      name: c.name,
      topic: c.topic || "",
      created_by: c.createdBy || "coordinator",
      archived: Boolean(c.archived),
    }));

  const snapOut = {
    conversationId: conv,
    swarm: proj.coordinatorSessionId,
    member: meMember,
    id: proj.coordinatorSessionId,
    title: proj.title || "Untitled swarm",
    appData: proj.swarmViewDir || "",
    dir: proj.swarmViewDir || "",
    etag,
    head,
    members,
    messages,
    ...(nonMainChannels.length ? { channels: nonMainChannels } : {}),
    edges: [...edgesMap.values()],
    narrator: null,
    narratorState: "absent",
    view: {
      exists: proj.overview?.source === "narrator",
      dir: proj.swarmViewDir || "",
      source: "swarm",
      json: proj.overview?.source === "narrator" ? proj.overview : null,
      jsonMtime: Date.now(),
      jsonError: "",
      html: null,
      htmlKey: "",
      htmlMtime: 0,
      htmlError: "",
    },
    ...(plan ? { plan } : {}),
    builtinOverview: true,
    graphTab: true,
    rawTab: true,
    allowedFiles: {},
    urlHosts: ["localhost", "127.0.0.1", "[::1]"],
    systemAttention: [],
  };

  return {
    status: 200,
    contentType: "application/json; charset=utf-8",
    body: JSON.stringify(snapOut),
  };
}

// ── Icons ────────────────────────────────────────────────────────────────────
function BeeHexIcon({ size = 15 }) {
  return h(
    "svg",
    { width: size, height: size, viewBox: "0 0 20 20", fill: "none", "aria-hidden": "true" },
    h("path", {
      d: "M10 2L16.9 6v8L10 18 3.1 14V6L10 2z",
      stroke: "currentColor",
      strokeWidth: "1.5",
      strokeLinejoin: "round",
    }),
    h("ellipse", { cx: "10", cy: "10.3", rx: "3.4", ry: "2.4", fill: "currentColor" }),
    h("path", {
      d: "M8.3 7.8L7.2 6.4M11.7 7.8l1.1-1.4",
      stroke: "currentColor",
      strokeWidth: "1.3",
      strokeLinecap: "round",
    }),
  );
}

function ChatBubbleIcon({ size = 14 }) {
  return h(
    "svg",
    { width: size, height: size, viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" },
    h("path", {
      d: "M3 3.5h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H6.5L3.5 14v-2.5H3a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z",
      stroke: "currentColor",
      strokeWidth: "1.4",
      strokeLinejoin: "round",
    }),
  );
}

function ExternalIcon({ size = 14 }) {
  return h(
    "svg",
    { width: size, height: size, viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" },
    h("path", {
      d: "M6.5 3.5H4a1 1 0 0 0-1 1V12a1 1 0 0 0 1 1h7.5a1 1 0 0 0 1-1V9.5M9.5 3h3.5v3.5M13 3L7.5 8.5",
      stroke: "currentColor",
      strokeWidth: "1.4",
      strokeLinecap: "round",
      strokeLinejoin: "round",
    }),
  );
}

function CloseIcon({ size = 14 }) {
  return h(
    "svg",
    { width: size, height: size, viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" },
    h("path", {
      d: "M4 4l8 8M12 4l-8 8",
      stroke: "currentColor",
      strokeWidth: "1.5",
      strokeLinecap: "round",
    }),
  );
}

function canOpenStandaloneWebTab() {
  return (
    typeof window !== "undefined" &&
    (window.location.protocol === "http:" || window.location.protocol === "https:")
  );
}

function openStandaloneBoardTab(sessionId, tab = "graph") {
  if (!sessionId || !canOpenStandaloneWebTab()) return;
  window.open(
    `/swarm-ui/?conversationId=${encodeURIComponent(sessionId)}&tab=${encodeURIComponent(tab)}`,
    "_blank",
    "noopener",
  );
}

// ── Shared Live Swarm Projection Store (Zero Session-Log Pollution) ──────────
const swarmProjectionStore = {
  bySession: new Map(), // sessionId -> { value, sig, refs, timer, inFlight, rpcCall }
  listeners: new Set(),
};

function notifyProjectionStore() {
  for (const fn of swarmProjectionStore.listeners) fn();
}

function swarmProjectionSig(v) {
  if (!v) return "null";
  const mSig = Array.isArray(v.members)
    ? v.members.map((m) => `${m.name}:${m.state}:${m.lastReadSeq || 0}`).join(",")
    : "";
  return `${v.swarmId || ""}|${v.title || ""}|${v.headSeq || 0}|${v.updatedAt || ""}|${mSig}`;
}

function refreshSwarmProjectionNow(sessionId, rpcCall) {
  if (!sessionId || typeof rpcCall !== "function") return;
  let entry = swarmProjectionStore.bySession.get(sessionId);
  if (!entry) {
    entry = { value: null, sig: "init", refs: 0, timer: 0, inFlight: false, rpcCall };
    swarmProjectionStore.bySession.set(sessionId, entry);
  }
  entry.rpcCall = rpcCall;
  if (entry.inFlight) return;
  entry.inFlight = true;
  rpcCall("projection", { sessionId })
    .then((res) => {
      const next = res && res.ok && res.value ? res.value : null;
      const nextSig = swarmProjectionSig(next);
      if (nextSig !== entry.sig) {
        entry.value = next;
        entry.sig = nextSig;
        setProjectedSwarmForSession(sessionId, next);
        notifyProjectionStore();
      }
    })
    .catch(() => {})
    .finally(() => {
      entry.inFlight = false;
    });
}

function retainSwarmProjection(sessionId, rpcCall) {
  if (!sessionId || typeof rpcCall !== "function") return () => {};
  let entry = swarmProjectionStore.bySession.get(sessionId);
  if (!entry) {
    entry = { value: null, sig: "init", refs: 0, timer: 0, inFlight: false, rpcCall };
    swarmProjectionStore.bySession.set(sessionId, entry);
  }
  entry.rpcCall = rpcCall;
  entry.refs += 1;
  if (entry.refs === 1) {
    refreshSwarmProjectionNow(sessionId, rpcCall);
    entry.timer = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      refreshSwarmProjectionNow(sessionId, entry.rpcCall);
    }, 1800);
  }
  return () => {
    entry.refs = Math.max(0, entry.refs - 1);
    if (entry.refs === 0 && entry.timer) {
      clearInterval(entry.timer);
      entry.timer = 0;
    }
  };
}

function useResolvedSwarm(sessionId, useProjection, rpcCall) {
  const projected = useProjection ? useProjection("swarm") : undefined;
  const [, force] = React.useReducer((x) => x + 1, 0);

  React.useEffect(() => {
    swarmProjectionStore.listeners.add(force);
    return () => swarmProjectionStore.listeners.delete(force);
  }, []);

  React.useEffect(() => {
    if (!sessionId || !rpcCall) return;
    return retainSwarmProjection(sessionId, rpcCall);
  }, [sessionId, rpcCall]);

  React.useEffect(() => {
    if (useProjection && sessionId && projected) {
      setProjectedSwarmForSession(sessionId, projected);
    }
  }, [sessionId, projected, useProjection]);

  const polled = sessionId ? swarmProjectionStore.bySession.get(sessionId)?.value || null : null;
  const cached = sessionId ? splitStore.swarmBySession.get(sessionId) || null : null;
  return polled || projected || cached;
}

// ── Core Embedded Antigravity Swarm Board Component ──────────────────────────
function SwarmBoardSurface({
  sessionId,
  swarm,
  rpcCall,
  openMemberSession,
  openSessionById,
  openAuxFile,
  onBeforeOpenSession,
  initialTab,
  initialGview,
  navTrigger,
  showCloseButton,
  onClose,
  t,
}) {
  const iframeRef = React.useRef(null);
  const sessionIdRef = React.useRef(sessionId);
  const swarmRef = React.useRef(swarm);
  sessionIdRef.current = sessionId;
  swarmRef.current = swarm;

  const [postOpen, setPostOpen] = React.useState(false);
  const [postChannel, setPostChannel] = React.useState("main");
  const [postText, setPostText] = React.useState("");
  const [posting, setPosting] = React.useState(false);

  const [useSrcDocFallback, setUseSrcDocFallback] = React.useState(false);

  const initialUrlRef = React.useRef(null);
  if (!initialUrlRef.current) {
    const themeSnap = readHostThemeSnapshot();
    const q = new URLSearchParams();
    q.set("embedded", "1");
    q.set("scheme", themeSnap.scheme);
    if (sessionId) q.set("conversationId", sessionId);
    if (initialTab) q.set("tab", initialTab);
    if (initialGview) q.set("gview", initialGview);
    initialUrlRef.current = `/swarm-ui/index.html?${q.toString()}`;
  }

  const initialConfigRef = React.useRef(null);
  const srcDoc = React.useMemo(() => {
    if (!useSrcDocFallback) return undefined;
    if (!initialConfigRef.current) {
      const themeSnap = readHostThemeSnapshot();
      initialConfigRef.current = JSON.stringify({
        embedded: true,
        conversationId: sessionId || "",
        scheme: themeSnap.scheme,
        themeTokens: themeSnap.themeTokens,
        ...(initialTab ? { initialTab } : {}),
        ...(initialGview ? { initialGview } : {}),
      }).replace(/</g, "\\u003c");
    }
    return __EMBEDDED_SWARM_BOARD_HTML__.replace(
      "__DSH_SWARM_INIT__",
      () => initialConfigRef.current,
    );
  }, [useSrcDocFallback]);

  // Verify once that /swarm-ui/index.html responds 200; if not (e.g. host not restarted yet), fall back to fixed srcDoc!
  React.useEffect(() => {
    let cancelled = false;
    window
      .fetch("/swarm-ui/index.html", { method: "HEAD" })
      .then((res) => {
        if (!cancelled && !res.ok) setUseSrcDocFallback(true);
      })
      .catch(() => {
        if (!cancelled) setUseSrcDocFallback(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    const onMessage = async (event) => {
      const frameWin = iframeRef.current && iframeRef.current.contentWindow;
      if (!frameWin || event.source !== frameWin) return;
      const msg = event.data;
      if (!msg || typeof msg !== "object") return;

      if (msg.type === "dsh-swarm:rpc-fetch" && typeof msg.reqId === "string") {
        const pathStr = String(msg.path || "/api/swarm");
        try {
          if (pathStr === "/narrator_bootstrap.js") {
            frameWin.postMessage(
              {
                type: "dsh-swarm:rpc-response",
                reqId: msg.reqId,
                status: 200,
                contentType: "text/javascript; charset=utf-8",
                body: __EMBEDDED_NARRATOR_BOOTSTRAP_JS__,
              },
              "*",
            );
            return;
          }

          const curSession = sessionIdRef.current || "";
          let res = null;
          try {
            res = await rpcCall("ui-fetch", {
              path: pathStr,
              sessionId: curSession,
            });
          } catch {
            res = null;
          }

          let payload;
          if (res && res.ok && res.value) {
            payload = res.value;
          } else {
            // Host process predates v0.2+ ui-fetch or RPC unavailable -> synthesize seamlessly from projection + board RPCs / live projection!
            payload = await synthesizeFallbackUiResponse(
              pathStr,
              curSession,
              rpcCall,
              swarmRef.current || splitStore.swarmBySession.get(curSession) || null,
            );
          }

          frameWin.postMessage(
            {
              type: "dsh-swarm:rpc-response",
              reqId: msg.reqId,
              status: payload.status || 200,
              contentType: payload.contentType || "application/json; charset=utf-8",
              body: payload.body ?? "{}",
            },
            "*",
          );
        } catch (err) {
          frameWin.postMessage(
            {
              type: "dsh-swarm:rpc-response",
              reqId: msg.reqId,
              status: 500,
              contentType: "application/json; charset=utf-8",
              body: JSON.stringify({ error: String(err) }),
            },
            "*",
          );
        }
        return;
      }

      if (msg.type === "dsh-swarm:open-session" && typeof msg.sessionId === "string") {
        const targetId = msg.sessionId;
        const curSession = sessionIdRef.current || "";
        const curSwarm = swarmRef.current || splitStore.swarmBySession.get(curSession) || null;
        let hit =
          curSwarm && Array.isArray(curSwarm.members)
            ? curSwarm.members.find((m) => m.sessionId === targetId)
            : null;
        if (!hit && curSession) {
          try {
            const pRes = await rpcCall("projection", { sessionId: curSession });
            if (pRes && pRes.ok && pRes.value && Array.isArray(pRes.value.members)) {
              hit = pRes.value.members.find((m) => m.sessionId === targetId) || null;
            }
          } catch {
            // ignore
          }
        }
        if (typeof onBeforeOpenSession === "function") {
          try {
            onBeforeOpenSession(targetId);
          } catch {
            // ignore
          }
        }
        if (hit) {
          await openMemberSession(hit, { currentSessionId: curSession });
        } else if (openSessionById) {
          await openSessionById(targetId, { currentSessionId: curSession });
        }
        return;
      }

      if (msg.type === "dsh-swarm:open-aux" && typeof msg.uri === "string" && openAuxFile) {
        openAuxFile(msg.uri, sessionIdRef.current || "");
      }
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [rpcCall, openMemberSession, openSessionById, openAuxFile, onBeforeOpenSession]);

  const syncFrameContext = React.useCallback(() => {
    const frameWin = iframeRef.current && iframeRef.current.contentWindow;
    if (!frameWin) return;
    const themeSnap = readHostThemeSnapshot();
    frameWin.postMessage(
      {
        type: "dsh-swarm:update",
        conversationId: sessionId || "",
        scheme: themeSnap.scheme,
        themeTokens: themeSnap.themeTokens,
      },
      "*",
    );
  }, [sessionId]);

  React.useEffect(() => {
    syncFrameContext();
  }, [syncFrameContext]);

  React.useEffect(() => {
    if (!navTrigger || !navTrigger.tab) return;
    const frameWin = iframeRef.current && iframeRef.current.contentWindow;
    if (!frameWin) return;
    frameWin.postMessage(
      {
        type: "dsh-swarm:navigate",
        tab: navTrigger.tab,
        gview: navTrigger.gview || null,
      },
      "*",
    );
  }, [navTrigger?.seq]);

  React.useEffect(() => {
    if (typeof MutationObserver !== "function" || typeof document === "undefined") return;
    const obs = new MutationObserver(() => syncFrameContext());
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-theme"],
    });
    if (document.body) {
      obs.observe(document.body, {
        attributes: true,
        attributeFilter: ["class", "style", "data-theme"],
      });
    }
    return () => obs.disconnect();
  }, [syncFrameContext]);

  const handleBoardPost = async (e) => {
    e.preventDefault();
    const trimmed = postText.trim();
    if (!trimmed || posting || !sessionId) return;
    setPosting(true);
    try {
      const res = await rpcCall("post", {
        sessionId,
        text: trimmed,
        channel: postChannel,
      });
      if (res && res.ok) {
        setPostText("");
        setPostOpen(false);
        refreshSwarmProjectionNow(sessionId, rpcCall);
        const frameWin = iframeRef.current && iframeRef.current.contentWindow;
        if (frameWin) {
          frameWin.postMessage({ type: "dsh-swarm:refresh" }, "*");
        }
      }
    } finally {
      setPosting(false);
    }
  };

  const channels =
    swarm && Array.isArray(swarm.channels) && swarm.channels.length > 0
      ? swarm.channels.filter((c) => !c.archived)
      : [{ name: "main", topic: "" }];

  return h(
    React.Fragment,
    null,
    h(
      "iframe",
      useSrcDocFallback
        ? {
            key: "srcdoc",
            ref: iframeRef,
            className: "dshSwarm_boardFrame",
            srcDoc,
            title: "Swarm Board",
            onLoad: syncFrameContext,
          }
        : {
            key: "url",
            ref: iframeRef,
            className: "dshSwarm_boardFrame",
            src: initialUrlRef.current,
            title: "Swarm Board",
            onLoad: syncFrameContext,
          },
    ),
    h(
      "div",
      { className: showCloseButton ? "dshSwarm_splitFloatBtns" : "dshSwarm_tabFloatBtns" },
      swarm &&
        h(
          "button",
          {
            type: "button",
            className: "dshSwarm_iconBtn",
            title: t("board.postTip"),
            onClick: () => setPostOpen((v) => !v),
          },
          h(ChatBubbleIcon, { size: 14 }),
        ),
      canOpenStandaloneWebTab() &&
        sessionId &&
        h(
          "button",
          {
            type: "button",
            className: "dshSwarm_iconBtn",
            title: t("board.newTab"),
            onClick: () => openStandaloneBoardTab(sessionId, "graph"),
          },
          h(ExternalIcon, { size: 14 }),
        ),
      showCloseButton &&
        h(
          "button",
          {
            type: "button",
            className: "dshSwarm_iconBtn",
            title: t("split.close"),
            onClick: onClose,
          },
          h(CloseIcon, { size: 14 }),
        ),
    ),
    postOpen &&
      h(
        "form",
        { className: "dshSwarm_postPopover", onSubmit: handleBoardPost },
        channels.length > 1 &&
          h(
            "select",
            {
              className: "dshSwarm_select",
              value: postChannel,
              onChange: (e) => setPostChannel(e.target.value),
            },
            channels.map((c) => h("option", { key: c.name, value: c.name }, `#${c.name}`)),
          ),
        h("input", {
          className: "dshSwarm_input",
          type: "text",
          autoFocus: true,
          value: postText,
          placeholder: t("board.placeholder"),
          onChange: (e) => setPostText(e.target.value),
        }),
        h(
          "button",
          {
            type: "submit",
            className: "dshSwarm_btn dshSwarm_btnPrimary",
            disabled: posting || !postText.trim(),
          },
          t("board.send"),
        ),
      ),
  );
}

// ── 1. Sleek Single-Line Swarm Dock Above Composer (`对话` Tab) ──────────────
function SwarmDock({ sessionId, useProjection, rpcCall, openMemberSession, t }) {
  React.useEffect(() => {
    setActiveSessionForSplit(sessionId);
  }, [sessionId]);

  const swarm = useResolvedSwarm(sessionId, useProjection, rpcCall);
  const split = useSplitState();
  const [busy, setBusy] = React.useState(false);

  if (!swarm || !Array.isArray(swarm.members) || swarm.members.length === 0) {
    return null;
  }

  const workers = swarm.members.filter((m) => m.name !== "coordinator");
  const workingCount = workers.filter((m) => m.state === "working").length;
  const waitingCount = workers.filter((m) => m.state === "waiting" || m.state === "stopped").length;
  const currentMember = swarm.members.find((m) => m.sessionId === sessionId) || null;
  const isViewingWorker = Boolean(
    currentMember &&
      currentMember.name !== "coordinator" &&
      swarm.coordinatorSessionId &&
      sessionId !== swarm.coordinatorSessionId,
  );
  const coordMember = swarm.members.find((m) => m.name === "coordinator") || null;
  const lastPost =
    Array.isArray(swarm.recentPosts) && swarm.recentPosts.length > 0
      ? swarm.recentPosts[swarm.recentPosts.length - 1]
      : null;

  const handleStopAll = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await rpcCall("kill", { sessionId, name: "*all*" });
      refreshSwarmProjectionNow(sessionId, rpcCall);
    } finally {
      setBusy(false);
    }
  };

  return h(
    "div",
    { className: "dshSwarm_dockWrap", "data-swarm-bar": "true" },
    h(
      "div",
      { className: "dshSwarm_dockCard" },
      h(
        "div",
        { className: "dshSwarm_bar" },
        h("span", {
          className: "dshSwarm_liveDot" + (workingCount > 0 ? " dshSwarm_liveDotBusy" : ""),
        }),
        h(
          "span",
          { className: "dshSwarm_title" },
          isViewingWorker
            ? `@${currentMember.name} · ${swarm.title || "Swarm"}`
            : swarm.title || "Swarm",
        ),
        h(
          "span",
          { className: "dshSwarm_meta" },
          `${workingCount > 0 ? `${workingCount} active · ` : waitingCount > 0 ? `${waitingCount} waiting · ` : ""}${swarm.headSeq || 0} posts`,
        ),
        h(
          "span",
          { className: "dshSwarm_latest" },
          lastPost
            ? `#${lastPost.seq} @${lastPost.author}: ${String(lastPost.text).replace(/\s+/g, " ").slice(0, 80)}`
            : "",
        ),
        h(
          "div",
          { className: "dshSwarm_barActions" },
          isViewingWorker &&
            h(
              "button",
              {
                type: "button",
                className: "dshSwarm_btn",
                onClick: () =>
                  openMemberSession(
                    coordMember || {
                      name: "coordinator",
                      sessionId: swarm.coordinatorSessionId,
                      parentSessionId: swarm.coordinatorSessionId,
                    },
                    { currentSessionId: sessionId },
                  ),
              },
              `← ${t("dock.backCoord")}`,
            ),
          h(
            "button",
            {
              type: "button",
              className: "dshSwarm_btn",
              onClick: () =>
                toggleSplitPane(sessionId, { forceOpen: true, tab: "graph", gview: "hive" }),
            },
            h(BeeHexIcon, { size: 13 }),
            t("dock.openHive"),
          ),
          h(
            "button",
            {
              type: "button",
              className: "dshSwarm_btn" + (split.open ? " dshSwarm_headerBtnActive" : ""),
              onClick: () => toggleSplitPane(sessionId),
            },
            t("dock.openBoard"),
          ),
          workingCount > 0 &&
            h(
              "button",
              {
                type: "button",
                className: "dshSwarm_btn dshSwarm_btnDanger",
                disabled: busy,
                onClick: handleStopAll,
              },
              t("dock.stop"),
            ),
        ),
      ),
    ),
  );
}

// ── 2. Top-Right Header Utility Button (`蜂群看板` Split Toggle) ─────────────
function SwarmHeaderUtility({ sessionId, useProjection, rpcCall, t }) {
  React.useEffect(() => {
    setActiveSessionForSplit(sessionId);
  }, [sessionId]);

  const swarm = useResolvedSwarm(sessionId, useProjection, rpcCall);
  const split = useSplitState();

  if (!swarm && !split.open) return null;

  return h(
    "button",
    {
      type: "button",
      className: "dshSwarm_headerBtn" + (split.open ? " dshSwarm_headerBtnActive" : ""),
      onClick: () => toggleSplitPane(sessionId),
    },
    h(BeeHexIcon, { size: 14 }),
    t("header.split"),
  );
}

// ── 3. Full-Bleed `蜂群 / Swarm` Tab View ────────────────────────────────────
function SwarmView({
  sessionId,
  useProjection,
  openView,
  rpcCall,
  openMemberSession,
  openSessionById,
  openAuxFile,
  t,
}) {
  const swarm = useResolvedSwarm(sessionId, useProjection, rpcCall);

  // Auto-close right split pane if user explicitly switches into full-screen Swarm tab
  React.useEffect(() => {
    if (splitStore.open) closeSplitPane();
  }, []);

  const handleBeforeOpen = React.useCallback(() => {
    if (typeof openView === "function") {
      try {
        openView("chat");
      } catch {
        // ignore
      }
    }
  }, [openView]);

  return h(
    "div",
    { className: "dshSwarm_fullTabRoot", "data-dsh-swarm-view": "active" },
    h(SwarmBoardSurface, {
      sessionId,
      swarm,
      rpcCall,
      openMemberSession,
      openSessionById,
      openAuxFile,
      onBeforeOpenSession: handleBeforeOpen,
      showCloseButton: false,
      t,
    }),
  );
}

// ── 4. Resizable Right-Side Split Swarm Pane (`shell.overlay`) ───────────────
function SwarmSplitOverlay({ rpcCall, openMemberSession, openSessionById, openAuxFile, t }) {
  const split = useSplitState();
  const [dragging, setDragging] = React.useState(false);
  const swarm = useResolvedSwarm(split.open ? split.sessionId : "", null, rpcCall);

  const onPointerDown = (e) => {
    e.preventDefault();
    setDragging(true);
    const onMove = (ev) => {
      setSplitWidth(window.innerWidth - ev.clientX);
    };
    const onUp = () => {
      setDragging(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const isWinElectron =
    typeof navigator !== "undefined" &&
    /Electron/i.test(navigator.userAgent || "") &&
    /Win/i.test(navigator.platform || navigator.userAgent || "");
  const themeSnap = readHostThemeSnapshot();

  if (!split.open || !split.sessionId) return null;

  return h(
    "aside",
    {
      className: "dshSwarm_splitPane",
      "aria-label": "Swarm Board",
      style: {
        "--dsh-swarm-surface": themeSnap.scheme === "dark" ? "#15161a" : "#f8f7f3",
      },
    },
    h("div", {
      className: "dshSwarm_splitResize",
      "data-dragging": dragging ? "true" : undefined,
      onPointerDown,
    }),
    isWinElectron && h("div", { className: "dshSwarm_splitTitlebarDrag" }),
    h(
      "div",
      { className: "dshSwarm_splitBody" },
      dragging &&
        h("div", {
          style: { position: "absolute", inset: 0, zIndex: 4, cursor: "col-resize" },
        }),
      h(SwarmBoardSurface, {
        sessionId: split.sessionId,
        swarm,
        rpcCall,
        openMemberSession,
        openSessionById,
        openAuxFile,
        initialTab: split.targetTab,
        initialGview: split.targetGview,
        navTrigger: {
          tab: split.targetTab,
          gview: split.targetGview,
          seq: split.navSeq,
        },
        showCloseButton: true,
        onClose: closeSplitPane,
        t,
      }),
    ),
  );
}

const inject = ["slots", "sessions", "connection", "locale"];

function encodeFileAddressSegment(segment) {
  return encodeURIComponent(segment).replace(/%3A/gi, ":");
}

function buildSessionFileResourceAddress(sessionId, rawUri) {
  if (!sessionId || !rawUri) return null;
  let pathStr = String(rawUri);
  if (/^file:\/\//i.test(pathStr)) {
    try {
      pathStr = decodeURIComponent(new URL(pathStr).pathname);
      if (/^\/[A-Za-z]:\//.test(pathStr)) pathStr = pathStr.slice(1);
    } catch {
      return null;
    }
  }
  const normalized = pathStr.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "");
  const segments = normalized.split("/").filter(Boolean).map(encodeFileAddressSegment);
  if (segments.length === 0) return null;
  return `dsh-resource://file/session/${encodeURIComponent(sessionId)}/${segments.join("/")}`;
}

function apply(ctx) {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), "ui-swarm: dictionaries");
  const t = ctx.locale.bind(NS);
  const sessions = ctx.sessions;
  const connection = ctx.connection;

  // Optional services introduced/changed in dsh >= 0.2.2 Desktop (`uiWorkspace` & `sidebarRight`)
  const uiWorkspaceRef = { current: null };
  const sidebarRightRef = { current: null };
  ctx.inject(["uiWorkspace"], (wsCtx) => {
    uiWorkspaceRef.current = wsCtx.uiWorkspace || null;
    return () => {
      uiWorkspaceRef.current = null;
    };
  });
  ctx.inject(["sidebarRight"], (sbCtx) => {
    sidebarRightRef.current = sbCtx.sidebarRight || null;
    return () => {
      sidebarRightRef.current = null;
    };
  });

  const rpcCall = (endpoint, payload, signal) =>
    connection.rpc.call("/swarm-rpc", endpoint, payload, signal);

  const openSessionTarget = (target) => {
    const uiWs = uiWorkspaceRef.current;
    if (uiWs && typeof uiWs.openSession === "function") {
      uiWs.openSession(target);
      return true;
    }
    if (typeof target === "string" && typeof sessions.open === "function") {
      sessions.open(target);
      return true;
    }
    if (
      target &&
      typeof target === "object" &&
      typeof sessions.openSubagent === "function"
    ) {
      sessions.openSubagent(target);
      return true;
    }
    return false;
  };

  const openSessionById = async (targetSessionId, opts) => {
    if (!targetSessionId) return;
    const curSession = (opts && opts.currentSessionId) || splitStore.sessionId || targetSessionId;
    try {
      const prep = await rpcCall("prepare-member", {
        sessionId: curSession,
        targetSessionId,
      });
      if (prep && prep.ok && prep.value && !prep.value.isCoordinator && prep.value.parentSessionId) {
        const address = {
          parentSessionId: prep.value.parentSessionId,
          childSessionId: prep.value.sessionId,
          mode: prep.value.mode || "continuable",
        };
        if (openSessionTarget(address)) return;
      }
    } catch {
      // fall through to direct session open
    }
    try {
      openSessionTarget(targetSessionId);
    } catch {
      // ignore
    }
  };

  const openMemberSession = async (member, opts) => {
    if (!member || !member.sessionId) return;
    const curSession = (opts && opts.currentSessionId) || member.parentSessionId || member.sessionId;
    if (member.name === "coordinator") {
      try {
        openSessionTarget(member.sessionId);
      } catch {
        // ignore
      }
      return;
    }

    // Prepare/upgrade descriptor on host first (handles both v0.4.0+ and legacy pre-v0.4.0 workers)
    let parentId = member.parentSessionId || "";
    let mode = "continuable";
    try {
      const prep = await rpcCall("prepare-member", {
        sessionId: curSession,
        targetSessionId: member.sessionId,
      });
      if (prep && prep.ok && prep.value) {
        if (prep.value.parentSessionId) parentId = prep.value.parentSessionId;
        if (prep.value.mode) mode = prep.value.mode;
      }
    } catch {
      // proceed with known parentSessionId
    }

    const address = {
      parentSessionId: parentId,
      childSessionId: member.sessionId,
      mode,
    };

    try {
      if (typeof sessions.refreshProjections === "function" && parentId) {
        await sessions.refreshProjections(parentId).catch(() => {});
      } else if (typeof sessions.refreshSubagents === "function" && parentId) {
        await sessions.refreshSubagents(parentId).catch(() => {});
      }
      if (parentId && openSessionTarget(address)) {
        return;
      }
      openSessionTarget(member.sessionId);
    } catch {
      try {
        openSessionTarget(member.sessionId);
      } catch {
        // ignore
      }
    }
  };

  const openAuxFile = (uri, sessionId) => {
    const sb = sidebarRightRef.current;
    const resourceAddr = buildSessionFileResourceAddress(sessionId, uri);
    if (sb && typeof sb.openResource === "function" && resourceAddr) {
      try {
        sb.openResource(resourceAddr, { preferNewPane: false });
        return;
      } catch {
        // ignore
      }
    }
  };

  ctx.slots.inject("conversation.input.dock", () =>
    ctx.slots.register(
      {
        name: "conversation.input.dock",
        id: "swarm",
        order: 15,
        locale: NS,
        inject: () => ({
          rpcCall,
          openMemberSession,
        }),
      },
      SwarmDock,
    ),
  );

  ctx.slots.inject("conversation.session.header.utilities", () =>
    ctx.slots.register(
      {
        name: "conversation.session.header.utilities",
        id: "swarm-split-toggle",
        order: 10,
        locale: NS,
        inject: () => ({
          rpcCall,
        }),
      },
      SwarmHeaderUtility,
    ),
  );

  ctx.slots.inject("conversation.view", () =>
    ctx.slots.register(
      {
        name: "conversation.view",
        id: "swarm",
        order: 20,
        locale: NS,
        label: () => t("view.swarm"),
        inject: () => ({
          rpcCall,
          openMemberSession,
          openSessionById,
          openAuxFile,
        }),
      },
      SwarmView,
    ),
  );

  ctx.slots.inject("shell.overlay", () =>
    ctx.slots.register(
      {
        name: "shell.overlay",
        id: "swarm-split-pane",
        order: 20,
        locale: NS,
        inject: () => ({
          rpcCall,
          openMemberSession,
          openSessionById,
          openAuxFile,
        }),
      },
      SwarmSplitOverlay,
    ),
  );
}

exports.SwarmDock = SwarmDock;
exports.SwarmView = SwarmView;
exports.SwarmSplitOverlay = SwarmSplitOverlay;
exports.apply = apply;
exports.inject = inject;
