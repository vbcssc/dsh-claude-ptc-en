/**
 * Concise tool descriptions for the PTC preset.
 *
 * These presets present tools through `run_code`, and the executor renders each
 * description as ONE collapsed JSDoc line above its SDK binding:
 * `description.replace(/\s+/g, ' ')`. A multi-paragraph description therefore
 * arrives as a single unreadable wall — the structure that made it useful in
 * native mode (headings, numbered lists, worked examples) is exactly what the
 * collapse destroys.
 *
 * So each entry here is one or two sentences: what the tool is for, and the one
 * mistake worth preventing. The full Claude Code prose stays in
 * `dsh-claude-preset` for the native presets, where it renders as written.
 *
 * Guidance about *when to use which tool* belongs in the prompt
 * (`prompt-text.js`), not here — the prompt is not collapsed.
 *
 * Each builder keeps the `(baseDef) => string` shape so the shadow engine and
 * the subagent route suffix keep working unchanged.
 * @module dsh-claude-ptc-en/tool-descriptions
 */

/** Preserve trailing route/model-selection sentences appended by `dsh-tool-subagent`. */
function extractSubagentRouteSuffix(baseDescription) {
  if (typeof baseDescription !== 'string') return '';
  const marker = ' Omit `provider`,';
  const idx = baseDescription.indexOf(marker);
  return idx >= 0 ? '\n\n' + baseDescription.slice(idx + 1).trim() : '';
}

const READ_DESCRIPTION = 'Read a UTF-8 text file and return its contents with line numbers. Use `offset` and `limit` for a slice of a large file; reading a directory fails — use `glob` to list one.';

const WRITE_DESCRIPTION = 'Write a UTF-8 text file, overwriting any existing file. Prefer `edit` for a change to an existing file, and read the file first if you are not certain of its current contents.';

const EDIT_DESCRIPTION = 'Replace an exact string in an existing UTF-8 file. The `old_string` must match byte for byte including indentation and must be unique unless `replace_all` is set — a silent zero-match replace is the failure this tool exists to catch.';

const GLOB_DESCRIPTION = 'Find files by name pattern, recursively. Use it to enumerate a directory tree or locate files by extension; use `grep` to search file contents and `code_search` to search code.';

const GREP_DESCRIPTION = 'Search file contents with a ripgrep pattern and return matching lines. For finding a symbol definition, a call site, or a whole implementation body, use `code_search` instead — it returns the enclosing function with real line numbers.';

const CODE_SEARCH_DESCRIPTION = 'Search code and return the WHOLE enclosing function, method or class around each match, with real line numbers. Use it for any question about where a symbol, mechanism or string lives; `view: "overview"` lists symbols per file when you do not yet know which file owns the behavior.';


const BASH_DESCRIPTION = 'Run a bash command (`bash -c`) and return its stdout/stderr. Each call is a fresh shell — pass `workdir` instead of `cd`. Check the `[exit code: N]` marker on every result.';

const WIN_BASH_DESCRIPTION = "Run a command in this session's persistent bash shell, the only shell here, and return stdout, stderr and exitCode. Not a fresh process: the working directory, exported variables and functions persist across calls, so `cd` and `export` stay in effect. Long output keeps its TAIL. `run_in_background` detaches a long command and returns a job id. Runs only in a danger-full-access session.";

/**
 * Claude-style parameter prose for `win_bash`.
 *
 * The persistence note belongs on `command`, not only on the tool description:
 * that is the parameter a model fills first, and the habit carried over from a
 * fresh-process shell — repeating `cd` and re-exporting variables on every call —
 * is harmless there and merely redundant here. `workdir` and the two optional
 * parameters are spread from the live schema so a deployment that omits
 * `run_in_background` (no job registry) keeps it absent.
 * @param baseDef - the registered tool definition carrying `parameters`.
 * @returns the description and the parameter schema with rewritten descriptions.
 */
