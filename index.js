/**
 * Claude Code agent preset, Python-only tool face: replaces the deployment
 * persona and the harness identity line with the prompt this bundle ships, and
 * shadows the remaining DeepSeek Harness tool descriptions on each bound
 * agent's child scope (`agent.ctx.tools.register`).
 *
 * Why `agent.ctx` instead of the preset scope: every plugin inside
 * `preset-claude-pyptc` shares one preset scope layer, so registering duplicate
 * tool names or `tool:*` prompt sections directly in `ctx` throws a same-layer
 * collision error. Every live `Agent` bound to this preset owns a child scope
 * `agent.ctx` (`bindScopeParent(agent, presetScopeKey)`), where registrations
 * cleanly shadow the preset layer without altering DSH internals or other presets.
 *
 * This preset mounts no `read`, `write`, `edit`, `bash`, `glob` or `grep`, so
 * there is no yielded tool: `dsh-write-eol` only wraps a `write` an agent can
 * already see, and `tool-fs` is configured with `write: false` here, so the
 * wrapper never installs. `YIELDED_TOOLS` is consequently empty and the
 * `tool:write` section is not shadowed — a section with no tool behind it would
 * describe a capability the model cannot reach.
 *
 * `complete` stays false on purpose. A complete section suppresses every other
 * section, including DSH-only capabilities (apply_patch, goal, schedule, jobs,
 * workflow, office) that Claude Code never had.
 * @module dsh-claude-pyptc-en
 */

import { CLAUDE_CODE_PROMPT } from './prompt-text.js';
import { mountToolShadow } from './shadow.js';
import { SHADOWED_PROMPT_SECTIONS, TOOL_DESCRIPTION_BUILDERS } from './tool-descriptions.js';

/** Cordis plugin name. */
export const name = 'claude-code-pyptc-prompt';

/** The prompt registry this row contributes to. */
export const inject = ['systemPrompt'];

const PRESET_ID = 'claude-pyptc';

/**
 * Tools whose agent-scope registration belongs to another plugin, mapped to the
 * description that replaces the shadow.
 *
 * Empty here, unlike `dsh-claude-preset`: `dsh-write-eol` installs its `write`
 * wrapper only when the agent can already see a base `write`, and this preset
 * mounts `tool-fs` with `write: false`. Listing `write` would ask the shadow
 * engine for a description of a tool that never exists.
 */
const YIELDED_TOOLS = Object.freeze({});

/**
 * Register the Claude Code prompt sections and scoped tool-description shadows.
 * @param ctx - an agent-scope context owned by the selected preset revision.
 */
export function apply(ctx) {
  // Empty text is dropped at render, so this only removes the harness identity line.
  ctx.effect(() => ctx.systemPrompt.section({
    name: 'harness:identity',
    order: ctx.systemPrompt.getSectionOrder('HARNESS_IDENTITY'),
    text: '',
  }), 'claude-code-prompt.identity()');

  ctx.effect(() => ctx.systemPrompt.section({
    name: 'deployment:persona-prefix',
    order: ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'),
    // Literal prose: the text is shipped verbatim, so no {{variable}} scanning.
    text: CLAUDE_CODE_PROMPT,
    interpolate: false,
  }), 'claude-code-prompt.persona()');

  ctx.inject(['tools', 'agents', 'agentPresets'], (shadowCtx) => {
    mountToolShadow(shadowCtx, {
      presetId: PRESET_ID,
      builders: TOOL_DESCRIPTION_BUILDERS,
      sections: SHADOWED_PROMPT_SECTIONS,
      yieldedTools: YIELDED_TOOLS,
      loggerPrefix: 'claude-code-prompt',
    });
  });
}
