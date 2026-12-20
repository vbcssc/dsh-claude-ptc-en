/**
 * Validate `mountToolShadow` against a fake `shadowCtx` — PTC variant.
 *
 * Under PTC every registered tool stays in the catalog; the executor only moves
 * it behind `run_code`. This preset turns `read` and `write` off in its
 * `tool-fs` row, so those must have no builders and `read_full` must be present.
 * The file and shell tools that remain need descriptions short enough to
 * survive the executor's one-line JSDoc collapse
 * (`description.replace(/\s+/g, ' ')`).
 *
 * No session, no model call.
 * @module dsh-claude-ptc-en/scripts/unit-shadow
 */

import { mountToolShadow } from '../shadow.js';
import { SHADOWED_PROMPT_SECTIONS, TOOL_DESCRIPTION_BUILDERS } from '../tool-descriptions.js';

const PRESET_ID = 'claude-ptc';
const AGENT_PRESET_ID = 'claude-ptc';

/** Tools PTC keeps in the catalog: removing one removes it from the SDK the model programs against. */
const MUST_EXIST = ['read_full', 'edit', 'glob', 'grep', 'msys_bash', 'code_search'];

/** Tools this preset removes from `tool-fs`; they must have no shadow builders. */
const MUST_NOT_EXIST = ['read', 'write'];

/** The collapse turns multi-paragraph prose into one unreadable line; keep entries terse. */
const MAX_DESCRIPTION_CHARS = 400;

const OCD_TOOLS = ['ocd_flash', 'ocd_read', 'ocd_reset', 'ocd_session', 'ocd_raw'];

/** Base definition with a placeholder description, proving the shadow replaced it. */
function baseTool(name) {
  return {
    name,
    description: `BASE ${name}`,
    inputSchema: { type: 'object' },
    guidance: { order: 'TOOL_EDIT', text: 'BASE guidance' },
  };
}

