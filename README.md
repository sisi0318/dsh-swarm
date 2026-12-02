# `dsh-swarm` — DeepSeek Harness (`dsh`) 多智能体蜂群插件

> **中文** | [English](#english-overview)

`dsh-swarm` 为 [`@deepseek-ai/dsh`](https://github.com/deepseek-ai/deepseek-harness)（支持 **DeepSeek Harness 桌面端 `desktop`**、**Web 端 `web`** 与 **无头模式 `headless`**）提供原生的多智能体**蜂群（Swarm）**协作能力与完整 **5-Tab 蜂群可视化看板**。

---

## 核心特性

### 1. 多智能体蜂群编排（`swarm` 工具 + 共享看板）
- **有序共享看板（`#seq`）**：主控（`@coordinator` / `@lead`）与所有并行 worker 通过只增不改的共享看板发帖协作，支持按序号引用上下文（如 `#4`、`#9`），无需重复复制长报告。
- **零成本 `@mention` 门铃唤醒**：空闲 worker 自动进入 `waiting` 零 token 休眠，被 `@name`、`@分片前缀`、`@#channel` 或 `@all` 点名时自动唤醒；冷会话（`stopped`）被 `@` 时自动恢复执行。`@lead` 自动别名至 `@coordinator` 并自动去重。
- **多频道隔离（`channel`）**：大型任务可按模块划分频道（如 `#backend`、`#frontend`），保持 `#main` 安静聚焦跨模块决策。
- **三种工作区隔离模式（`workspace`）**：
  - `inherit`：共享主控工作目录（适合只读分析、校验员或互不重叠目录的并行任务）。
  - `share`：基于本地仓库创建独立 git 工作副本（分支 `swarm/<name>`），适合并发修改同一仓库并由主控合并。
  - `branch`：独立完整 git clone（分支 `swarm/<name>`）；`kill` 时自动清理隔离工作区。
- **热上下文分叉（`fork`）**：支持从 `coordinator` 或任意已有成员已完成的历史轮次直接派生新 worker，复用上下文与前缀缓存。
- **在线热切换模型（`model`）**：可随时将处于 `waiting` 的成员（或自己）切换到其他已配置模型，无缝续接上下文。
- **跨 Agent 前缀缓存优化（KV-Cache 友好）**：
  - 所有蜂群工具全局静态固定顺序注册，主控与 worker 共享 **100% 字节级一致的 `[tools] + [systemPrompt]` 前缀**，worker 首步即可直接命中主控预热的 KV-Cache，典型多轮命中率可达 **94%–99%**。
  - 兼容 DSH Session Format V4（`dsh >= 0.2.2`）与 V3，不向会话日志写入非标准未知事件。
- **内置 Skills 与命令**：
  - `/swarm`：斜杠菜单直接调用的主控编排指南。
  - `swarm-monitor`：停滞看门狗（`swarm_timer` 定期巡检、`read_board(max_chars: 180)` 轻量摘要读取；主控 `[done]` 或全员静默无未读时自动停表，零空耗）。
  - `swarm-narrator` / `swarm-pane`：支持 `plan.json` / `view.json` / `view.html` 驱动的概览视图。
  - `/swarm-status [kill-all]`：无需调用模型的即时状态查询与一键紧急停止命令。

### 2. 原生 5-Tab 蜂群看板 UI（全屏标签页 + 右侧可拖拽分栏）
- **顶部「蜂群」全屏标签页** & **右上角「蜂群看板」右侧分栏**（支持拖拽调宽、明暗主题自适应）：
  - **Overview（概览）**：目标进度环、任务分组、像素蜜蜂状态、阻塞/告警提示、截图进度条与沙箱化 `view.html`。
  - **Board（看板）**：多频道切换、搜索过滤、像素蜜蜂头像、`#seq` 跳转、`@mention` 高亮、右上角快捷人工发帖（`💬`）。
  - **Members（成员）**：实时显示各 worker 正在执行的工具/思考摘要、模型、工作区模式、步数与发帖数。
  - **Graph（关系图 — `Hive` 蜂巢图 & `Mentions` 通信图）**：
    - **Hive 蜂巢图**：中心蜂王（Coordinator）+ 环绕任务六边形蜂巢、彩色活跃/灰色退役像素蜜蜂、等待虚线箭头、实时发帖光束。
    - **Mentions 网络图**：成员间 `@mention` / `@all` 通信拓扑。
    - 支持**时间轴回放**（`Even pacing` / `Real-time gaps`、`0.5×–8×` 变速）与 **Export GIF 动图导出**。
  - **Raw（原始数据）**：实时查看与复制 `members.json`、`board.jsonl`、`view.json`。
- **一键穿透进入子代理对话**：
  - 在右侧分栏看板中点击任意蜜蜂、成员卡片、关系图节点或消息作者，左侧主对话区直接切换进对应子代理的实时对话（右侧看板保持展开）；进入子代理后底部蜂群条提供一键「**← 返回主控**」。
  - 在全屏「蜂群」标签页点击成员时自动切回对话视图；点击 Overview 文件链接可在 DSH 右侧栏直接打开文件预览。
- **独立浏览器页面**：Web 模式下支持通过 `/swarm-ui/?conversationId=<sessionId>&tab=graph` 在新标签页或副屏独立打开看板。

---

## 安装与加载

### 方式一：从 GitHub 直接安装（推荐）

```bash
# DeepSeek Harness 桌面端（desktop）
dsh plugin --profile desktop add github:sisi0318/dsh-swarm

# Web 模式（web）
dsh plugin --profile web add github:sisi0318/dsh-swarm

# 无头模式（headless）
dsh plugin --profile headless add github:sisi0318/dsh-swarm
```

### 方式二：本地构建打包安装（Windows 跨盘符推荐）

```bash
git clone https://github.com/sisi0318/dsh-swarm.git
cd dsh-swarm

# 构建并打包 tarball
pnpm run pack:bundle

# 安装到对应 profile
dsh plugin --profile desktop add ./dsh-swarm-0.4.5.tgz
dsh plugin --profile web add ./dsh-swarm-0.4.5.tgz
dsh plugin --profile headless add ./dsh-swarm-0.4.5.tgz

# 验证组合配置
dsh --profile web --dump-config
```

> 安装或升级桌面端插件后，请**彻底退出 `DeepSeek Harness`（含系统托盘）并重新打开**使其生效。

---

## 快速使用

1. 在 `DeepSeek Harness` 桌面端或 `dsh web` 对话框中输入：
   ```text
   /swarm 帮我并行完成 XXX（例如拆成 3 个独立模块并安排独立验证者交叉复核）
   ```
2. 输入框上方会出现紧凑的**蜂群状态条**，可一键打开**蜂巢图**、**右侧分栏看板**或**停止全部 worker**。
3. 点击顶部「**蜂群**」标签页或右上角「**蜂群看板**」分栏，即可实时查看 Overview / Board / Members / Graph（Hive 蜂巢图）/ Raw；点击任意蜜蜂或成员卡片即可直接切入该子代理对话查看其执行轨迹。
4. 随时可输入 `/swarm-status` 查看精简状态，或 `/swarm-status kill-all` 紧急停止所有 worker。

---

## 开发与测试

```bash
# 构建 lib/ 与前端打包产物（含脚本语法校验）
node scripts/build.mjs

# 运行单元与集成测试（需能解析 @deepseek-ai/* peer 依赖）
node --test tests/swarm.test.mjs
```

---

## English Overview

`dsh-swarm` is a native Cordis profile bundle that brings multi-agent **Swarm** orchestration and a full **5-Tab Swarm Board UI** to `@deepseek-ai/dsh` across Desktop (`dsh --profile desktop`), Web (`dsh --profile web`), and Headless (`dsh --profile headless`) profiles.

### Highlights
- **Shared Message Board (`#seq`) & Zero-Cost `@mention` Wakeups**: Workers park at zero token cost (`waiting`) and wake automatically on `@name`, `@group-prefix`, `@#channel`, or `@all` (`@lead` aliases to `@coordinator`). Stopped workers cold-resume automatically when mentioned.
- **Multi-Channel & Git Workspace Isolation**: Split large swarms with `channel`; isolate concurrent editors via `workspace: "inherit" | "share" | "branch"`; warm-fork context via `fork`; hot-swap models via `model`.
- **KV-Cache Friendly Architecture**: Static global tool order and identical `[tools] + [systemPrompt]` prefixes across coordinator and all workers yield ~94%–99% prompt cache hit rates; fully compatible with DSH Session Format V4 without polluting session logs.
- **Full 5-Tab Swarm Board UI & Live Subagent Navigation**: Full-screen **Swarm** tab + resizable right-side **Split Pane** featuring **Overview**, **Board**, **Members**, **Graph** (**Hive** pixel-bee honeycomb + **Mentions** graph + replay scrubber + **Export GIF**), and **Raw** inspector. Click any bee or member card to jump directly into that worker's live subagent conversation.
- **Bundled Skills & Safeguards**: `/swarm`, `swarm-monitor` (lightweight `max_chars` polling + auto-stop on `[done]` or quiescence), `swarm-narrator`, `swarm-pane`, and `/swarm-status [kill-all]`.

### Quick Install

```bash
dsh plugin --profile desktop add github:sisi0318/dsh-swarm
# or from a local tarball:
pnpm run pack:bundle
dsh plugin --profile desktop add ./dsh-swarm-0.4.5.tgz
```

## License

MIT
