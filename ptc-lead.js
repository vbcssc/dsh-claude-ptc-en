/**
 * `claude-ptc-lead` — place the "every tool is reached from inside `run_code`"
 * rule BEFORE the persona, not after it.
 *
 * The Claude Code prompt text names its tools directly, and a prompt section's
 * position decides what the model reads first. The persona sits at
 * `DEPLOYMENT_PERSONA_PREFIX` (0) while the executor's own `tools:ptc-only` line
 * sits at 800, so the persona is read before anything says those names cannot be
 * called directly. The rule then arrives as a correction to something already
 * accepted, and the observed failure is the one `collapseSection` predicts: the
 * model emits a native call for a tool the prompt just described, gets
 * `UNKNOWN_TOOL`, and treats the deployment as inconsistent.
 *
 * Moving the rule in front of the persona makes it a frame the rest of the prompt
 * is read through. The body stays short on purpose — it states the convention and
 * delegates signatures to the SDK section, so it cannot drift out of sync.
 *
 * The section renders only where PTC is the effective presentation, detected from
 * the selected executor rather than from the tool registry: DSH 0.2.2 moved the
 * `run_code` transport onto the executor, so `view()` no longer lists it.
 * @module dsh-claude-ptc-en/ptc-lead
 */

export const name = 'claude-ptc-lead'

/** Section name; unique within the preset's layer. */
export const SECTION_NAME = 'claude-ptc:lead'

/** Before the persona at 0 and after `HARNESS_IDENTITY` at -1000. */
export const SECTION_ORDER = -500

/**
 * The lead text.
 *
 * States the convention once and points at the SDK section for signatures rather
 * than restating any of them — a second copy is a second thing to keep true.
 */
