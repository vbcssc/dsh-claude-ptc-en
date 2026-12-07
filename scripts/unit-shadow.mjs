/**
 * Validate `mountToolShadow` against a fake `shadowCtx` — PTC variant.
 *
 * Under PTC every tool stays registered; the executor only moves them behind
 * `run_code`. So this test asserts the opposite of the old Python-only one: the
 * file and shell tools must all be present, and their descriptions must stay
 * short enough to survive the executor's one-line JSDoc collapse
 * (`description.replace(/\s+/g, ' ')`).
 *
 * No session, no model call.
 * @module dsh-claude-pyptc-en/scripts/unit-shadow
 */

import { mountToolShadow } from '../shadow.js';
import { SHADOWED_PROMPT_SECTIONS, TOOL_DESCRIPTION_BUILDERS } from '../tool-descriptions.js';

const PRESET_ID = 'claude-pyptc';
const AGENT_PRESET_ID = 'claude-pyptc';

/** Tools PTC keeps in the catalog: removing one removes it from the SDK the model programs against. */
const MUST_EXIST = ['read', 'write', 'edit', 'glob', 'grep', 'bash', 'code_search', 'python_run'];

/** The collapse turns multi-paragraph prose into one unreadable line; keep entries terse. */
const MAX_DESCRIPTION_CHARS = 400;

const OCD_TOOLS = ['ocd_flash', 'ocd_read', 'ocd_reset', 'ocd_session', 'ocd_raw'];

/** Base definition with a placeholder description, proving the shadow replaced it. */
function baseTool(name) {
  return { name, description: `BASE ${name}`, inputSchema: { type: 'object' } };
}

function buildHarness() {
  const baseTools = new Map();
  for (const name of Object.keys(TOOL_DESCRIPTION_BUILDERS)) {
    baseTools.set(name, baseTool(name));
  }

  const registered = [];
  const sections = [];
  const listeners = new Map();

  const agent = {
    ctx: {
      tools: {
        register(def, options) {
          registered.push({ name: def.name, description: def.description, options });
          return () => {};
        },
      },
      systemPrompt: {
        section(spec) {
          sections.push(spec);
          return () => {};
        },
      },
      effect(fn) {
        const dispose = fn();
        return () => { if (typeof dispose === 'function') dispose(); };
      },
    },
  };

  const shadowCtx = {
    logger: { warn() {}, info() {} },
    get() { return undefined; },
    tools: {
      get(name) { return baseTools.get(name); },
      register() { throw new Error('must not register tools in the preset scope'); },
    },
    systemPrompt: { getSectionOrder: () => 100 },
    agents: { list: () => [agent], get: () => agent },
    agentPresets: {
      composedPreset: () => AGENT_PRESET_ID,
      acquireScope: async () => ({
        key: 'test-scope',
        [Symbol.asyncDispose]: async () => {},
      }),
    },
    on(event, handler) {
      listeners.set(event, handler);
      return () => {};
    },
    inject(_deps, fn) { fn(shadowCtx); },
    effect(fn) {
      const dispose = fn();
      return () => { if (typeof dispose === 'function') dispose(); };
    },
  };

  return { shadowCtx, registered, sections };
}

const { shadowCtx, registered, sections } = buildHarness();

mountToolShadow(shadowCtx, {
  presetId: PRESET_ID,
  builders: TOOL_DESCRIPTION_BUILDERS,
  sections: SHADOWED_PROMPT_SECTIONS,
  // `write` is registered by `dsh-write-eol` in the agent scope, so its
  // description rides the `tool:write` section instead of a shadow.
  yieldedTools: { write: TOOL_DESCRIPTION_BUILDERS.write },
  loggerPrefix: 'claude-pyptc-prompt',
});

await new Promise((resolve) => setTimeout(resolve, 50));

const failures = [];
const check = (ok, message) => { if (!ok) failures.push(message); };

