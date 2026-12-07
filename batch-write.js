/**
 * `batch_write_files` — write one or more text files whose content is supplied as
 * an ARRAY OF LINES rather than one long string.
 *
 * Why this exists: under PTC the program is TypeScript, so any text a program
 * carries has to survive a JS string literal. A template literal — including
 * `String.raw` — ends at the first backtick, and a backtick is ordinary
 * punctuation in shell scripts, markdown, and Python that parses `` `code` ``
 * spans. The parse then fails as `Expected ']', got ')'` or `UnterminatedTpl`
 * on a line that was never wrong, and the real cause is far above it.
 *
 * Passing `lines: string[]` removes the class of error: each line is its own
 * short literal, so a backtick inside it is just a character, and a `${` inside
 * it is never interpolated. Only a backslash or the quote character of that one
 * line needs escaping, and the model can see both.
 *
 * The write itself goes through `ctx.fs`, so the sandbox, line-ending handling
 * and file-version bookkeeping are the same ones `write` uses. This tool does
 * not open files on its own.
 * @module dsh-claude-ptc-en/batch-write
 */

import { defineTool } from '@deepseek-ai/dsh-tools'
import { joinLines } from './join-lines.js'

/** Cordis plugin name. */
export const name = 'claude-ptc-batch-write'

/** The filesystem service this plugin writes through. */
export const inject = ['tools', 'fs']

/** Upper bound on files per call, so one call cannot turn into an unbounded write. */
const MAX_FILES = 20

/** One file to write. */
const FILE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    filePath: {
      type: 'string',
      required: true,
      description: 'Path to write, resolved by the filesystem backend.',
    },
    lines: {
      type: 'array',
      required: true,
      description: 'File content as one entry per line. Joined with "\\n"; no trailing newline is added.',
      items: { type: 'string' },
    },
    trailingNewline: {
      type: 'boolean',
      description: 'Append one final "\\n" after the last entry. Defaults to true.',
    },
  },
}

/**
 * Register the batch-write tool for the mounting scope.
 * @param ctx - the plugin context; its `fs` service performs the writes.
 */
export function apply(ctx) {
  ctx.tools.register(defineTool({
    name: 'batch_write_files',
    description: 'Write text files whose content is given as an array of lines, one entry per line, instead of one long string. Use this whenever the content contains backticks, template syntax, mixed quotes, or is longer than a few lines — a template literal ends at the first backtick and the program then fails to parse. Each entry is a plain string, so backticks and ${...} inside it are ordinary characters.',
    parameters: {
      files: {
        type: 'array',
        required: true,
        description: `Files to write, at most ${MAX_FILES} per call. Each entry carries its own path and lines.`,
        items: FILE_SCHEMA,
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          written: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                path: { type: 'string', required: true },
                operation: { type: 'string', required: true, enum: ['create', 'update'] },
                lines: { type: 'number', required: true },
                bytes: { type: 'number', required: true },
              },
            },
          },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.written
          .map((f) => `${f.operation === 'create' ? 'created' : 'updated'} ${f.path} (${f.lines} lines)`)
          .join('\n'),
      }],
    },
    async execute(args, exec) {
      const files = args.files
      if (!Array.isArray(files) || files.length === 0) {
        throw new Error('batch_write_files needs at least one file')
      }
      if (files.length > MAX_FILES) {
        throw new Error(`batch_write_files accepts at most ${MAX_FILES} files per call, got ${files.length}`)
      }

      const written = []
      for (const file of files) {
        if (typeof file.filePath !== 'string' || file.filePath.length === 0) {
          throw new Error('every file needs a non-empty filePath')
        }
        if (!Array.isArray(file.lines)) {
          throw new Error(`filePath "${file.filePath}" needs a lines array`)
        }
        const text = joinLines(file.lines, file.trailingNewline !== false)
        const target = await ctx.fs.resolve(file.filePath)
        const outcome = await ctx.fs.writeText(target, text, undefined, exec.signal)
        written.push({
          path: target.displayPath ?? file.filePath,
          operation: outcome?.operation === 'update' ? 'update' : 'create',
          lines: file.lines.length,
          bytes: Buffer.byteLength(text, 'utf8'),
        })
      }
      return { written }
    },
  }))
}
