/**
 * `write_file` — write one text file whose content is supplied as an
 * ARRAY OF LINES rather than one long string.
 *
 * Why this exists: under PTC the program is TypeScript, so any text a program
 * carries has to survive a JS string literal. A template literal — including
 * `String.raw` — ends at the first backtick, and a backtick is ordinary
 * punctuation in shell scripts, markdown, and scripts that parse markdown code
 * spans. The parse then fails as `Expected ']', got ')'` or `UnterminatedTpl`
 * on a line that was never wrong, and the real cause is far above it.
 *
 * Passing `lines: string[]` removes the class of error: each line is its own
 * short literal, so a backtick inside it is just a character, and a `${` inside
 * it is never interpolated.
 *
 * Dependencies: none. This module imports nothing, not even a harness package.
 * A preset bundle is resolved from a checkout that has no `node_modules`, so an
 * `import` of `@deepseek-ai/dsh-tools` fails to resolve and the whole preset
 * disappears from the roster. The tool definition is therefore a plain object in
 * the shape `tools.register` accepts, with `parameters` written directly as JSON
 * Schema instead of through `defineTool`'s shorthand compiler.
 *
 * @module dsh-claude-ptc-en/write-file
 */

import { joinLines } from './join-lines.js'

/** Cordis plugin name. */
export const name = 'claude-ptc-write-file'

/**
 * Services this plugin needs: the tool registry and the filesystem it writes
 * through. Both are provided by `@deepseek-ai/dsh-tools` and `dsh-fs-local`,
 * which every profile mounts.
 */
export const inject = ['tools', 'fs', 'sandboxPolicy']

/** Model-facing description. */
const DESCRIPTION = 'Write ONE UTF-8 text file. `lines` MUST be an array of strings, one entry '
  + 'per line — never a single joined string and never a `content` field. Use this whenever the content '
  + 'contains backticks, template syntax, mixed quotes, or is longer than a few '
  + 'lines: a JS template literal ends at the first backtick, so a program that '
  + 'carries such text fails to parse with an error naming an unrelated line. '
  + 'Each `lines` entry is a plain string, so a backtick or ${...} inside it is '
  + 'ordinary text. To write several files, call this tool once per file in the '
  + 'same program. Writes are fenced to the session workspace: to write outside '
  + 'it, pass `sandbox_permissions` with a `justification`, and the user is asked '
  + 'to approve. There is no other file-writing route in this preset.'

/** Parameters as plain JSON Schema: `register()` does not compile a shorthand. */
const PARAMETERS = {
  type: 'object',
  additionalProperties: false,
  required: ['filePath', 'lines'],
  properties: {
    filePath: {
      type: 'string',
      description: 'Path to write, resolved by the filesystem backend. One file per call; call again for another file.',
    },
    lines: {
      type: 'array',
      description: 'File content as an array of strings, one entry per line — a joined string is rejected. '
        + 'Joined with a newline; only that entry\'s own quote character and a backslash need escaping.',
      items: { type: 'string' },
    },
    trailingNewline: {
      type: 'boolean',
      description: 'Append one final newline after the last entry. Defaults to true.',
    },
    sandbox_permissions: {
      type: 'string',
      enum: ['workspace-write', 'danger-full-access'],
      description: 'Request a wider sandbox mode for this call. Required to write outside the '
        + 'workspace: without it the write is fenced to the workspace root and fails with '
        + '[sandbox: ...]. Requires justification.',
    },
    justification: {
      type: 'string',
      description: 'Required with sandbox_permissions: one sentence explaining why this write '
        + 'needs the wider access. Use the language of the current request.',
    },
  },
}

/** Output schema: the one written file. */
const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['path', 'operation', 'lines', 'bytes'],
  properties: {
    path: { type: 'string' },
    operation: { type: 'string', enum: ['create', 'update'] },
    lines: { type: 'number' },
    bytes: { type: 'number' },
  },
}

/**
 * Render one result for the model.
 * @param _args - validated arguments; unused by this rendering.
 * @param value - the canonical value this tool returns.
 * @returns one text block summarizing the written file.
 */
function render(_args, value) {
  if (value === null || typeof value !== 'object' || typeof value.path !== 'string') {
    return [{ type: 'text', text: 'no file written' }]
  }
  return [{
    type: 'text',
    text: `${value.operation === 'update' ? 'updated' : 'created'} ${value.path} (${value.lines} lines, ${value.bytes} bytes)`,
  }]
}