function buildHarness() {
  const baseTools = new Map();
  for (const name of Object.keys(TOOL_DESCRIPTION_BUILDERS)) {
    baseTools.set(name, baseTool(name));
  }

  const registered = [];
  const sections = [];
  const listeners = new Map();
  const getCalls = [];
  const baseDefinitionScopes = [];

  const agent = {
    ctx: {
      tools: {
        register(def, options) {
          registered.push({
            name: def.name,
            description: def.description,
            guidance: def.guidance,
            options,
          });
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
      // A selected PTC root resolves only its program entry through tools.get().
      get(name) {
        getCalls.push(name);
        return name === 'run_code' ? { name: 'run_code' } : undefined;
      },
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

  const baseDefinitions = (scope) => {
    baseDefinitionScopes.push(scope);
    return [...baseTools.values()];
  };

  return { shadowCtx, registered, sections, baseDefinitions, getCalls, baseDefinitionScopes };
}

const { shadowCtx, registered, sections, baseDefinitions, getCalls, baseDefinitionScopes } = buildHarness();

mountToolShadow(shadowCtx, {
  presetId: PRESET_ID,
  builders: TOOL_DESCRIPTION_BUILDERS,
  sections: SHADOWED_PROMPT_SECTIONS,
  loggerPrefix: 'claude-ptc-prompt',
  baseDefinitions,
});

await new Promise((resolve) => setTimeout(resolve, 50));

const failures = [];
const check = (ok, message) => { if (!ok) failures.push(message); };

const names = registered.map((r) => r.name).sort();
const expected = Object.keys(TOOL_DESCRIPTION_BUILDERS).sort();
check(
  JSON.stringify(names) === JSON.stringify(expected),
  `registered tools mismatch\n  expected: ${expected.join(',')}\n  actual:   ${names.join(',')}`,
);
check(
  !getCalls.some((name) => name !== 'run_code'),
  'under a PTC root, base definitions must come from the registry bindings, not tools.get()',
);
check(
  baseDefinitionScopes.includes('test-scope'),
  'base definitions must be requested for the preset scope key',
);

// The whole point of switching to PTC: these are in the catalog.
for (const name of MUST_EXIST) {
  check(Object.hasOwn(TOOL_DESCRIPTION_BUILDERS, name), `${name} must have a description builder under PTC`);
  check(names.includes(name), `${name} must be shadowed (PTC keeps it in the catalog)`);
}

for (const name of MUST_NOT_EXIST) {
  check(!Object.hasOwn(TOOL_DESCRIPTION_BUILDERS, name), `${name} must have no description builder: this preset disables ${name}`);
  check(!names.includes(name), `${name} must not be shadowed: this preset disables ${name}`);
}
check(
  !SHADOWED_PROMPT_SECTIONS.some((s) => s.name === 'tool:read' || s.name === 'tool:write'),
  'tool:read and tool:write must not be shadowed: read and write are disabled',
);

const readFull = registered.find((r) => r.name === 'read_full');
check(
  readFull !== undefined && /page/i.test(readFull.description),
  'read_full description must describe paged reads',
);
check(
  readFull !== undefined
    && /Read one UTF-8 file by page/.test(readFull.description)
    && /once per file or page from your program/.test(readFull.description),
  'read_full description must describe single-file paged reads and calling once per file or page',
);
check(
  readFull !== undefined
    && /Omit page = page 1 only, NOT the whole file/.test(readFull.description)
    && /Pages are 1\.\.totalPages/.test(readFull.description)
    && /in ascending order/.test(readFull.description)
    && /out-of-range page returns ok:false with reason page_out_of_range/.test(readFull.description),
  'read_full description must state the page range, ascending order, ok:false out-of-range result, and that omitting page is page 1 only',
);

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
    record.guidance === undefined,
    `${record.name} shadow kept guidance; registering it in the agent scope would override the blanked section`,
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
  check(/write_file/.test(SECTION_TEXT),
    'ptc-lead must name write_file as the way to write file content');
  check(/does not prevent that/.test(SECTION_TEXT),
    'ptc-lead must say String.raw does NOT stop a backtick from ending the template');
  check(/is never interpolated/.test(SECTION_TEXT),
    'ptc-lead must say a ${...} inside a lines entry is literal, not interpolated');
  check(/trailingNewline/.test(SECTION_TEXT),
    'ptc-lead must document trailingNewline');
  check(/Expected '\]', got '\)'/.test(SECTION_TEXT),
    'ptc-lead must name the error shapes so the symptom maps back to the cause');
  check(/tools\.read_full/.test(SECTION_TEXT),
    'ptc-lead must say to read an existing file with tools.read_full instead of retyping it into a literal');
  check(!/tools\.read(?!_)/.test(SECTION_TEXT),
    'ptc-lead must not name tools.read, which this preset disables');
  check(/no `read` or `write` tool/.test(SECTION_TEXT),
    'ptc-lead must say read and write are not mounted');
  check(/one file per call/.test(SECTION_TEXT),
    'ptc-lead must say read_full and write_file handle one file per call');
  check(/page_out_of_range/.test(SECTION_TEXT) && /ok: false/.test(SECTION_TEXT),
    'ptc-lead must say out-of-range pages return ok:false with page_out_of_range');
  check(/in ascending order/.test(SECTION_TEXT) && /never pass a higher page/.test(SECTION_TEXT),
    'ptc-lead must tell the model to read pages in ascending order within totalPages');
  check(/omitting `page` reads page 1 only, not the whole file/.test(SECTION_TEXT),
    'ptc-lead must say omitting page reads page 1 only, not the whole file');
}

const sectionNames = sections.map((s) => s.name).sort();
check(
  JSON.stringify(sectionNames) === JSON.stringify([...SHADOWED_PROMPT_SECTIONS.map((s) => s.name)].sort()),
  `shadowed sections mismatch: ${sectionNames.join(',')}`,
);
// Under PTC the tool plugins still register their prose sections, so every
// shadowed one is blank.
for (const section of sections) {
  check(section.text === '' || typeof section.text === 'function',
    `${section.name} must be blanked; its prose is superseded by the SDK catalog`);
}


// A preset bundle resolves from a checkout with no node_modules, so a bare
// specifier import makes the module fail to load and the whole preset vanishes
// from the roster with no per-plugin error. Every shipped module must import
// only node: builtins and relative paths.
{
  const fs = await import('node:fs')
  const path = await import('node:path')
  const root = path.dirname(path.dirname(fs.realpathSync(new URL(import.meta.url))))
  const files = fs.readdirSync(root).filter((f) => f.endsWith('.js'))
  for (const file of files) {
    const src = fs.readFileSync(path.join(root, file), 'utf8')
    const specifiers = [...src.matchAll(/^\s*import\s[^'"]*['"]([^'"]+)['"]/gm)].map((m) => m[1])
    for (const spec of specifiers) {
      const ok = spec.startsWith('node:') || spec.startsWith('./') || spec.startsWith('../')
      check(ok, `${file} imports "${spec}"; a preset bundle has no node_modules, so a bare specifier makes the whole preset fail to load`)
    }
  }
}


// No Python interpreter in this preset, by design. A mounted python_run reads as
// "the real language is Python" and the model loops on embedding scripts into
// template literals. Assert the removal across patch, descriptions and prompt.
{
  const fs = await import('node:fs')
  const path = await import('node:path')
  const root = path.dirname(path.dirname(fs.realpathSync(new URL(import.meta.url))))

  const patch = fs.readFileSync(path.join(root, 'cordis.patch.yml'), 'utf8')
  const pythonRow = patch.split('\n').findIndex((l) => l.includes('dsh-tool-python'))
  check(pythonRow >= 0, 'cordis.patch.yml must still name dsh-tool-python, disabled rather than absent')
  if (pythonRow >= 0) {
    const next = patch.split('\n').slice(pythonRow + 1, pythonRow + 3).join('\n')
    check(/disabled:\s*true/.test(next), 'tool-python must be disabled: true')
  }
  const guardRow = patch.split('\n').findIndex((l) => l.includes('dsh-qiushi/python-guard'))
  if (guardRow >= 0) {
    const next = patch.split('\n').slice(guardRow + 1, guardRow + 3).join('\n')
    check(/disabled:\s*true/.test(next),
      'qiushi-python-guard must be disabled: its denial message points at python_run, which this preset does not mount')
  }

  check(!Object.hasOwn(TOOL_DESCRIPTION_BUILDERS, 'python_run'),
    'python_run must have no description builder: the tool is not mounted')
  check(!SHADOWED_PROMPT_SECTIONS.some((s) => s.name === 'tool:python_run'),
    'tool:python_run must not be shadowed: no plugin registers that section here')

  const prompt = fs.readFileSync(path.join(root, 'prompt-text.js'), 'utf8')
  check(!prompt.includes('python_run'), 'prompt-text.js must not name python_run')
  check(/call read_full once per file from your program/.test(prompt),
    'prompt-text.js must tell the model to call read_full once per file from the program')
  check(/instead of expecting one call to carry several paths/.test(prompt),
    'prompt-text.js must say one read_full call carries one path, not several')
  check(/Always check ok/.test(prompt),
    'prompt-text.js must tell the model to check ok')
  check(/page_out_of_range/.test(prompt),
    'prompt-text.js must name page_out_of_range as the out-of-range result')
  check(/Omitting page reads page 1 only, not the whole file/.test(prompt),
    'prompt-text.js must say omitting page reads page 1 only, not the whole file')
  check(/in ascending order/.test(prompt),
    'prompt-text.js must tell the model to read pages in ascending order')
  const lead = fs.readFileSync(path.join(root, 'ptc-lead.js'), 'utf8')
  check(!lead.includes('python_run'), 'ptc-lead.js must not name python_run')
}


// `read` and `write` are off in the preset's tool-fs row: reading goes through
// read_full (profile bundle dsh-read-full) and writing through write_file.
{
  const fs = await import('node:fs')
  const path = await import('node:path')
  const root = path.dirname(path.dirname(fs.realpathSync(new URL(import.meta.url))))
  const patch = fs.readFileSync(path.join(root, 'cordis.patch.yml'), 'utf8')
  const start = patch.indexOf('- id: tool-fs\n')
  const end = patch.indexOf('- id: tool-fs-search', start)
  const block = start >= 0 && end > start ? patch.slice(start, end) : ''
  check(block.length > 0, 'cordis.patch.yml must still mount a tool-fs row')
  check(/^\s+read:\s*false\b/m.test(block), 'tool-fs must set read: false so the model uses read_full')
  check(/^\s+write:\s*false\b/m.test(block), 'tool-fs must set write: false so the model uses write_file')
  check(/^\s+applyPatch:\s*false\b/m.test(block), 'tool-fs must keep applyPatch: false')
  check(!/^\s+edit:\s*false\b/m.test(block), 'tool-fs must leave edit enabled')
}


// The PTC root registry is shared with the shadow row through a group isolate:
// under a PTC root `ctx.tools.get()` resolves only run_code, so the shadow engine
// reads base definitions from the registry's bindings instead.
{
  const fs = await import('node:fs')
  const path = await import('node:path')
  const root = path.dirname(path.dirname(fs.realpathSync(new URL(import.meta.url))))
  const patch = fs.readFileSync(path.join(root, 'cordis.patch.yml'), 'utf8')
  const catalog = fs.readFileSync(path.join(root, 'ptc-catalog.js'), 'utf8')
  const index = fs.readFileSync(path.join(root, 'index.js'), 'utf8')
  check(/isolate:\s*\n\s+claudePtcRegistry:\s*true/.test(patch),
    'cordis.patch.yml must give the prompt and catalog rows an isolated claudePtcRegistry service')
  check(/ctx\.provide\(REGISTRY_SERVICE,\s*registry\)/.test(catalog),
    'ptc-catalog must provide its registry as claudePtcRegistry for the shadow engine')
  check(/baseDefinitions:/.test(index),
    'index.js must pass baseDefinitions to mountToolShadow')
}

// write_file must not let the model grant itself wider file access.
// It accepts sandbox_permissions, but only the approval seam may turn that into
// a widened policy, and only with a justification.
{
  const fs = await import('node:fs')
  const path = await import('node:path')
  const root = path.dirname(path.dirname(fs.realpathSync(new URL(import.meta.url))))
  const src = fs.readFileSync(path.join(root, 'write-file.js'), 'utf8')

  check(/name: 'write_file'/.test(src),
    'write-file must register the single-file write_file tool')
  check(!/MAX_FILES|name: 'batch_write_files'/.test(src),
    'write_file must handle one file per call, not a batch')
  check(/approval\.request/.test(src),
    'write-file must raise an approval request before widening the sandbox, not accept the mode from the model')
  check(/requires justification/.test(src),
    'write-file must reject sandbox_permissions without a justification')
  check(/sandboxPolicy\.resolve/.test(src),
    'write-file must resolve the standing policy so the sandboxing backend can fence the write')
  check(/ctx\.fs\.writeText\(target, text, undefined, exec\.signal, policy\)/.test(src),
    'writeText must receive the resolved policy; without it the backend fences by the session default and a write outside the workspace fails')
  check(src.includes("export const inject = ['tools', 'fs', 'sandboxPolicy']"),
    'the plugin must inject sandboxPolicy, or resolve() is a crash rather than a read')
}

const longest = registered.reduce((a, b) => (a.description.length >= b.description.length ? a : b));
console.log('PASS');
console.log(`  tools: ${registered.length} shadowed, incl. the full file/shell set PTC keeps`);
console.log(`  sections: ${sections.length} (${sections.filter((s) => s.text === '').length} blanked)`);
console.log(`  longest description: ${longest.name} at ${longest.description.length} chars`);

// The tool that removes the failure class must itself be wired: patch row present,
// package export resolvable, and joinLines producing the promised bytes.
{
  const pkg = JSON.parse(await import('node:fs').then(m => m.readFileSync(new URL('../package.json', import.meta.url), 'utf8')));
  check(pkg.exports['./write-file'] === './write-file.js',
    'package.json must export ./write-file so the patch row resolves');
  check(pkg.files.includes('write-file.js'), 'write-file.js must be in package files');
  const patch = await import('node:fs').then(m => m.readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8'));
  check(/dsh-claude-ptc-en\/write-file/.test(patch),
    'cordis.patch.yml must mount the write-file plugin');
}

{
  const { joinLines } = await import('../join-lines.js');
  const lines = ['a`b', 'c${d}', 'e\\f'];
  const got = joinLines(lines, true);
  check(got === 'a`b\nc${d}\ne\\f\n', `joinLines must preserve backticks, ${'${'} and backslashes verbatim; got ${JSON.stringify(got)}`);
  check(joinLines(['x'], false) === 'x', 'trailingNewline:false must not append a newline');
  check(joinLines([], true) === '', 'an empty line array must produce empty content, not a stray newline');
}

if (failures.length > 0) {
  console.error('FAIL');
  for (const message of failures) console.error(' - ' + message);
  process.exit(1);
}
