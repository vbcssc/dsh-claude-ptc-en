# dsh-claude-pyptc-en

> **English** | [中文](#中文)

A **Claude Code agent preset** for [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness) with a **Python-only tool face**.

There is no `read`, no `write`, no `edit`, no `bash`, no `glob` and no `grep`. Every file operation, every shell command and every search happens inside a program passed to `python_run`.

---

## Why

A bash command reaches its target only after passing through a shell. That is one extra escaping layer, and it fails quietly: quotes, `$` and backslashes are rewritten on the way, the command usually comes back without an `[exit code: N]`, and what you get is a syntax error that points at code that was never wrong.

Taking the shell away leaves exactly one escaping layer. `python_run` takes its source as a JSON string, so the program reaches the interpreter byte for byte, and `subprocess.run` reports the exit code as data you have to print.

It also settles the search question by construction: with no `grep` and no `glob` in the tool list, `code_search` is the only route to a symbol, and `pathlib` is the only route to a filename.

## What changes from `dsh-claude-preset`

| | `dsh-claude-preset` | this preset |
|---|---|---|
| System prompt | Claude Code's, English | same text, with the tool references rewritten |
| `read` / `write` / `edit` | present | **absent** — `tool-fs` runs with all three off |
| `bash` | present | **absent** — row mounted `disabled: true` |
| `glob` / `grep` | absent | absent |
| `python_run` | present | present, rewritten to be the only entry point |
| Compaction | Claude Code nine-section | same engine |
| Plan Mode | Claude Code structure | same |
| Tool descriptions | 12 shadowed | 13 shadowed, none for the removed tools |

`read_image` stays: it is the one operation Python cannot do here, since the image bytes live in the harness attachment store.

## Install

From the plugin panel: **Plugins → + Add plugin**, enter the repository URL. Or link it into a profile:

```sh
dsh plugin --profile desktop add link:D:/path/to/dsh-claude-pyptc-en
```

Then pick **Claude Code (Python only)** from the agent preset roster when starting a session.

## What the model actually sees

Tool descriptions are replaced on each agent's child scope (`agent.ctx.tools.register`), not in the preset scope, because every plugin inside `preset-claude-pyptc` shares one layer and a duplicate registration there throws a collision error.

`SHADOWED_PROMPT_SECTIONS` covers only `tool:python_run`, `tool:web_fetch` and `tool:web_search`. The other `tool:*` sections are absent on purpose: the plugins that register `tool:read`, `tool:write`, `tool:edit`, `tool:bash` and `tool:pwsh` are either disabled or configured off in this composition, so there is no section to shadow.

`write` needs one note. `dsh-write-eol` is a profile-wide bundle that wraps `write` in every agent scope to preserve line endings — a registration `tools.restrict()` cannot reach, because it lives in the agent scope rather than the global one. It installs only when the agent can already see a base `write`, so setting `write: false` on `tool-fs` is what actually removes the tool, and the wrapper declines to re-add it.

## Verify

```sh
npm run unit    # fake shadowCtx: proves the 13 descriptions register, the removed tools are gone,
                # and python_run carries the subprocess / exit-code / git guidance
```

## 中文

**Claude Code 智能体预设**，工具面只留 Python。

没有 `read`、没有 `write`、没有 `edit`、没有 `bash`、没有 `glob`、没有 `grep`。所有文件操作、所有 shell 命令、所有搜索，都在传给 `python_run` 的程序里完成。

### 为什么

bash 命令要到执行目标跟前，必须先过一层 shell。多出来的这一层转义会安静地出错：引号、`$`、反斜杠在途中被改写，命令返回时常常没有 `[exit code: N]`，最后拿到一个语法错误，指向一段本来就不错的代码。

把 shell 拿掉，只剩一层转义。`python_run` 的源码以 JSON 字符串传入，字节原样到达解释器；`subprocess.run` 把退出码作为数据交回，你不打印就看不到。

搜索这件事也一并定型了：工具表里没有 `grep`、没有 `glob`，`code_search` 就是找符号的唯一路径，`pathlib` 就是按文件名找文件的唯一路径。

### 与 `dsh-claude-preset` 的差别

| | `dsh-claude-preset` | 本预设 |
|---|---|---|
| 系统提示词 | Claude Code 英文原文 | 同一份，工具引用已改写 |
| `read` / `write` / `edit` | 有 | **无**，`tool-fs` 三项全关 |
| `bash` | 有 | **无**，该行 `disabled: true` |
| `glob` / `grep` | 无 | 无 |
| `python_run` | 有 | 有，改写为唯一入口 |
| 压缩 | Claude Code 九段式 | 同一引擎 |
| Plan Mode | Claude Code 结构 | 同 |
| 工具描述 | 12 个 | 13 个，被移除的工具不再有条目 |

`read_image` 保留：图片字节在 harness 的 attachment store 里，这是 Python 在这台机器上做不到的一件事。

### 安装

插件面板 → **插件** → **+ 添加插件**，填仓库地址即可。或链进 profile：

```sh
dsh plugin --profile desktop add link:D:/path/to/dsh-claude-pyptc-en
```

新建会话时在预设列表里选 **Claude Code (Python only)**。

### 验证

```sh
npm run unit
```
