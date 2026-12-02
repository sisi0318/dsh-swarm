/*
 * DSH Swarm Board Preload Bridge.
 *
 * Bridges Antigravity's native Swarm Board frontend (`app.js` + `hive.js` + `gif.js`)
 * to `@deepseek-ai/dsh` across BOTH `dsh web` (`http://`) and `DeepSeek Harness` Desktop (`dsh-app://app/swarm-ui/`).
 */
(() => {
  const DARK_DEFAULTS = {
    '--background': '#15161a',
    '--card': '#1e2027',
    '--secondary': '#262932',
    '--muted': '#22252d',
    '--foreground': '#eceef2',
    '--secondary-foreground': '#c8cdd6',
    '--muted-foreground': '#8e96a4',
    '--placeholder': '#666e7d',
    '--border': 'rgba(255, 255, 255, 0.10)',
    '--card-border': 'rgba(255, 255, 255, 0.12)',
    '--primary': '#4d6bfe',
    '--primary-foreground': '#ffffff',
    '--error': '#ef4444',
  };

  const LIGHT_DEFAULTS = {
    '--background': '#f8f7f3',
    '--card': '#ffffff',
    '--secondary': '#eceae3',
    '--muted': '#f1efe9',
    '--foreground': '#1d1f21',
    '--secondary-foreground': '#3d4348',
    '--muted-foreground': '#5d676f',
    '--placeholder': '#9da5ab',
    '--border': 'rgba(29, 31, 33, 0.08)',
    '--card-border': 'rgba(29, 31, 33, 0.10)',
    '--primary': '#4d6bfe',
    '--primary-foreground': '#ffffff',
    '--error': '#cb3d3d',
  };

  function readInitConfig() {
    try {
      const el = document.getElementById('dsh-swarm-init');
      if (el && el.textContent && !el.textContent.includes('__DSH_SWARM_INIT__')) {
        return JSON.parse(el.textContent);
      }
    } catch {
      // ignore
    }
    return null;
  }

  const initCfg = readInitConfig();
  const urlParams = new URLSearchParams(window.location.search || '');
  const hasParentWindow = Boolean(window.parent && window.parent !== window);
  const isEmbedded = Boolean(
    hasParentWindow && ((initCfg && initCfg.embedded) || urlParams.get('embedded') === '1'),
  );
  const isHostedUnderSwarmUi =
    typeof window.location.pathname === 'string' &&
    window.location.pathname.startsWith('/swarm-ui');

  let activeConversationId =
    (initCfg && typeof initCfg.conversationId === 'string' && initCfg.conversationId) ||
    urlParams.get('conversationId') ||
    '';

  function applyTheme(scheme, customTokens) {
    const root = document.documentElement;
    if (!root) return;
    const isDark = scheme === 'dark';
    const base = isDark ? DARK_DEFAULTS : LIGHT_DEFAULTS;
    const merged = {
      ...base,
      ...(customTokens && typeof customTokens === 'object' ? customTokens : {}),
    };
    for (const [k, v] of Object.entries(merged)) {
      if (typeof k === 'string' && k.startsWith('--') && typeof v === 'string' && v.trim()) {
        root.style.setProperty(k, v.trim());
      }
    }
    root.dataset.theme = isDark ? 'dark' : 'light';
    root.style.colorScheme = isDark ? 'dark' : 'light';
  }

  const initialScheme =
    (initCfg && (initCfg.scheme === 'dark' || initCfg.scheme === 'light') && initCfg.scheme) ||
    (urlParams.get('scheme') === 'dark' || urlParams.get('scheme') === 'light'
      ? urlParams.get('scheme')
      : null);

  if (initialScheme) {
    applyTheme(initialScheme, initCfg ? initCfg.themeTokens : null);
  } else if (typeof window.matchMedia === 'function') {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    applyTheme(mq.matches ? 'dark' : 'light', null);
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', (ev) => {
        if (!isEmbedded) applyTheme(ev.matches ? 'dark' : 'light', null);
      });
    }
  }

  let nextReqId = 1;
  const pendingFetches = new Map();

  function rpcFetchViaParent(path) {
    return new Promise((resolve, reject) => {
      const reqId = `req_${nextReqId++}_${Date.now()}`;
      const timer = setTimeout(() => {
        pendingFetches.delete(reqId);
        reject(new Error(`RPC fetch timeout for ${path}`));
      }, 15000);
      pendingFetches.set(reqId, { resolve, reject, timer });
      window.parent.postMessage(
        {
          type: 'dsh-swarm:rpc-fetch',
          reqId,
          path: String(path || ''),
        },
        '*',
      );
    });
  }

  function resolveSwarmUiUrl(rawPath) {
    const p = String(rawPath || '');
    if (/^https?:\/\//i.test(p)) return p;
    const basePrefix = isHostedUnderSwarmUi
      ? '/swarm-ui'
      : window.location.pathname.replace(/\/(?:index\.html)?$/, '');
    return p.startsWith('/') ? `${basePrefix}${p}` : `${basePrefix}/${p}`;
  }

  function activateBoardView(tab, gview) {
    const tryClick = () => {
      const boardEl = document.getElementById('board');
      if (!boardEl || boardEl.classList.contains('hidden')) return false;
      if (tab) {
        const tabBtn = document.getElementById(`tabbtn-${tab}`);
        if (tabBtn && !tabBtn.classList.contains('hidden')) {
          tabBtn.click();
        }
      }
      if (gview) {
        const gvBtn = document.getElementById(`gview-${gview}`);
        if (gvBtn) {
          gvBtn.click();
        }
      }
      return true;
    };
    if (!tryClick()) {
      let attempts = 0;
      const iv = setInterval(() => {
        if (tryClick() || ++attempts > 30) clearInterval(iv);
      }, 120);
    }
  }

  window.addEventListener('message', (event) => {
    if (!isEmbedded || event.source !== window.parent) return;
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'dsh-swarm:rpc-response' && typeof msg.reqId === 'string') {
      const entry = pendingFetches.get(msg.reqId);
      if (!entry) return;
      clearTimeout(entry.timer);
      pendingFetches.delete(msg.reqId);
      const status = Number(msg.status) || 200;
      const contentType =
        typeof msg.contentType === 'string' ? msg.contentType : 'application/json; charset=utf-8';
      const bodyText = typeof msg.body === 'string' ? msg.body : JSON.stringify(msg.body ?? {});
      entry.resolve(
        new Response(bodyText, {
          status,
          headers: { 'Content-Type': contentType },
        }),
      );
      return;
    }

    if (msg.type === 'dsh-swarm:update') {
      let convChanged = false;
      if (typeof msg.conversationId === 'string' && msg.conversationId && msg.conversationId !== activeConversationId) {
        activeConversationId = msg.conversationId;
        convChanged = true;
      }
      if (msg.scheme === 'dark' || msg.scheme === 'light') {
        applyTheme(msg.scheme, msg.themeTokens);
      }
      if (convChanged && typeof window.__dshSwarmPollNow === 'function') {
        window.__dshSwarmPollNow();
      }
      return;
    }

    if (msg.type === 'dsh-swarm:navigate') {
      activateBoardView(msg.tab, msg.gview);
      return;
    }

    if (msg.type === 'dsh-swarm:refresh') {
      if (typeof window.__dshSwarmPollNow === 'function') {
        window.__dshSwarmPollNow();
      }
    }
  });

  window.sidecar = {
    get conversationId() {
      return activeConversationId;
    },
    frameEndpoint: '/swarm-ui/api/frame',
    async fetch(path, init) {
      // Fast native protocol fetch when served from /swarm-ui/ (both dsh web http:// and Electron dsh-app://app/swarm-ui/)
      if (isHostedUnderSwarmUi) {
        try {
          const directRes = await window.fetch(resolveSwarmUiUrl(path), init);
          if (directRes.ok) return directRes;
        } catch {
          // fall through to parent postMessage RPC bridge
        }
      }
      if (isEmbedded) {
        return rpcFetchViaParent(path);
      }
      return window.fetch(resolveSwarmUiUrl(path), init);
    },
    ui: {
      toggleConversation(convId) {
        if (!convId) return;
        if (isEmbedded) {
          window.parent.postMessage(
            {
              type: 'dsh-swarm:open-session',
              sessionId: String(convId),
            },
            '*',
          );
          return;
        }
        const next = new URL(window.location.href);
        next.searchParams.set('conversationId', String(convId));
        window.location.href = next.toString();
      },
      toggleAuxPane(opts) {
        if (isEmbedded && opts) {
          window.parent.postMessage(
            {
              type: 'dsh-swarm:open-aux',
              ...opts,
            },
            '*',
          );
        }
      },
    },
  };

  if (isEmbedded) {
    const padStyle = document.createElement('style');
    padStyle.textContent = '.header-row { padding-right: 78px; }';
    document.head.appendChild(padStyle);
  }

  const startTab = (initCfg && initCfg.initialTab) || urlParams.get('tab');
  const startGview = (initCfg && initCfg.initialGview) || urlParams.get('gview');
  if (startTab || startGview) {
    window.addEventListener('DOMContentLoaded', () => {
      activateBoardView(startTab, startGview);
    });
  }
})();