function buildWinBashDescription(baseDef) {
  const properties = baseDef?.parameters?.properties ?? {};
  const withDescription = (name, description) => properties[name] === undefined
    ? {}
    : { [name]: { ...properties[name], description } };
  return {
    description: WIN_BASH_DESCRIPTION,
    parameters: {
      ...baseDef?.parameters,
      properties: {
        ...properties,
        ...withDescription('command', 'The bash command. Any number of lines; the working directory, exported variables and functions from earlier calls are still in effect, so do not repeat setup that already ran.'),
        ...withDescription('workdir', "Working directory for this command. The shell runs `cd` into it before the command, so later calls stay there too — pass it only when you mean to move the session. Omit it to keep the shell's current directory, which starts at the session workspace."),
        ...withDescription('timeoutMs', 'Wall-clock limit for this command in milliseconds. On expiry the shell is stopped and the next call starts a fresh one, losing the directory and variables from this session.'),
        ...withDescription('run_in_background', 'Run in a separate process and return a job id at once; collect it with `job_output` and stop it with `job_kill`. No timeout applies and the persistent shell is not used, so this call cannot rely on state left by earlier ones.'),
      },
    },
  };
}

const TODO_WRITE_DESCRIPTION = 'Create and update a structured task list for this session; it is rendered to the user as the working plan. Send the complete list each call — it replaces the previous one.';

const ASK_USER_QUESTION_DESCRIPTION = 'Ask the user a concise question when you need a confirmation, a choice, or information only they have. Offer the options you would pick between, and do not use it to ask for permission you could grant yourself.';

const WEB_FETCH_DESCRIPTION = 'Fetch one HTTP(S) URL and return it decoded to text or markdown. Doubles as a read-only operation: it changes nothing, but a very large response may be truncated.';

const WEB_SEARCH_DESCRIPTION = 'Search the web for information beyond training knowledge. Accepts one or more `queries` whose results are merged, and returns a summary plus source URLs — cite them when you answer from it.';

const SUBAGENT_DESCRIPTION = 'Launch an independently managed fresh subagent that remembers nothing of this conversation, and return its name immediately. Give it a self-contained prompt: it cannot see what you have already learned.';

const SUBAGENT_FORK_DESCRIPTION = 'Fork yourself into a subagent that inherits every completed turn of this conversation (it does not see the in-flight turn) and shares the prompt cache. Use it when the finding matters but the intermediate output does not.';

const OCD_FLASH_DESCRIPTION = 'Flash an ELF into the target over the debug probe and leave the board in a known state in one OpenOCD session: init, reset, halt, program with verify, then run. Returns whether verification really passed, not merely the absence of an error line.';

const OCD_READ_DESCRIPTION = 'Read target memory by symbol name or address in one OpenOCD session. Symbols resolve from the ELF, so you never look addresses up by hand. Use `samples` above 1 to watch a counter advance — two separate one-shot reads never let the core run between them.';

const OCD_RESET_DESCRIPTION = 'Reset or halt the target and report the state it ended in. All modes are idempotent, so you never need to know the current state first. A halted board looks exactly like a dead one: no ping, no UART.';

const OCD_SESSION_DESCRIPTION = 'Keep one OpenOCD process alive across calls so core state survives. This is the tool for a halt / read / resume / halt loop. The probe is exclusive while a session is open, so close it when done.';

const OCD_RAW_DESCRIPTION = 'Run arbitrary OpenOCD commands in one session, for anything the fixed tools do not cover. Prefer `ocd_flash` / `ocd_read` / `ocd_reset` when they fit: they parse output and cannot get the syntax wrong.';

const READ_FULL_DESCRIPTION = 'Read one or more UTF-8 text files in full, with no line, byte or line-length cap. Use it when you already know you need whole files; `read` returns one bounded window, so reach for `read` for a bounded look and for `code_search` to locate something first. A path that cannot be read is reported and the other files still come back.';

/**
 * Claude-style parameter prose for `read_full`.
 *
 * Spreads the incoming entry so `type`, `items` and any keyword the plugin
 * declared survive; only the description changes. A parameter the live schema
 * does not declare is left out rather than invented.
 * @param baseDef - the registered tool definition carrying `parameters`.
 * @returns the description and the parameter schema with rewritten descriptions.
 */
