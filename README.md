# dsh-claude-ptc-en

> **English** | [中文](#中文)

A **Claude Code agent preset** for [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness) that presents tools through **PTC** (programmatic tool calling).

The model calls exactly one tool, `run_code`. Every other tool — `read_full`, `write_file`, `edit`, `msys_bash`, `glob`, `grep`, `code_search`, and the rest — is reached from inside the program:

```ts
await tools.msys_bash({ command: 'pwd' })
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
| Compaction | Claude Code nine-section | `dsh-live-compact` (mounted in the isolated compaction group; threshold, headroom, retention and local-cut settings come from its settings panel) |
| Plan Mode | Claude Code structure | same |
| Tool set | all | all except the four this preset removes — see below |
| Shell | `bash`, a fresh process per call | `msys_bash`, one persistent shell per session |

## The shell

`msys_bash` is the only shell here, and it is **persistent**: the working directory, exported variables and shell functions survive between calls. `cd` once and later calls continue there; `export` once and the value is still set. This is the opposite of the fresh-process shell the sibling preset mounts, so the habit that survives it — repeating `cd` and re-exporting on every call — still works but earns nothing.

Three consequences are stated in the prompt because none is guessable from the signature:

- A background job started with `run_in_background` runs in its own process and does **not** inherit the persistent shell's directory or variables.
- A call that times out stops the shell; the next call starts a fresh one and the directory is back at the session workspace.
- An `exit` anywhere in the command ends the persistent shell as well — it is not an early return — and the next call again starts fresh. An explicit `workdir` argument runs `cd` in that same shell, so it moves the directory for later calls too.

Because an exit and a timeout both reset the directory without an error of their own, the prompt tells the model to prefer absolute paths over a directory another call established, and to redirect a long command's output to a file itself because a truncated result keeps only its tail. It also warns that a shell interpreter on PATH is still an escape through the quoting layer: a quoted heredoc delimiter (`<<'EOF'`) writes bytes unchanged, but an unquoted `<<EOF` expands `$` and runs backticks, and the line array remains the route of choice for authoring a file.

`bash` is disabled rather than merely unused. Two shells side by side split the model's habits, and the one fact worth learning here is false for the other. `python_run` is likewise absent: under PTC the program is TypeScript, and a mounted interpreter is a standing suggestion that the real language is Python.

`msys_bash` is mounted at the profile root by the separate `@linxin666/dsh-msys-bash` bundle, not by this preset. The preset reaches it through the shadow layer, which rewrites its description and its parameter descriptions to Claude style; without that bundle the preset has no shell at all.

## File reading and writing

`read` and `write` are disabled in this preset's `tool-fs` row (`read: false`, `write: false`). File reading goes through `read_full`, mounted at the profile root by the separate `dsh-read-full` bundle: each call takes one `path` and an optional `page`. Call it once per file (or page) inside the program rather than expecting one call to carry several files; the description and prompt both say so. Omitting `page` reads page 1 only, not the whole file; pages run from 1 through `totalPages` and are read in ascending order; an out-of-range page returns `ok: false` with reason `page_out_of_range` and `page` / `totalPages` / `fileLines` rather than being clamped. A file that fits one page comes back in full; a larger file is split on line boundaries and returned one page at a time, with `page` / `totalPages` / `fileLines` / `pageLines` and its line range in the result and a warning naming the next page. An unreadable path returns `ok: false` with its reason instead of throwing.

File writing goes through `write_file`, mounted by this preset: one file per call, and content is an array of lines, so a backtick or `${` inside a line is ordinary text. Relative paths resolve against the Session's current working directory (`workingDirectory.ensure`), matching `write` and `edit`. `edit` stays enabled for a targeted change to an existing file. With `write` absent, the profile-wide `dsh-write-eol` wrapper finds no base `write` to shadow and does not re-add one.

### The description change matters

The PTC executor renders each description as one line:

```js
description.replace(/\s+/g, ' ')
```

So a multi-paragraph description — headings, numbered lists, worked examples — arrives as a single unreadable wall. This preset therefore carries short descriptions (one or two sentences, ≤400 characters) in `tool-descriptions.js`. The full prose stays in `dsh-claude-preset` for the native presets, where it renders as written.

Guidance about *which tool to use when* lives in `prompt-text.js`, not in the per-tool descriptions, because the prompt is not collapsed.

Under a PTC root `ctx.tools.get()` resolves only `run_code`, so the shadow engine reads base definitions from the PTC registry's bindings instead; `claude-ptc-catalog` exposes its registry to the shadow row through an isolated service in the same preset.

## Install

From the plugin panel: **Plugins → + Add plugin**, enter the repository URL. Or link it into a profile:

```sh
dsh plugin --profile desktop add link:D:/path/to/dsh-claude-ptc-en
```

Then pick **Claude Code (PTC)** from the agent preset roster when starting a session. The profile must include `@deepseek-ai/dsh-base`, which provides the `ptcRuntime` service (`dsh-ptc-runtime-node`); without it the executor refuses to assemble.

## Two rows, not one

Selecting PTC is a **row** in the preset's plugin list, not a preset field — `@deepseek-ai/dsh-agent-preset` accepts only `id`/`name`/`description`/`order`/`plugins`.

Three rows matter:

- `tool-executor-ptc` — selects PTC. Every registered tool stays registered; only the call surface moves behind `run_code`.
- `claude-ptc-lead` — states the calling convention at order −500, **before** the persona at 0. The Claude Code prompt names tools directly, and without this the model reads those names first, then gets `UNKNOWN_TOOL` when it calls one directly.
- `claude-ptc-catalog` — puts the tool count and first names right after the executor's one-line "everything is reachable" sentence, closing the ~18k-character gap to the actual SDK catalog.

## Verify

```sh
npm run unit    # fake shadowCtx: 18 tools shadowed, descriptions short enough to survive
                # the JSDoc collapse, sections blanked
```

## 中文

**Claude Code 智能体预设**，工具以 **PTC**（程序化工具调用）方式呈现。

模型只直接调用一个工具 `run_code`，其余每个工具 —— `read_full`、`write_file`、`edit`、`msys_bash`、`glob`、`grep`、`code_search` 以及部署挂载的其余全部 —— 都在程序里以 `await tools.<名字>(参数)` 触达。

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
| 压缩 | Claude Code 九段式 | `dsh-live-compact`（挂在隔离的压缩组内；阈值、预留空间、保留量与小切参数由它的设置面板控制） |
| Plan Mode | Claude Code 结构 | 同 |
| 工具集 | 全部 | 除本预设移除的那四个之外全部 —— 见下 |
| shell | `bash`，每次调用一个新进程 | `msys_bash`，每个会话一个持久 shell |

## shell

`msys_bash` 是这里唯一的 shell，而且它是**持久**的：工作目录、导出的变量、shell 函数在多次调用之间保留。`cd` 一次，后面的调用就停在那儿；`export` 一次，值还在。这与兄弟预设挂的那个每次新进程的 shell 正好相反，所以从那边带过来的习惯 —— 每次调用都重复 `cd`、重新导出 —— 仍然能用，但什么也换不到。

有三条后果写在提示词里，因为光看签名推不出来：

- 用 `run_in_background` 起的后台任务跑在自己的进程里，**不继承**持久 shell 的目录和变量。
- 超时的调用会停掉 shell，下一次调用重新起一个，目录回到会话工作区。
- 命令里出现 `exit` 同样会结束持久 shell —— 它不是提前返回 —— 下一次调用又从新的开始。显式传 `workdir` 是在这个 shell 里跑一次 `cd`，所以后续调用的目录也跟着变。

因为 exit 和超时都会重置目录且本身不报错，提示词让模型跨调用优先用绝对路径，而不是依赖上一次调用留下的目录；长输出需要全文时自己重定向到文件，因为被截断的结果只保留尾部。提示词也提醒 PATH 上的 shell 解释器仍是一条要再过一遍引号层的路：带引号的 heredoc 定界符（`<<'EOF'`）原样写入字节，不带引号的 `<<EOF` 会展开 `$` 并执行反引号里的命令，写文件仍优先用行数组。

`bash` 是**禁用**，不是留着不用。两个 shell 并排放会分裂模型的习惯，而这里唯一值得学会的那条事实对另一个恰好不成立。`python_run` 同样不在：PTC 下程序是 TypeScript，挂一个解释器本身就是「真正的语言是 Python」的持续暗示。

`msys_bash` 由独立的 `@linxin666/dsh-msys-bash` bundle 挂在 profile 根层，不是本预设挂的。预设通过 shadow 层够到它，把工具描述和参数描述改写成 Claude 风格；那个 bundle 不在的话，这个预设没有任何 shell。

## 文件读写

本预设的 `tool-fs` 行禁用了 `read` 和 `write`（`read: false`、`write: false`）。读文件走 `read_full`，由独立的 `dsh-read-full` bundle 挂在 profile 根层：每次调用传一个 `path` 和可选 `page`；需要读多个文件或翻页时，在程序里对每个文件/页各调用一次，不要让一次调用带多个路径；工具描述和提示词都明确写了这一点。省略 `page` 只读第 1 页，不是整份文件；页码从 1 到 `totalPages`，按升序读取；超出范围的页不会被钳制，而是返回 `ok: false`、`reason` 为 `page_out_of_range`，并带 `page` / `totalPages` / `fileLines`。不超过一页的文件整份返回；更大的文件按行边界分页，一次返回一页，结果里带 `page`、`totalPages`、`fileLines`、`pageLines` 和行区间，warning 里说明下一页怎么取。读不到的路径返回 `ok: false` 和原因，不抛错。

写文件走 `write_file`，由本预设挂载：每次调用写一个文件，内容按行数组传入，所以一行里的反引号或 `${` 都是普通文本。相对路径按会话当前工作目录解析（`workingDirectory.ensure`），与 `write`、`edit` 一致。`edit` 仍然保留，用于对既有文件做定点修改。`write` 不在时，profile 级的 `dsh-write-eol` 包装找不到可覆盖的 `write`，不会把它重新加回来。

### 描述为什么必须改短

PTC 执行器把每条描述压成一行：

```js
description.replace(/\s+/g, ' ')
```

所以多段式描述（标题、编号列表、示例）会变成一整段挤在一起的文字，读不动。本预设因此在 `tool-descriptions.js` 里放短描述（一到两句，≤400 字符）。完整原文留在 `dsh-claude-preset`，给原生预设用 —— 那里按原样渲染。

「什么时候用哪个工具」这类指引写在 `prompt-text.js`，不写进逐工具描述，因为提示词不会被压缩。

选中 PTC root 后 `ctx.tools.get()` 只解析出 `run_code`，所以 shadow 引擎改为从 PTC registry 的 bindings 读取基础定义；`claude-ptc-catalog` 通过同一预设内的隔离服务把 registry 暴露给 shadow 行。

### 安装

插件面板 → **插件** → **+ 添加插件**，填仓库地址即可。或链进 profile：

```sh
dsh plugin --profile desktop add link:D:/path/to/dsh-claude-ptc-en
```

新建会话时在预设列表里选 **Claude Code (PTC)**。profile 必须包含 `@deepseek-ai/dsh-base`，它提供 `ptcRuntime` 服务（`dsh-ptc-runtime-node`）；缺了这个服务，执行器会拒绝装配。

### 三个关键行

选 PTC 靠的是预设插件列表里的**一行**，不是预设字段 —— `@deepseek-ai/dsh-agent-preset` 只接受 `id`/`name`/`description`/`order`/`plugins`。

- `tool-executor-ptc` —— 选中 PTC。所有已注册工具都还在，只是调用面移到 `run_code` 后面。
- `claude-ptc-lead` —— 在 order −500 处陈述调用约定，**在 persona（order 0）之前**。Claude Code 提示词直接点名工具，没有这一段，模型会先读到那些名字，然后直接调用、拿到 `UNKNOWN_TOOL`。
- `claude-ptc-catalog` —— 把工具数量与前几个名字放在执行器那句「所有工具都能触达」之后，填上到真正 SDK 目录之间约 1.8 万字符的间隙。

### 验证

```sh
npm run unit
```
