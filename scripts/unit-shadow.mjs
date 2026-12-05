/**
 * Validate `mountToolShadow` against a fake `shadowCtx` — Python-only variant.
 *
 * Same harness shape as `dsh-claude-preset/scripts/unit-shadow.mjs`, with the
 * assertions this preset actually needs: none of the six disabled tools may be
 * shadowed, `python_run` must carry the subprocess and exit-code guidance the
 * whole tool face now depends on, and the git guidance must have moved into it
 * rather than having been dropped with `bash`.
 *
 * No session, no model call.
 * @module dsh-claude-pyptc-en/scripts/unit-shadow
 */

import { mountToolShadow } from '../shadow.js';
import { SHADOWED_PROMPT_SECTIONS, TOOL_DESCRIPTION_BUILDERS } from '../tool-descriptions.js';

const PRESET_ID = 'claude-pyptc';
const AGENT_PRESET_ID = 'claude-pyptc';

/** Tools this preset must not expose, and therefore must not shadow. */
const DISABLED_TOOLS = ['read', 'write', 'edit', 'bash', 'pwsh', 'glob', 'grep'];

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
  // Empty, matching `index.js`: `tool-fs` runs with `write: false`, so
  // `dsh-write-eol` never installs its wrapper and there is no yielded tool.
  yieldedTools: {},
  loggerPrefix: 'claude-code-pyptc-prompt',
});

await new Promise((resolve) => setTimeout(resolve, 50));

const failures = [];
const check = (ok, message) => { if (!ok) failures.push(message); };

const names = registered.map((r) => r.name).sort();
const expected = [...Object.keys(TOOL_DESCRIPTION_BUILDERS)].sort();
check(
  JSON.stringify(names) === JSON.stringify(expected),
  `registered tools mismatch\n  expected: ${expected.join(',')}\n  actual:   ${names.join(',')}`,
);

for (const name of DISABLED_TOOLS) {
  check(!names.includes(name), `${name} must not be shadowed: this preset does not mount it`);
  check(!Object.hasOwn(TOOL_DESCRIPTION_BUILDERS, name), `${name} must not have a description builder`);
}

for (const record of registered) {
  check(record.description !== `BASE ${record.name}`, `${record.name} description was not shadowed`);
  // The only Chinese in an English preset is the literal truncation marker
  // `code_search` emits; anything else is text that leaked in untranslated.
  const withoutQuotedMarker = record.description.replace(/`省略第 a-b 行`/g, '');
  check(
    !/[\u4e00-\u9fff]/.test(withoutQuotedMarker),
    `${record.name} description contains CJK (Chinese text leaked into the English preset)`,
  );
}

const python = registered.find((r) => r.name === 'python_run');
check(python !== undefined, 'python_run must be shadowed');
if (python !== undefined) {
  const text = python.description;
  check(/subprocess\.run/.test(text), 'python_run description must show subprocess.run for commands');
  check(/returncode/.test(text), 'python_run description must tell the model to print the exit code');
  check(/encoding='utf-8'/.test(text), 'python_run description must require an explicit utf-8 encoding');
  check(/open\(/.test(text), 'python_run description must show how to read and write files');
  check(/no `bash`/.test(text), 'python_run description must say bash is absent');
  check(/Committing changes with git/.test(text), 'the git guidance must live in python_run, not vanish with bash');
  check(!/`bash` for/.test(text), 'python_run must not point at a bash tool that does not exist');
  // python_run can search contents, and a model reading that fact as permission
  // will route content searches here instead of code_search. The description has
  // to keep both halves: the directory/one-file/measure job, and the explicit
  // refusal to locate symbols with rglob + re.
  check(/Do NOT search source contents here/.test(text),
    'python_run must explicitly refuse to locate symbols, or content search leaks in');
  check(/not for locating/.test(text),
    'the `re` mention must be confined to measuring, never locating');
  check(/Which tool for which question/.test(text),
    'python_run must carry the two-way split between enumerating and searching');
}

const codeSearch = registered.find((r) => r.name === 'code_search');
check(codeSearch !== undefined, 'code_search must be shadowed');
if (codeSearch !== undefined) {
  const text = codeSearch.description;
  // The single-type reading of `include` is what sends a model back to Python
  // for a five-extension sweep. The brace form has to be stated, not implied.
  check(/\*\.\{c,h,md,py\}/.test(text),
    'code_search must show that include takes a brace alternation, not one type per call');
  check(/The same rule binds/.test(text),
    'code_search must counter the python_run rglob + re route in its own description');
}

for (const name of OCD_TOOLS) {
  const record = registered.find((r) => r.name === name);
  check(record !== undefined, `${name} was not registered`);
  if (record === undefined) continue;
  check(/IMPORTANT/.test(record.description), `${name} description lacks an IMPORTANT section`);
  check(/Wrong turns to avoid/.test(record.description), `${name} description lacks a "Wrong turns to avoid" section`);
  check(/Usage:\n/.test(record.description), `${name} description lacks a Usage: list`);
}

const sectionNames = sections.map((s) => s.name).sort();
check(
  JSON.stringify(sectionNames) === JSON.stringify([...SHADOWED_PROMPT_SECTIONS.map((s) => s.name)].sort()),
  `shadowed sections mismatch: ${sectionNames.join(',')}`,
);
for (const gone of ['tool:read', 'tool:write', 'tool:edit', 'tool:bash', 'tool:pwsh']) {
  check(!sectionNames.includes(gone), `${gone} must not be shadowed: no plugin registers it here`);
}
check(
  sections.every((s) => s.text === ''),
  'every shadowed section must be empty; this preset has no yielded tool to carry text',
);

if (failures.length > 0) {
  console.error('FAIL');
  for (const message of failures) console.error(' - ' + message);
  process.exit(1);
}
console.log('PASS');
console.log(`  tools: ${registered.length} shadowed, none of ${DISABLED_TOOLS.length} disabled tools present`);
console.log(`  sections: ${sections.length} (${sections.filter((s) => s.text === '').length} emptied)`);
console.log(`  python_run: ${python.description.length} chars, carries subprocess + git guidance`);