function buildReadFullDescription(baseDef) {
  const properties = baseDef?.parameters?.properties ?? {};
  const withDescription = (name, description) => properties[name] === undefined
    ? {}
    : { [name]: { ...properties[name], description } };
  return {
    description: READ_FULL_DESCRIPTION,
    parameters: {
      ...baseDef?.parameters,
      properties: {
        ...properties,
        ...withDescription('paths', 'The files to read in full: absolute, or relative to the session workspace.'),
        ...withDescription('line_numbers', 'Prefix each line with its 1-based number. Only when you need numbers to cite; it costs bytes on a full read.'),
        ...withDescription('max_total_bytes', 'Byte cap for this call. A file that no longer fits is skipped, never truncated.'),
      },
    },
  };
}

/**
 * Map of DeepSeek Harness tool name -> description builder returning the
 * adapted description string, or a `{ description, parameters }` partial
 * definition when the parameter prose is rewritten too.
 *
 * `baseDef` is the definition the preset scope already holds; it is `undefined`
 * when the composition does not mount that tool, and the shadow engine skips
 * those entries silently.
 */
export const TOOL_DESCRIPTION_BUILDERS = Object.freeze({
  read: () => READ_DESCRIPTION,
  read_full: buildReadFullDescription,
  write: () => WRITE_DESCRIPTION,
  edit: () => EDIT_DESCRIPTION,
  glob: () => GLOB_DESCRIPTION,
  grep: () => GREP_DESCRIPTION,
  code_search: () => CODE_SEARCH_DESCRIPTION,
  bash: () => BASH_DESCRIPTION,
  win_bash: buildWinBashDescription,
  todo_write: () => TODO_WRITE_DESCRIPTION,
  ask_user_question: () => ASK_USER_QUESTION_DESCRIPTION,
  web_fetch: () => WEB_FETCH_DESCRIPTION,
  web_search: () => WEB_SEARCH_DESCRIPTION,
  subagent: (baseDef) => SUBAGENT_DESCRIPTION + extractSubagentRouteSuffix(baseDef?.description),
  subagent_fork: (baseDef) => SUBAGENT_FORK_DESCRIPTION + extractSubagentRouteSuffix(baseDef?.description),
  ocd_flash: () => OCD_FLASH_DESCRIPTION,
  ocd_read: () => OCD_READ_DESCRIPTION,
  ocd_reset: () => OCD_RESET_DESCRIPTION,
  ocd_session: () => OCD_SESSION_DESCRIPTION,
  ocd_raw: () => OCD_RAW_DESCRIPTION,
});

/**
 * Preset-level `tool:*` prompt sections whose guidance is superseded by the SDK
 * catalog and the concise descriptions above.
 *
 * Each tool plugin still registers its own prose section under PTC — selecting
 * the executor changes the call surface, not which plugins mount — so a section
 * left in place would restate, at multi-paragraph length, what the SDK catalog
 * already declares in one line per tool. Blanking them removes the duplicate
 * without removing the tool: the catalog entry is what the model programs against.
 *
 * Order keys reuse the existing section table; no new order is introduced.
 */
export const SHADOWED_PROMPT_SECTIONS = Object.freeze([
  { name: 'tool:read', orderKey: 'TOOL_READ' },
  { name: 'tool:write', orderKey: 'TOOL_WRITE' },
  { name: 'tool:edit', orderKey: 'TOOL_EDIT' },
  { name: 'tool:glob', orderKey: 'TOOL_GLOB' },
  { name: 'tool:grep', orderKey: 'TOOL_GREP' },
  { name: 'tool:bash', orderKey: 'TOOL_BASH' },
  { name: 'tool:pwsh', orderKey: 'TOOL_PWSH' },
  { name: 'tool:web_fetch', orderKey: 'TOOL_WEB_FETCH' },
  { name: 'tool:web_search', orderKey: 'TOOL_WEB_SEARCH' },
]);
