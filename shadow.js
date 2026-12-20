/**
 * Claude Code tool-description shadow engine.
 *
 * In every live agent bound to `presetId`, inside that agent's child scope
 * (`agent.ctx`), this does two things:
 *
 * 1. Re-registers a set of tools with Claude Code style descriptions.
 * 2. Blanks a set of preset-level `tool:*` prompt sections — their guidance now
 *    lives in the tool description instead.
 *
 * ## Why `agent.ctx` and not the preset scope
 *
 * Every plugin of one preset shares the preset scope layer. Registering a tool of the
 * same name, or the same `tool:*` section, directly there throws a same-layer
 * duplicate error (`prompt section "tool:bash" is already registered`). Each live
 * `Agent` bound to the preset owns a child scope `agent.ctx`
 * (`bindScopeParent(agent, presetScopeKey)`); registering there cleanly overrides the
 * preset layer without touching DSH internals or affecting other presets.
 *
 * The engine carries no prose, so `dsh-claude`, `dsh-claude-preset` and this Python-only
 * variant (`dsh-claude-ptc-en`) each keep their own copy beside their own descriptions.
 * @module dsh-claude-ptc-en/shadow
 */

/** Safely invoke a Cordis disposer even if its owning scope has already unwound. */
function safeDispose(dispose) {
  if (typeof dispose !== 'function') return;
  try {
    dispose();
  } catch {
    // Scope may already be disposed during agent teardown or plugin reload.
  }
}

/**
 * Mount the scoped tool-description shadows and prompt-section overrides.
 * @param shadowCtx - a context carrying `tools`, `agents`, and `agentPresets`.
 * @param options - the preset this mount serves.
 * @param options.presetId - composed-preset id whose agents receive the shadows.
 * @param options.builders - tool name to a `(baseDef) => string | { description?, parameters? }`
 *   builder. The string form replaces the tool description and nothing else; the object
 *   form may replace the parameter schema too, which is the only way to reach a
 *   parameter's own `description`.
 * @param options.sections - `{ name, orderKey }` prompt sections to override.
 * @param options.baseDefinitions - optional `(presetKey) => readonly ToolDefinition[] | undefined`
 *   supplying the base definitions to shadow when `tools.get(name, presetKey)` cannot
 *   see them (a selected PTC root exposes only `run_code`).
 * @param options.yieldedTools - tools whose registration belongs to another plugin,
 *   mapped to the text that moves into their (non-emptied) prompt section instead.
 * @param options.onWarn - receives a message when one section cannot be shadowed.
 * @param options.loggerPrefix - prefix for warnings this mount emits.
 * @returns a disposer that detaches every shadow.
 */
