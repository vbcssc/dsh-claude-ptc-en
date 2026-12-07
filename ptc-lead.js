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
export const SECTION_TEXT = `In this mode you do not call tools directly. \`run_code\` is the only tool you can call, and every other tool is reached from inside the program you write for it: \`await tools.<name>(args)\`, with signatures in the SDK section below.

Read every mention of a tool anywhere in this prompt — \`read\`, \`write\`, \`edit\`, \`bash\`, \`grep\`, \`glob\`, \`python_run\`, \`subagent\`, \`todo_write\`, and the rest — as naming WHICH tool to use, never HOW to call it. A call emitted for any name other than \`run_code\` fails without reaching the tool.

Two things the SDK section settles, so do not guess them: which argument fields a tool takes, and what its call resolves to. A tool declared with a string output resolves to that string, not to a \`{ stdout, stderr }\` record. \`run_code\` itself takes \`code\` and \`description\`, both required; omitting either fails the call before your program starts.

**Embedding code or text in your program — the failure this prevents.** When the program has to carry source code, a script, a regex, markdown or any other text-with-quotes, do NOT paste it into a template literal. A backtick anywhere inside it closes the template, and everything after becomes TypeScript: the parse fails as \`Expected ']', got ')'\` or \`UnterminatedTpl\`, pointing at a line that was never wrong. A \`\${...}\` in that text is evaluated instead of copied, so Python's \`\${HOME}\` becomes a variable reference and the run dies with \`x is not defined\`.

Use a plain quoted string built from a JSON literal, which has exactly one escaping rule you can check:

\`\`\`ts
// Instead of a template, build the text from an array of single-quoted lines.
const lines = [
  'def add_inline(p, line):',
  '    p.add_run(line)',
  '',
  'doc.save(out)',
  'return out',
]
const src = lines.join('\\n')
await tools.write({ file_path: 'md2docx.py', content: src })
\`\`\`

Facts that follow from this:
- A single-quoted string literal is the safe carrier. Backticks inside it are ordinary text, and \`\${...}\` is ordinary text too. Escape only \`'\` (as \`\\'\`) and backslash (as \`\\\\\`).
- If the text already exists as a file, do not retype it into the program: read it with \`await tools.read(...)\`, transform it in JS, and write it back. Copying source into a literal is where these errors come from.
- \`JSON.stringify(text)\` produces a correctly escaped double-quoted literal; when in doubt, print it with \`run_code\` and paste the result.
- The error text names the symptom, not the cause: \`Expected ']', got ')'\`, \`Expected a semicolon\`, \`Unterminated string constant\` and \`UnterminatedTpl\` all mean a literal ended early. Look for a backtick in the text you embedded, not at the reported line.`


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
  let executor
  try {
    executor = tools.selectExecutor(scope)
  } catch {
    return false
  }
  return executor.describe([]).knownNames?.includes('run_code') === true
}