const names = registered.map((r) => r.name).sort();
const expected = Object.keys(TOOL_DESCRIPTION_BUILDERS).filter((n) => n !== 'write').sort();
check(
  JSON.stringify(names) === JSON.stringify(expected),
  `registered tools mismatch\n  expected: ${expected.join(',')}\n  actual:   ${names.join(',')}`,
);

// The whole point of switching to PTC: these are back in the catalog.
for (const name of MUST_EXIST) {
  check(Object.hasOwn(TOOL_DESCRIPTION_BUILDERS, name), `${name} must have a description builder under PTC`);
  if (name !== 'write') {
    check(names.includes(name), `${name} must be shadowed (PTC keeps it in the catalog)`);
  }
}

for (const record of registered) {
  check(record.description !== `BASE ${record.name}`, `${record.name} description was not shadowed`);
  const withoutQuotedMarker = record.description.replace(/`省略第 a-b 行`/g, '');
  check(
    !/[\u4e00-\u9fff]/.test(withoutQuotedMarker),
    `${record.name} description contains CJK (Chinese text leaked into the English preset)`,
  );
  check(
    record.description.length <= MAX_DESCRIPTION_CHARS,
    `${record.name} description is ${record.description.length} chars; the JSDoc collapse turns anything past ${MAX_DESCRIPTION_CHARS} into an unreadable line`,
  );
  check(
    !record.description.includes('\n'),
    `${record.name} description has newlines; they collapse to spaces in the SDK catalog`,
  );
}

for (const name of OCD_TOOLS) {
  const record = registered.find((r) => r.name === name);
  check(record !== undefined, `${name} was not registered`);
}

// The lead section is the only place the model is told how to embed code in a
// program. A backtick inside a template literal closes it early, and a `${...}`
// is evaluated rather than copied; both failures point at a line that was fine.
{
  const { SECTION_TEXT } = await import('../ptc-lead.js');
  check(/closes the template/.test(SECTION_TEXT),
    'ptc-lead must warn that a backtick inside an embedded text closes the template early');
  check(/evaluated instead of copied/.test(SECTION_TEXT),
    'ptc-lead must warn that ${...} in embedded text is evaluated, not copied');
  check(/lines\.join/.test(SECTION_TEXT),
    'ptc-lead must show the array-of-quoted-lines form as the safe carrier');
  check(/Expected '\]', got '\)'/.test(SECTION_TEXT),
    'ptc-lead must name the error shapes so the symptom maps back to the cause');
  check(/tools\.read/.test(SECTION_TEXT),
    'ptc-lead must say to read an existing file instead of retyping it into a literal');
}

const sectionNames = sections.map((s) => s.name).sort();
check(
  JSON.stringify(sectionNames) === JSON.stringify([...SHADOWED_PROMPT_SECTIONS.map((s) => s.name)].sort()),
  `shadowed sections mismatch: ${sectionNames.join(',')}`,
);
// Under PTC the tool plugins still register their prose sections, so every
// shadowed one is blank except `tool:write`, which carries the yielded description.
const writeSection = sections.find((s) => s.name === 'tool:write');
check(
  writeSection !== undefined && typeof writeSection.text === 'string' && writeSection.text.length > 0,
  'tool:write must carry the yielded write description',
);
for (const section of sections) {
  if (section.name === 'tool:write') continue;
  check(section.text === '' || typeof section.text === 'function',
    `${section.name} must be blanked; its prose is superseded by the SDK catalog`);
}

if (failures.length > 0) {
  console.error('FAIL');
  for (const message of failures) console.error(' - ' + message);
  process.exit(1);
}
const longest = registered.reduce((a, b) => (a.description.length >= b.description.length ? a : b));
console.log('PASS');
console.log(`  tools: ${registered.length} shadowed, incl. the full file/shell set PTC keeps`);
console.log(`  sections: ${sections.length} (${sections.filter((s) => s.text === '').length} blanked + tool:write)`);
console.log(`  longest description: ${longest.name} at ${longest.description.length} chars`);
