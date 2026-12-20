/**
 * Claude Code agent preset with PTC presentation: replaces the deployment persona
 * and the harness identity line with the prompt this bundle ships, and shadows
 * the per-tool prompt sections on each bound agent's child scope.
 *
 * Why `agent.ctx` instead of the preset scope: every plugin inside
 * `preset-claude-ptc` shares one preset scope layer, so registering duplicate
 * tool names or `tool:*` prompt sections directly in `ctx` throws a same-layer
 * collision error. Every live `Agent` bound to this preset owns a child scope
 * `agent.ctx` (`bindScopeParent(agent, presetScopeKey)`), where registrations
 * cleanly shadow the preset layer without altering DSH internals or other presets.
 *
 * Tool descriptions are still shadowed, but for a different reason than in
 * `dsh-claude-preset`: the PTC executor renders each description as one collapsed
 * JSDoc line, so the multi-paragraph Claude Code prose would arrive as a wall.
 * `tool-descriptions.js` carries the short forms this preset actually wants.
 *
 * `read` and `write` are turned off by this preset's `tool-fs` row (`read: false`,
 * `write: false`): file reading goes through `read_full` (profile bundle
 * `dsh-read-full`) and file writing through `batch_write_files` (this preset's
 * `batch-write` row), with `edit` kept for targeted changes. With `write` absent,
 * `dsh-write-eol` finds no base definition to wrap in the agent scope.
 *
 * `complete` stays false on purpose. A complete section suppresses every other
 * section, including DSH-only capabilities (apply_patch, goal, schedule, jobs,
 * workflow, office) that Claude Code never had.
 * @module dsh-claude-ptc-en
 */

import { CLAUDE_CODE_PROMPT } from './prompt-text.js';
import { mountToolShadow } from './shadow.js';
import { SHADOWED_PROMPT_SECTIONS, TOOL_DESCRIPTION_BUILDERS } from './tool-descriptions.js';
import { REGISTRY_SERVICE } from './ptc-catalog.js';

/** Cordis plugin name. */
export const name = 'claude-ptc-prompt';

/** The prompt registry this row contributes to. */
export const inject = ['systemPrompt'];

const PRESET_ID = 'claude-ptc';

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
  }), 'claude-ptc-prompt.identity()');

  ctx.effect(() => ctx.systemPrompt.section({
    name: 'deployment:persona-prefix',
    order: ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'),
    // Literal prose: the text is shipped verbatim, so no {{variable}} scanning.
    text: CLAUDE_CODE_PROMPT,
    interpolate: false,
  }), 'claude-ptc-prompt.persona()');

  ctx.inject(['tools', 'agents', 'agentPresets'], (shadowCtx) => {
    mountToolShadow(shadowCtx, {
      presetId: PRESET_ID,
      builders: TOOL_DESCRIPTION_BUILDERS,
      sections: SHADOWED_PROMPT_SECTIONS,
      loggerPrefix: 'claude-ptc-prompt',
      baseDefinitions: (presetKey) => shadowCtx
        .get(REGISTRY_SERVICE)
        ?.bindings(presetKey),
    });
  });
}