export function mountToolShadow(shadowCtx, options) {
  const { presetId, builders, sections, yieldedTools = {}, baseDefinitions, loggerPrefix } = options;
  const warned = options.onWarn ?? ((message) => shadowCtx.logger.warn(message));

  /** Map<Agent, { tools: Map<string, { baseDef, dispose }>, sections: Array<() => void>, cleanupRegistered: boolean }> */
  const tracked = new Map();
  let disposed = false;
  let syncing = 0;
  let changeScheduled = false;
  let queue = Promise.resolve();

  const enqueue = (task) => {
    const run = queue.then(() => {
      if (disposed) return undefined;
      return task();
    });
    queue = run.catch(() => undefined);
    return run;
  };

  const withPresetKey = async (fn) => {
    const lease = await shadowCtx.agentPresets.acquireScope(presetId);
    try {
      if (disposed) return undefined;
      return await fn(lease.key);
    } finally {
      await lease[Symbol.asyncDispose]();
    }
  };

  const getRegistrationOptions = (toolName) => {
    if (toolName === 'web_fetch') {
      return {
        when: ({ modelSelection }) => Boolean(shadowCtx.get('web')?.fetchReady(modelSelection.provider)),
      };
    }
    if (toolName === 'web_search') {
      return {
        when: ({ modelSelection }) => Boolean(shadowCtx.get('web')?.searchReady(modelSelection.provider)),
      };
    }
    return {};
  };

  const detachAgent = (agent) => {
    const entry = tracked.get(agent);
    if (entry === undefined) return;
    tracked.delete(agent);
    for (const record of entry.tools.values()) safeDispose(record.dispose);
    entry.tools.clear();
    for (const disposeSection of entry.sections) safeDispose(disposeSection);
    entry.sections.length = 0;
  };

  const applySections = (agent, entry) => {
    if (entry.sections.length > 0) return;
    for (const { name: sectionName, orderKey } of sections) {
      // A yielded tool keeps its registration with its owner, so its section
      // carries the guidance the description shadow would have carried.
      const yieldedKey = sectionName.startsWith('tool:') ? sectionName.slice('tool:'.length) : sectionName;
      const buildDescription = yieldedTools[yieldedKey];
      const text = buildDescription === undefined ? '' : buildDescription(shadowCtx.tools.get(yieldedKey, agent));
      try {
        const dispose = agent.ctx.systemPrompt.section({
          name: sectionName,
          order: shadowCtx.systemPrompt.getSectionOrder(orderKey),
          text,
        });
        entry.sections.push(dispose);
      } catch (error) {
        warned(`${loggerPrefix}: failed to shadow section "${sectionName}": ${String(error)}`);
      }
    }
  };

  const syncAgentsWithKey = (agents, presetKey) => {
    if (disposed || presetKey === undefined) return;
    syncing++;
    try {
      let baseDefs;
      if (baseDefinitions !== undefined) {
        try {
          const definitions = baseDefinitions(presetKey);
          if (definitions !== undefined) {
            baseDefs = new Map(definitions.map((definition) => [definition.name, definition]));
          }
        } catch (error) {
          warned(`${loggerPrefix}: failed to read base tool definitions: ${String(error)}`);
        }
      }
      for (const agent of agents) {
        if (disposed) return;
        if (shadowCtx.agentPresets.composedPreset(agent.ctx) !== presetId) {
          detachAgent(agent);
          continue;
        }
        let entry = tracked.get(agent);
        if (entry === undefined) {
          entry = { tools: new Map(), sections: [], cleanupRegistered: false };
          tracked.set(agent, entry);
        }
        if (!entry.cleanupRegistered) {
          entry.cleanupRegistered = true;
          try {
            agent.ctx.effect(() => () => {
              tracked.delete(agent);
            }, `${loggerPrefix}.agent-cleanup`);
          } catch {
            // Ignore if agent.ctx is already tearing down.
            detachAgent(agent);
            continue;
          }
        }
        applySections(agent, entry);
        for (const [toolName, buildDescription] of Object.entries(builders)) {
          if (yieldedTools[toolName] !== undefined) continue;
          const baseDef = baseDefs !== undefined
            ? baseDefs.get(toolName)
            : shadowCtx.tools.get(toolName, presetKey);
          const prev = entry.tools.get(toolName);
          if (baseDef === prev?.baseDef) continue;
          if (prev !== undefined) {
            safeDispose(prev.dispose);
            entry.tools.delete(toolName);
          }
          if (baseDef !== undefined) {
            // A builder may return the description alone, or a partial definition
            // carrying `parameters` as well. The object form exists because a
            // parameter's own `description` lives inside the JSON schema, one
            // level below the tool description, so prose that has to read as one
            // piece cannot be written from the top level alone.
            const built = buildDescription(baseDef);
            const shadowedDef = {
              ...baseDef,
              ...(typeof built === 'string' ? { description: built } : built),
            };
            // The preset-scope registration already owns the guidance section;
            // keeping it here would re-register that section in the agent scope
            // and override a section this engine blanked.
            delete shadowedDef.guidance;
            const dispose = agent.ctx.tools.register(shadowedDef, getRegistrationOptions(toolName));
            entry.tools.set(toolName, { baseDef, dispose });
          }
        }
      }
    } finally {
      syncing--;
    }
  };

  shadowCtx.on('agent/created', async ({ agent }) => {
    await enqueue(() => withPresetKey((key) => syncAgentsWithKey([agent], key)));
  });

  shadowCtx.on('session/event', (session, event) => {
    if (disposed || event?.type !== 'agent-preset/selected') return;
    const agent = shadowCtx.agents.get(session.id);
    if (agent === undefined) return;
    if (shadowCtx.agentPresets.composedPreset(agent.ctx) !== presetId) {
      syncing++;
      try {
        detachAgent(agent);
      } finally {
        syncing--;
      }
      return;
    }
    void enqueue(() => withPresetKey((key) => syncAgentsWithKey([agent], key))).catch((error) => {
      warned(`${loggerPrefix}: failed to sync shadows on preset select: ${String(error)}`);
    });
  });

  shadowCtx.on('tools/change', () => {
    if (disposed || syncing > 0 || tracked.size === 0 || changeScheduled) return;
    changeScheduled = true;
    queueMicrotask(() => {
      changeScheduled = false;
      if (disposed || tracked.size === 0) return;
      const remaining = [];
      syncing++;
      try {
        for (const agent of [...tracked.keys()]) {
          if (shadowCtx.agentPresets.composedPreset(agent.ctx) !== presetId) {
            detachAgent(agent);
          } else {
            remaining.push(agent);
          }
        }
      } finally {
        syncing--;
      }
      if (remaining.length === 0) return;
      void enqueue(() => withPresetKey((key) => syncAgentsWithKey(remaining, key))).catch((error) => {
        warned(`${loggerPrefix}: failed to sync shadows on tools/change: ${String(error)}`);
      });
    });
  });

  shadowCtx.on('agent/disposed', ({ agent }) => {
    syncing++;
    try {
      detachAgent(agent);
    } finally {
      syncing--;
    }
  });

  shadowCtx.effect(() => () => {
    disposed = true;
    syncing++;
    try {
      for (const agent of [...tracked.keys()]) {
        detachAgent(agent);
      }
    } finally {
      syncing--;
    }
  }, `${loggerPrefix}.shadow-cleanup`);

  // Attach to any already-live agents after apply() finishes (never acquireScope synchronously in apply()).
  queueMicrotask(() => {
    if (disposed) return;
    const live = shadowCtx.agents.list().filter(
      (agent) => shadowCtx.agentPresets.composedPreset(agent.ctx) === presetId,
    );
    if (live.length === 0) return;
    void enqueue(() => withPresetKey((key) => syncAgentsWithKey(live, key))).catch((error) => {
      warned(`${loggerPrefix}: failed to attach live agents: ${String(error)}`);
    });
  });
}
