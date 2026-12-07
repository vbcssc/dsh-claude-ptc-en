/**
 * `batch_write_files` — write one or more text files whose content is supplied as
 * an ARRAY OF LINES rather than one long string.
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
 * @module dsh-claude-ptc-en/batch-write
 */

import { joinLines } from './join-lines.js'

/** Cordis plugin name. */
export const name = 'claude-ptc-batch-write'

/**
 * Services this plugin needs: the tool registry and the filesystem it writes
 * through. Both are provided by `@deepseek-ai/dsh-tools` and `dsh-fs-local`,
 * which every profile mounts.
 */
export const inject = ['tools', 'fs', 'sandboxPolicy']

/** Upper bound on files per call, so one call cannot become an unbounded write. */
const MAX_FILES = 20

/** Model-facing description. */
const DESCRIPTION = 'Write text files whose content is given as an array of lines, '
  + 'one entry per line, instead of one long string. Use this whenever the content '
  + 'contains backticks, template syntax, mixed quotes, or is longer than a few '
  + 'lines: a JS template literal ends at the first backtick, so a program that '
  + 'carries such text fails to parse with an error naming an unrelated line. '
  + 'Each `lines` entry is a plain string, so a backtick or ${...} inside it is '
  + 'ordinary text. Writes are fenced to the session workspace: to write outside '
  + 'it, pass `sandbox_permissions` with a `justification`, and the user is asked '
  + 'to approve. There is no other file-writing route in this preset.'

/** Parameters as plain JSON Schema: `register()` does not compile a shorthand. */
const PARAMETERS = {
  type: 'object',
  additionalProperties: false,
  required: ['files'],
  properties: {
    files: {
      type: 'array',
      description: `Files to write, at most ${MAX_FILES} per call.`,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['filePath', 'lines'],
        properties: {
          filePath: {
            type: 'string',
            description: 'Path to write, resolved by the filesystem backend.',
          },
          lines: {
            type: 'array',
            description: 'File content as one entry per line. Joined with a newline; '
              + 'only that entry\'s own quote character and a backslash need escaping.',
            items: { type: 'string' },
          },
          trailingNewline: {
            type: 'boolean',
            description: 'Append one final newline after the last entry. Defaults to true.',
          },
        },
      },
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

/** Output schema: one record per written file. */
const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['written'],
  properties: {
    written: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['path', 'operation', 'lines', 'bytes'],
        properties: {
          path: { type: 'string' },
          operation: { type: 'string', enum: ['create', 'update'] },
          lines: { type: 'number' },
          bytes: { type: 'number' },
        },
      },
    },
  },
}

/**
 * Render one result for the model.
 * @param _args - validated arguments; unused by this rendering.
 * @param value - the canonical value this tool returns.
 * @returns one text block summarizing each file.
 */
function render(_args, value) {
  const rows = Array.isArray(value?.written) ? value.written : []
  return [{
    type: 'text',
    text: rows.length === 0
      ? 'no files written'
      : rows.map((f) => `${f.operation === 'create' ? 'created' : 'updated'} ${f.path} (${f.lines} lines, ${f.bytes} bytes)`).join('\n'),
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
    toolName: 'batch_write_files',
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
 * Register the batch-write tool for the mounting scope.
 * @param ctx - the plugin context; its `fs` service performs the writes.
 */
export function apply(ctx) {
  ctx.tools.register({
    name: 'batch_write_files',
    description: DESCRIPTION,
    parameters: PARAMETERS,
    output: { schema: OUTPUT_SCHEMA, render },
    async execute(args, exec) {
      const files = args?.files
      if (!Array.isArray(files) || files.length === 0) {
        throw new Error('batch_write_files needs at least one file')
      }
      if (files.length > MAX_FILES) {
        throw new Error(`batch_write_files accepts at most ${MAX_FILES} files per call, got ${files.length}`)
      }

      const written = []
      const policy = await resolvePolicy(ctx, args, exec)

      for (const file of files) {
        if (typeof file?.filePath !== 'string' || file.filePath.length === 0) {
          throw new Error('every file needs a non-empty filePath')
        }
        if (!Array.isArray(file.lines)) {
          throw new Error(`filePath "${file.filePath}" needs a lines array`)
        }
        const text = joinLines(file.lines, file.trailingNewline !== false)
        const target = await ctx.fs.resolve(file.filePath, { signal: exec.signal })
        const outcome = await ctx.fs.writeText(target, text, undefined, exec.signal, policy)
        written.push({
          path: typeof target.displayPath === 'string' ? target.displayPath : file.filePath,
          operation: outcome?.operation === 'update' ? 'update' : 'create',
          lines: file.lines.length,
          bytes: new TextEncoder().encode(text).length,
        })
      }
      return { written }
    },
  })
}