const SECTION_TEXT_LINES = [
  "In this mode you do not call tools directly. `run_code` is the only tool you can call, and every other tool is reached from inside the program you write for it: `await tools.<name>(args)`, with signatures in the SDK section below.",
  "",
  "Read every mention of a tool anywhere in this prompt — `read_full`, `write_file`, `edit`, `msys_bash`, `grep`, `glob`, `subagent`, `todo_write`, and the rest — as naming WHICH tool to use, never HOW to call it. A call emitted for any name other than `run_code` fails without reaching the tool.",
  "",
  "Two things the SDK section settles, so do not guess them: which argument fields a tool takes, and what its call resolves to. A tool declared with a string output resolves to that string, not to a `{ stdout, stderr }` record. `run_code` itself takes `code` and `description`, both required; omitting either fails the call before your program starts.",
  "",
  "**Writing a file whose content contains backticks — use `write_file`.** That tool takes `{ filePath, lines }` (one file per call), where `lines` is an ARRAY with one entry per line. Each line is its own short string, so a backtick inside it is an ordinary character and a `${` inside it is never interpolated. Prefer it for any file you author: a script, markdown, a config, a regex — anything with quotes or more than a few lines. `lines` must be a string array: a single joined string (`lines: text` or `lines: arr.join('\\n')`) or a `content` field is rejected — pass the array of lines directly.",
  "",
  "The failure it removes: a template literal ends at the first backtick, and `String.raw` does not prevent that — `String.raw` only stops backslash escapes, not backtick termination. So this Python parses nowhere and the error names a line that was never wrong:",
  "",
  "```ts",
  "// Broken: the backtick in the regex ends the template at `[^`",
  "const src = String.raw`",
  "INLINE = re.compile(r'(\\*\\*.+?\\*\\*|`[^`]+?`)')",
  "`",
  "```",
  "",
  "```",
  "Error: code run failed (exception): Expected ']', got ')'",
  "```",
  "",
  "The same text carried as lines is fine, because nothing in it can end a literal early:",
  "",
  "```ts",
  "await tools.write_file({",
  "  filePath: 'md2docx.py',",
  "  lines: [",
  "    'import re',",
  "    \"INLINE = re.compile(r'(\\\\*\\\\*.+?\\\\*\\\\*|`[^`]+?`)')\",",
  "    \"    if line.strip().startswith('`'*3):\",",
  "  ],",
  "})",
  "```",
  "",
  "Rules that follow:",
  "- This preset has no `read` or `write` tool: read files with `read_full` (one file per call, so call it again for each file in the same program; omitting `page` reads page 1 only, not the whole file; a large file comes back one page at a time, so read its pages from 1 through `totalPages` in ascending order and never pass a higher page; check `ok` because an out-of-range page returns `ok: false` with reason `page_out_of_range`, page, totalPages and fileLines) and write them with `write_file` (one file per call); use `edit` for a targeted change to an existing file.",
  "- Inside a `lines` entry, only that entry's own quote character and a backslash need escaping. A backtick needs nothing.",
  "- A `${...}` in a `lines` entry is literal text. In a template literal it is evaluated, so `print(\"${HOME}\")` becomes a variable reference and the run dies with `HOME is not defined`.",
  "- `trailingNewline` defaults to true; pass false for a file that must not end in a newline.",
  "- Writes are fenced to the session workspace. To write outside it, pass `sandbox_permissions` together with a `justification`; the user is asked to approve, and the write proceeds only on an explicit grant. A `[sandbox: ...]` denial means the fence held, not that the tool is broken.",
  "- Do not route an authored file through `msys_bash` with a heredoc instead. A quoted delimiter (`<<'EOF'`) writes the bytes unchanged, so it is not a quoting hazard; an unquoted `<<EOF` expands `$` and runs backticks as command substitution. `write_file` still wins because each line is its own string and no delimiter has to be paired. If a write is refused, escalate through `sandbox_permissions` rather than looking for another tool.",
  "- If the text already exists in a file, do not retype it: read it with `tools.read_full` (page by page when large), transform it in the program, write it back with `tools.write_file` (`lines` has one entry per resulting line).",
  "- The error names the symptom, not the cause: `Expected ']', got ')'`, `Expected ',', got 'ident'`, `Expected a semicolon`, `Unterminated string constant` and `UnterminatedTpl` all mean a literal ended early. Look for a backtick in the text you embedded, not at the reported line.",
  "",
  "**The same trap reaches every string argument, not only files.** A `subagent` prompt, a task description, a message body — any long text with a backtick in it — dies the same way when written as a template literal. `write_file` covers files because a file is what you were writing; for a string the tool takes directly, build it without a template: join an array of single-quoted lines, or concatenate, and never open a backtick around text that may contain one. Quote a filename in prose with single quotes or plain text, not with backticks.",
]

export const SECTION_TEXT = SECTION_TEXT_LINES.join('\n')


/**
 * Register the lead section for the mounting context's scope.
 * @param ctx - the plugin context; its scope decides which presets are affected.
 */
export function apply(ctx) {
  ctx.inject(['systemPrompt', 'tools'], (scope) => {
    scope.effect(() => scope.systemPrompt.section({
      name: SECTION_NAME,
      order: SECTION_ORDER,
      interpolate: false,
      text: (context) => presentsThroughRunCode(scope.tools, context?.scope) ? SECTION_TEXT : '',
    }), 'claude-ptc-lead: state the calling convention before the persona')
  })
}

/**
 * Whether the scope's selected executor presents tools through `run_code`.
 *
 * Fails closed: an unselected executor means this preset's PTC mount has not
 * activated, and a section claiming a convention the deployment is not using
 * would be worse than no section at all.
 * @param tools - the tools registry to read the scope's executor from.
 * @param scope - viewing scope, or `undefined` for the deployment default.
 * @returns whether `run_code` is the only directly callable tool.
 */
export function presentsThroughRunCode(tools, scope) {
  try {
    return tools.getAll(scope).some((tool) => tool.name === 'run_code')
  } catch {
    return false
  }
}