/**
 * Resolve the sandbox fence for one call, asking the user before widening it.
 *
 * `writeText` honours the policy it is handed. Handing it nothing is not neutral:
 * the sandboxing backend resolves the session default, so any path outside the
 * workspace is refused and the model sees `[sandbox: ...]` with no way forward.
 *
 * Asking is not optional. Accepting `sandbox_permissions` straight from the model
 * would let it grant itself full access, so a widened request goes through the
 * same approval seam `write` uses and runs only on an explicit grant.
 * @param ctx - plugin context carrying the policy and approval services.
 * @param args - model arguments, including any escalation request.
 * @param exec - execution identity the approval is raised against.
 * @returns the policy `writeText` should enforce.
 */
async function resolvePolicy(ctx, args, exec) {
  const session = exec.agent?.session
  const standing = ctx.sandboxPolicy.resolve(session ? { session } : {})
  const requested = args?.sandbox_permissions
  if (requested === undefined) return standing
  if (requested === standing.mode) return standing
  if (requested !== 'workspace-write' && requested !== 'danger-full-access') {
    throw new Error(`sandbox_permissions must be workspace-write or danger-full-access, got "${requested}"`)
  }
  const justification = typeof args?.justification === 'string' ? args.justification.trim() : ''
  if (justification === '') {
    throw new Error('sandbox_permissions requires justification: one sentence explaining why this write needs wider access')
  }

  const approval = ctx.get('approval')
  if (approval === undefined || exec.agent === undefined) {
    throw new Error(`cannot write outside the workspace: ${requested} needs approval, which this composition does not provide`)
  }
  const outcome = await approval.request({
    agent: exec.agent,
    toolName: 'write_file',
    ...exec.callId !== undefined ? { callId: exec.callId } : {},
    reason: justification,
    ...exec.signal !== undefined ? { signal: exec.signal } : {},
  })
  if (outcome !== 'allowed-once') {
    throw new Error(`writing outside the workspace was not approved (${outcome})`)
  }
  return { ...standing, mode: requested }
}

/**
 * Resolve the Session's current working directory so relative paths land in the
 * workspace like `write` and `edit` do. Without it `fs.resolve` falls back to
 * the filesystem backend's default (`process.cwd()`), which under the desktop
 * app is the profile directory.
 * @param ctx - plugin context; `workingDirectory` is read optionally.
 * @param exec - the call supplying the agent and cancellation.
 * @returns the absolute directory, or undefined when the call has no agent or
 *   the working-directory service is not loaded.
 */
async function resolveWorkingDirectory(ctx, exec) {
  if (exec.agent === undefined) return undefined
  const workingDirectory = ctx.get('workingDirectory')
  if (workingDirectory === undefined) return undefined
  return workingDirectory.ensure(exec.agent, exec.signal)
}

/**
 * Register the write-file tool for the mounting scope.
 * @param ctx - the plugin context; its `fs` service performs the writes.
 */
export function apply(ctx) {
  ctx.tools.register({
    name: 'write_file',
    description: DESCRIPTION,
    parameters: PARAMETERS,
    output: { schema: OUTPUT_SCHEMA, render },
    async execute(args, exec) {
      if (typeof args?.filePath !== 'string' || args.filePath.length === 0) {
        throw new Error('write_file needs a non-empty filePath')
      }
      if (!Array.isArray(args?.lines)) {
        const got = args?.lines === undefined ? 'no lines argument' : typeof args.lines
        throw new Error(
          `write_file for "${args.filePath}": lines must be an array of strings, one entry per line (got ${got}).`
          + " Do not pass one joined string or a content field: pass lines: ['first line', 'second line'].",
        )
      }
      if (!args.lines.every((line) => typeof line === 'string')) {
        throw new Error(`write_file for "${args.filePath}": every lines entry must be a string`)
      }
      const text = joinLines(args.lines, args.trailingNewline !== false)
      const policy = await resolvePolicy(ctx, args, exec)
      const cwd = await resolveWorkingDirectory(ctx, exec)
      const target = await ctx.fs.resolve(args.filePath, {
        ...cwd === undefined ? {} : { cwd },
        signal: exec.signal,
      })
      const outcome = await ctx.fs.writeText(target, text, undefined, exec.signal, policy)
      return {
        path: typeof target.displayPath === 'string' ? target.displayPath : args.filePath,
        operation: outcome?.operation === 'update' ? 'update' : 'create',
        lines: args.lines.length,
        bytes: new TextEncoder().encode(text).length,
      }
    },
  })
}
