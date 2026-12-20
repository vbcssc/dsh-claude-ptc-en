/**
 * `claude-ptc-catalog` — the shortest possible pointer from "tools exist" to
 * the list, and the owner of this preset's PTC root registry.
 *
 * A PTC registry renders two prompt sections: a one-line `tools:ptc-only` at order
 * 800 saying every tool is reachable from the program, and the full SDK catalog at
 * order 5000. Between them sit the per-tool prose sections, so the sentence and the
 * list it points at are tens of thousands of characters apart. A measured real
 * prompt put them 18.5k apart in a 127k prompt, and the model sometimes concluded the
 * only tool was `run_code` and rebuilt `read` or `grep` out of a shell.
 *
 * This row closes that gap by putting the count and the first names immediately
 * after the sentence, read from the same PTC registry bindings the catalog itself
 * renders, so the number cannot drift from what the catalog actually declares. It
 * also mounts the PTC root for this preset scope: 0.3 selects the presentation
 * through a root `ToolRegistry`, and the binding list is only readable from the
 * registry instance itself.
 *
 * Only a PTC preset mounts this row: it states that `run_code` is the call
 * surface, which is true exactly there.
 * @module dsh-claude-ptc-en/ptc-catalog
 */

import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

export const name = 'claude-ptc-catalog'

/** The services this row needs to mount the registry and read its bindings. */
export const inject = ['systemPrompt', 'tools', 'ptcRuntime']

/** Section name this row contributes. */
export const SECTION = 'claude-ptc-catalog'

/** Names listed before the pointer trails off into a count. */
export const SAMPLE = 12

/** Service name this row provides so the shadow engine can read the PTC bindings. */
export const REGISTRY_SERVICE = 'claudePtcRegistry'

/**
 * Render the pointer for one scope's tool list.
 * @param names - every tool name the scope declares, in catalog order
 * @returns one short paragraph naming the count, a sample, and the call form
 */
export function catalogText(names) {
  if (names.length === 0) {
    return 'The catalog section below declares no tools in this composition. Do not imitate'
      + ' a tool with raw shell: report that the deployment mounted none.'
  }
  const sample = names.slice(0, SAMPLE).join(', ')
  const more = names.length > SAMPLE ? `, and ${names.length - SAMPLE} more` : ''
  return `The catalog section further down declares ${names.length} tools: ${sample}${more}.`
    + ' Call every one of them as `await tools.<name>(args)` inside your program:'
    + ' the single `run_code` entry is the call surface, not the tool list.'
}

/** Resolve the PTC registry package using the host's loader without bundling deps. */
async function loadPtcRegistry(ctx) {
  const specifier = '@deepseek-ai/dsh-tool-registry-ptc'
  const loader = ctx.get?.('loader')
  if (typeof loader?.import === 'function') return loader.import(specifier)
  if (ctx.baseUrl) {
    const resolveFrom = createRequire(ctx.baseUrl)
    return import(pathToFileURL(resolveFrom.resolve(specifier)).href)
  }
  return import(specifier)
}

/**
 * Mount the PTC registry in this scope and register the pointer right after its own line.
 *
 * The order is derived from `PTC_ONLY` rather than written as a number, so a harness
 * that renumbers its section table carries this row with it. Ten points keep it ahead
 * of the first per-tool section (`TOOL_BASH`, 1000) while staying adjacent to the
 * sentence it answers.
 * @param ctx - the mounting plugin context
 * @param config - forwarded PTC program limits
 */
export async function apply(ctx, config = {}) {
  const mod = await loadPtcRegistry(ctx)
  const PtcToolRegistry = mod?.PtcToolRegistry ?? mod?.default
  if (typeof PtcToolRegistry !== 'function') {
    throw new Error('claude-ptc-catalog: @deepseek-ai/dsh-tool-registry-ptc exports no PtcToolRegistry')
  }
  const registry = new PtcToolRegistry(ctx, { name: 'run_code', config, host: 'bound' })
  registry.mountRoot()
  // Under the selected PTC root `ctx.tools.get()` resolves only `run_code`;
  // the shadow row reads base definitions from this registry's bindings instead.
  ctx.provide(REGISTRY_SERVICE, registry)
  ctx.systemPrompt.section({
    name: SECTION,
    order: ctx.systemPrompt.getSectionOrder('PTC_ONLY') + 10,
    interpolate: false,
    text: ({ scope, toolStep }) => catalogText(
      registry.bindings(scope, toolStep).map((tool) => tool.name),
    ),
  })
}
