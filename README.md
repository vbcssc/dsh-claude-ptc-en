# dsh-claude-pyptc-en

> **English** | [中文](#中文)

A **Claude Code agent preset** for [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness) that presents tools through **PTC** (programmatic tool calling).

The model calls exactly one tool, `run_code`. Every other tool — `read`, `write`, `edit`, `bash`, `glob`, `grep`, `code_search`, `python_run`, and the rest — is reached from inside the program:

```ts
await tools.bash({ command: 'pwd' })
```

## Why

A tool argument arrives as JSON inside the program, so quotes, `$` and backslashes are written **once**, in a string literal the model can read back. In native mode a shell command is escaped twice: once for the shell, once for the language. Either layer can go wrong, and when it does the failure is silent.

PTC also makes multi-step work one call: list, read, match, write — all in a single program, with the intermediate values in real variables instead of in the context window.

## What changes from `dsh-claude-preset`

| | `dsh-claude-preset` | this preset |
|---|---|---|
| Call surface | every tool, called natively | `run_code` only |
| Tool arguments | JSON schema, per call | JSON, inside the program |
| Tool catalog | one prompt section per tool | the SDK declaration (`tools:sdk`) |
| Tool descriptions | full Claude Code prose | **one collapsed JSDoc line per tool** |
| Compaction | Claude Code nine-section | same engine |
| Plan Mode | Claude Code structure | same |
| Tool set | all | all — PTC moves tools, it does not remove them |

### The description change matters

The PTC executor renders each description as one line:

```js
description.replace(/\s+/g, ' ')
```

So a multi-paragraph description — headings, numbered lists, worked examples — arrives as a single unreadable wall. This preset therefore carries short descriptions (one or two sentences, ≤400 characters) in `tool-descriptions.js`. The full prose stays in `dsh-claude-preset` for the native presets, where it renders as written.

Guidance about *which tool to use when* lives in `prompt-text.js`, not in the per-tool descriptions, because the prompt is not collapsed.

## Install

From the plugin panel: **Plugins → + Add plugin**, enter the repository URL. Or link it into a profile:

```sh
dsh plugin --profile desktop add link:D:/path/to/dsh-claude-pyptc-en
```

Then pick **Claude Code (PTC)** from the agent preset roster when starting a session. The profile must include `@deepseek-ai/dsh-base`, which provides the `ptcRuntime` service (`dsh-ptc-runtime-node`); without it the executor refuses to assemble.

## Two rows, not one

Selecting PTC is a **row** in the preset's plugin list, not a preset field — `@deepseek-ai/dsh-agent-preset` accepts only `id`/`name`/`description`/`order`/`plugins`.

Three rows matter:

- `tool-executor-ptc` — selects PTC. Every registered tool stays registered; only the call surface moves behind `run_code`.
- `claude-pyptc-lead` — states the calling convention at order −500, **before** the persona at 0. The Claude Code prompt names tools directly, and without this the model reads those names first, then gets `UNKNOWN_TOOL` when it calls one directly.
- `claude-pyptc-catalog` — puts the tool count and first names right after the executor's one-line "everything is reachable" sentence, closing the ~18k-character gap to the actual SDK catalog.

## Verify

```sh
npm run unit    # fake shadowCtx: 18 tools shadowed, descriptions short enough to survive
                # the JSDoc collapse, sections blanked except tool:write
```

## 中文

**Claude Code 智能体预设**，工具以 **PTC**（程序化工具调用）方式呈现。

模型只直接调用一个工具 `run_code`，其余每个工具 —— `read`、`write`、`edit`、`bash`、`glob`、`grep`、`code_search`、`python_run` 以及部署挂载的其余全部 —— 都在程序里以 `await tools.<名字>(参数)` 触达。

### 为什么

工具参数在程序里以 JSON 传入，引号、`$`、反斜杠只写一次，写在一段模型读得懂也读得回头的字符串字面量里。原生模式下一条 shell 命令要转义两次：一次给 shell、一次给语言。任一层出错都会静默改变实际跑的是什么。

PTC 还把多步操作并成一次调用：列目录、读文件、匹配、写回，全在一段程序里完成，中间值在真实的变量里，而不是在上下文窗口里。

### 与 `dsh-claude-preset` 的差别

| | `dsh-claude-preset` | 本预设 |
|---|---|---|
| 调用面 | 每个工具，原生调用 | 只有 `run_code` |
| 工具参数 | 每次调用走 JSON schema | 程序内 JSON |
| 工具目录 | 每个工具一段提示词 | SDK 声明（`tools:sdk`） |
| 工具描述 | Claude Code 完整原文 | **每个工具压成一行 JSDoc** |
| 压缩 | Claude Code 九段式 | 同一引擎 |
| Plan Mode | Claude Code 结构 | 同 |
| 工具集 | 全部 | 全部 —— PTC 只是搬走工具，不删除 |

### 描述为什么必须改短

PTC 执行器把每条描述压成一行：

```js
description.replace(/\s+/g, ' ')
```

所以多段式描述（标题、编号列表、示例）会变成一整段挤在一起的文字，读不动。本预设因此在 `tool-descriptions.js` 里放短描述（一到两句，≤400 字符）。完整原文留在 `dsh-claude-preset`，给原生预设用 —— 那里按原样渲染。

「什么时候用哪个工具」这类指引写在 `prompt-text.js`，不写进逐工具描述，因为提示词不会被压缩。

### 安装

插件面板 → **插件** → **+ 添加插件**，填仓库地址即可。或链进 profile：

```sh
dsh plugin --profile desktop add link:D:/path/to/dsh-claude-pyptc-en
```

新建会话时在预设列表里选 **Claude Code (PTC)**。profile 必须包含 `@deepseek-ai/dsh-base`，它提供 `ptcRuntime` 服务（`dsh-ptc-runtime-node`）；缺了这个服务，执行器会拒绝装配。

### 三个关键行

选 PTC 靠的是预设插件列表里的**一行**，不是预设字段 —— `@deepseek-ai/dsh-agent-preset` 只接受 `id`/`name`/`description`/`order`/`plugins`。

- `tool-executor-ptc` —— 选中 PTC。所有已注册工具都还在，只是调用面移到 `run_code` 后面。
- `claude-pyptc-lead` —— 在 order −500 处陈述调用约定，**在 persona（order 0）之前**。Claude Code 提示词直接点名工具，没有这一段，模型会先读到那些名字，然后直接调用、拿到 `UNKNOWN_TOOL`。
- `claude-pyptc-catalog` —— 把工具数量与前几个名字放在执行器那句「所有工具都能触达」之后，填上到真正 SDK 目录之间约 1.8 万字符的间隙。

### 验证

```sh
npm run unit
```
