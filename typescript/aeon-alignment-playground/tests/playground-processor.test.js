import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { canonicalize } from '@altopelago/aeon-canonical';
import { compile } from '@altopelago/aeon-core';

import fixtures from '../fixtures/playground-parity.json' with { type: 'json' };
import { processWithRustWasm, processWithTypeScriptCore } from '../src/playground-processor.js';
import { parseSchemaText, schemaToAeon } from '../src/schema-codec.js';
import { seedSchemaFromAeonSource } from '../src/schema-seed.js';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const LOCAL_WASM_ARTIFACT = resolve(
  TEST_DIR,
  process.env.AEON_LOCAL_WASM_ARTIFACT ?? '../../../../aeon/implementations/typescript/packages/wasm/pkg/aeon_wasm_bg.wasm',
);

const PACKAGE_WASM_ARTIFACT = resolve(
  dirname(fileURLToPath(import.meta.resolve('@altopelago/aeon-wasm'))),
  '../pkg/aeon_wasm_bg.wasm',
);

const testLocalWasm = process.env.AEON_TEST_LOCAL === '1';
// The WASM loader retains the first instance in this process.
const { loadAeonWasm } = await import(testLocalWasm
  ? pathToFileURL(resolve(dirname(LOCAL_WASM_ARTIFACT), '../dist/index.js')).href
  : '@altopelago/aeon-wasm');
const wasmRuntime = await loadAeonWasm(readFileSync(testLocalWasm ? LOCAL_WASM_ARTIFACT : PACKAGE_WASM_ARTIFACT));
const wasmLabel = testLocalWasm ? 'local rust wasm' : 'package rust wasm';

function referenceGraph(source) {
  const result = compile(source);
  assert.deepEqual(result.errors, []);
  return result.events
    .filter(event => ['CloneReference', 'PointerReference'].includes(event.value.type))
    .map(event => ({ path: event.normalizedPath, kind: event.value.type, target: event.value.path }))
    .sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

function buildOptions(validationMode) {
  return {
    validationMode,
    maxSeparatorDepth: 8,
    maxAttributeDepth: 1,
    maxGenericDepth: 1,
    materializationMode: 'all',
    finalizeScope: 'payload',
    includePaths: [],
  };
}

for (const fixture of fixtures) {
  test(`typescript playground parity: ${fixture.name}`, async () => {
    const result = await processWithTypeScriptCore(
      fixture.source,
      buildOptions(fixture.validationMode),
    );

    for (const expected of fixture.canonicalContains ?? []) {
      assert.match(result.canonical.text, new RegExp(expected.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    }

    assert.equal(result.engine, 'typescript');
    assert.equal(result.ok, (fixture.errorCodes ?? []).length === 0);
    assert.deepEqual(
      result.errors.map((error) => error.code),
      fixture.errorCodes ?? [],
    );
    assert.deepEqual(
      result.warnings.map((warning) => warning.code),
      fixture.warningCodes ?? [],
    );
    assert.deepEqual(
      result.events.map((event) => event.path),
      fixture.eventPaths ?? [],
    );
    assert.deepEqual(
      result.events.map((event) => event.valueType),
      fixture.eventTypes ?? [],
    );
    if ('finalizedDocument' in fixture) {
      assert.deepEqual(result.finalized.document, fixture.finalizedDocument);
    }
    const roundTrip = await processWithTypeScriptCore(result.canonical.text, buildOptions(fixture.validationMode));
    assert.equal(roundTrip.canonical.text, result.canonical.text);
    assert.deepEqual(roundTrip.finalized, result.finalized);
    assert.deepEqual(roundTrip.errors.map(error => error.code), result.errors.map(error => error.code));
  });

  if (fixture.canonicalReferenceRoundTrip) {
    test(`canonical reference round-trip: ${fixture.name}`, async () => {
      const options = buildOptions(fixture.validationMode);
      const original = await processWithTypeScriptCore(fixture.source, options);
      const reparsed = await processWithTypeScriptCore(original.canonical.text, options);
      assert.deepEqual(reparsed.finalized, original.finalized);
      assert.deepEqual(reparsed.errors.map(error => error.code), original.errors.map(error => error.code));
      assert.deepEqual(referenceGraph(original.canonical.text), referenceGraph(fixture.source));
    });
  }
}

for (const fixture of fixtures) {
  const comparison = fixture.diagnosticDifferences ? 'preserves documented diagnostic differences' : 'matches typescript playground output';
  test(`${wasmLabel} ${comparison}: ${fixture.name}`, async () => {
    const options = buildOptions(fixture.validationMode);
    const typescript = await processWithTypeScriptCore(fixture.source, options);
    const rust = await processWithRustWasm(
      fixture.source,
      options,
      wasmRuntime,
    );
    assert.deepEqual(rust.ok, typescript.ok);
    assert.deepEqual(rust.canonical, typescript.canonical);
    assert.deepEqual(rust.finalized, typescript.finalized);
    assert.deepEqual(rust.annotations, typescript.annotations);
    assert.deepEqual(rust.events, typescript.events);
    if (fixture.canonicalReferenceRoundTrip) {
      const reparsed = await processWithRustWasm(rust.canonical.text, options, wasmRuntime);
      assert.deepEqual(reparsed.finalized, rust.finalized);
      assert.deepEqual(reparsed.errors.map(error => error.code), rust.errors.map(error => error.code));
      assert.equal(reparsed.canonical.text, rust.canonical.text);
      assert.deepEqual(referenceGraph(rust.canonical.text), referenceGraph(fixture.source));
    }
    if (fixture.diagnosticDifferences) {
      // Keep the known wording/range difference visible in the comparison UI.
      // Assert it explicitly instead of deleting messages/spans from normalization.
      const stable = ({ code, path, phase }) => ({ code, path, phase });
      assert.deepEqual(rust.errors.map(stable), typescript.errors.map(stable));
      assert.deepEqual(rust.warnings, typescript.warnings);
      assert.equal(rust.errors.length, 1);
      assert.equal(rust.errors[0].message, fixture.diagnosticDifferences.rustMessage);
      assert.equal(typescript.errors[0].message, fixture.diagnosticDifferences.typescriptMessage);
      assert.equal(rust.errors[0].span.start.column, fixture.diagnosticDifferences.rustStartColumn);
      assert.equal(typescript.errors[0].span.start.column, fixture.diagnosticDifferences.typescriptStartColumn);
      assert.deepEqual(rust.errors[0].span.end, typescript.errors[0].span.end);
    } else {
      assert.deepEqual(rust.diagnostics, typescript.diagnostics);
    }
  });}

test('canonical default chooses the smallest eligible key and rejects authored forward references', async () => {
  const source = 'd=3\nc=2\nb=~c\na=1';
  const options = buildOptions('transport');
  for (const process of [
    input => processWithTypeScriptCore(input, options),
    input => processWithRustWasm(input, options, wasmRuntime),
  ]) {
    const result = await process(source);
    assert.equal(result.ok, true);
    assert.ok(result.canonical.text.endsWith('a = 1\nc = 2\nb = ~c\nd = 3\n'));
    assert.deepEqual(referenceGraph(result.canonical.text), referenceGraph(source));
    assert.equal((await process(result.canonical.text)).canonical.text, result.canonical.text);
    const invalid = await process('a=~z\nz=1');
    assert.equal(invalid.ok, false);
    assert.equal(invalid.canonical.text, '');
    assert.ok(invalid.errors.some(error => error.code === 'FORWARD_REFERENCE'));
  }
  assert.ok(canonicalize(source, { ordering: 'lexical-v1' }).text.endsWith('a = 1\nb = ~c\nc = 2\nd = 3\n'));
});

test('local rust wasm playground adapter accepts SANSA address literals', async (t) => {
  if (!testLocalWasm) {
    t.skip('set AEON_TEST_LOCAL=1 to test the optional sibling artifact');
    return;
  }

  const result = wasmRuntime.processAeon('csv:sansa = $.inventory:csv[","]\nctx:sansa = ?.name\n', {
    ...buildOptions('strict'),
    validationMode: 'strict',
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(
    result.events.map((event) => event.valueType),
    ['SansaAddressLiteral', 'SansaAddressLiteral'],
  );
  assert.deepEqual(result.finalized, {
    document: {
      csv: '$.inventory:csv[","]',
      ctx: '?.name',
    },
  });
});

test('playground processors accept SANSA address literal boundaries', async () => {
  const source = [
    'a:sansa = $.name/* block */',
    'b:sansa = $.name// line',
    'c:list = [$.name]',
    '<d($.name)>',
    'e:tuple = ($.name)',
  ].join('\n');
  const options = buildOptions('strict');
  const typescript = await processWithTypeScriptCore(source, options);
  const rust = await processWithRustWasm(source, options, wasmRuntime);

  assert.equal(typescript.ok, true);
  assert.deepEqual(typescript.errors, []);
  assert.deepEqual(
    typescript.events.map((event) => event.path),
    ['$.a', '$.b', '$.c', '$.c[0]', '$.d', '$.d[0]', '$.e', '$.e[0]'],
  );
  assert.deepEqual(
    typescript.events.map((event) => event.valueType),
    [
      'SansaAddressLiteral',
      'SansaAddressLiteral',
      'ListNode',
      'SansaAddressLiteral',
      'NodeLiteral',
      'SansaAddressLiteral',
      'TupleLiteral',
      'SansaAddressLiteral',
    ],
  );
  assert.deepEqual(rust.ok, typescript.ok);
  assert.deepEqual(rust.events, typescript.events);
  assert.deepEqual(rust.diagnostics, typescript.diagnostics);
});

test('playground keeps quoted aeon-prefixed node tags in the payload', async () => {
  const source = 'aeon:profile = "core"\n<"aeon:demo":node>';
  const path = '$.["aeon:demo"]';
  const options = {
    ...buildOptions('strict'),
    finalizeScope: 'full',
    schemaEnabled: true,
    schemaText: JSON.stringify({
      rules: [{path, constraints: {type: 'NodeLiteral', datatype: 'node', required: true}}],
    }),
  };
  const typescript = await processWithTypeScriptCore(source, options);
  const rust = await processWithRustWasm(source, options, wasmRuntime);

  assert.equal(typescript.ok, true, JSON.stringify(typescript.errors));
  assert.equal(rust.ok, true, JSON.stringify(rust.errors));
  assert.deepEqual(rust.events, typescript.events);
  assert.deepEqual(typescript.events.map(({path, sourcePlane}) => [path, sourcePlane]), [
    ['$.<"aeon">.profile', 'header'],
    [path, undefined],
  ]);
  assert.deepEqual(seedSchemaFromAeonSource(source).map((rule) => rule.path), [path]);
});

test('playground keeps nested header and colliding body events in their own scopes', async () => {
  const source = [
    'aeon:header={poem={title="header"}, version=2}',
    '"aeon:poem"={title="body"}',
    'aeon={poem="ordinary"}',
  ].join('\n');
  const headerPaths = ['$.<"aeon">.poem', '$.<"aeon">.version', '$.<"aeon">.poem.title'];
  const bodyPaths = ['$.["aeon:poem"]', '$.["aeon:poem"].title', '$.aeon', '$.aeon.poem'];
  for (const [scope, paths] of [
    ['full', [...headerPaths, ...bodyPaths]],
    ['header', headerPaths],
    ['payload', bodyPaths],
  ]) {
    const options = { ...buildOptions('transport'), finalizeScope: scope };
    const typescript = await processWithTypeScriptCore(source, options);
    const rust = await processWithRustWasm(source, options, wasmRuntime);
    assert.deepEqual(typescript.errors, []);
    assert.deepEqual(rust.errors, []);
    assert.deepEqual(typescript.events.map((event) => event.path), paths);
    assert.deepEqual(rust.events, typescript.events);
    assert.deepEqual(rust.finalized, typescript.finalized);
  }
});

test('playground checks payload schema while showing only the header', async () => {
  const options = {
    ...buildOptions('strict'),
    finalizeScope: 'header',
    schemaEnabled: true,
    schemaText: JSON.stringify({
      rules: [{ path: '$.body', constraints: { type: 'StringLiteral', required: true } }],
    }),
  };
  for (const processSource of [
    (source) => processWithTypeScriptCore(source, options),
    (source) => processWithRustWasm(source, options, wasmRuntime),
  ]) {
    const valid = await processSource('aeon:header={body="header"}\nbody:string="payload"');
    assert.deepEqual(valid.errors, []);
    assert.deepEqual(valid.finalized.document, { body: 'header' });
    assert.deepEqual(valid.events.map((event) => event.path), ['$.<"aeon">.body']);
    const invalid = await processSource('aeon:header={body="header"}');
    assert.deepEqual(invalid.errors.map(({code}) => code), ['missing_required_field']);
  }

  // A limit failure already rejected the source before any schema can run.
  let calls = 0;
  const countedRuntime = {
    processAeon(source, options) {
      calls += 1;
      return wasmRuntime.processAeon(source, options);
    },
  };
  const rejected = await processWithRustWasm(
    'aeon:header={body="header"}\nbody:string="payload"',
    { ...options, maxInputBytes: 8 },
    countedRuntime,
  );
  assert.deepEqual(rejected.errors.map(({code}) => code), ['INPUT_SIZE_EXCEEDED']);
  assert.equal(calls, 1);
});

test('typescript playground exposes structured annotation stream records', async () => {
  const result = await processWithTypeScriptCore(
    '//# document note\n//@ inline hint\na:string = "ok"\n',
    buildOptions('strict'),
  );

  assert.equal(result.errors.length, 0);
  assert.equal(result.ok, true);
  assert.equal(result.annotations.length, 2);
  assert.equal(result.annotations[0].kind, 'doc');
  assert.equal(result.annotations[1].kind, 'annotation');
  assert.deepEqual(result.annotations[1].target, {
    kind: 'path',
    path: '$.a',
  });
});

test('typescript playground preserves structured headers with comment trivia before the object', async () => {
  const result = await processWithTypeScriptCore(
    [
      'aeon : header /# #/=   /# #/{',
      '  mode:string = "strict"',
      '  encoding:string = "utf-8"',
      '  profile:string = "aeon.gp.profile.v1"',
      '  version:string = "1"',
      '}',
    ].join('\n'),
    {
      ...buildOptions('strict'),
      finalizeScope: 'full',
    },
  );

  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.finalized.document, {
    header: {
      mode: 'strict',
      encoding: 'utf-8',
      profile: 'aeon.gp.profile.v1',
      version: '1',
    },
    payload: {},
  });
  assert.deepEqual(
    result.events.map((event) => event.path),
    [
      '$.<"aeon">.mode',
      '$.<"aeon">.encoding',
      '$.<"aeon">.profile',
      '$.<"aeon">.version',
    ],
  );
});

test('typescript playground applies custom schema validation', async () => {
  const result = await processWithTypeScriptCore(
    'app:object = {\n  name:string = "ok"\n  port:number = 70000\n}\n',
    {
      ...buildOptions('strict'),
      schemaEnabled: true,
      schemaText: JSON.stringify({
        world: 'open',
        rules: [
          { path: '$.app', constraints: { type: 'ObjectNode', required: true } },
          { path: '$.app.name', constraints: { type: 'StringLiteral', required: true, min_length: 1 } },
          { path: '$.app.port', constraints: { type: 'NumberLiteral', required: true, max_value: '65535' } },
        ],
      }),
    },
  );

  assert.equal(result.ok, false);
  assert.deepEqual(
    result.errors.map((error) => error.code),
    ['numeric_max_value'],
  );
});

test('typescript playground accepts AEON schema text', async () => {
  const result = await processWithTypeScriptCore(
    'app:object = {\n  name:string = "ok"\n  port:number = 70000\n}\n',
    {
      ...buildOptions('strict'),
      schemaEnabled: true,
      schemaText: schemaToAeon({
        world: 'open',
        rules: [
          { path: '$.app', constraints: { type: 'ObjectNode', required: true } },
          { path: '$.app.name', constraints: { type: 'StringLiteral', required: true } },
          { path: '$.app.port', constraints: { type: 'NumberLiteral', required: true, max_value: '65535' } },
        ],
      }),
    },
  );

  assert.equal(result.ok, false);
  assert.deepEqual(
    result.errors.map((error) => error.code),
    ['numeric_max_value'],
  );
});

test('schema codec emits AEOS wrapper and format directive', () => {
  const schemaText = schemaToAeon({
    world: 'open',
    rules: [
      { path: '$.app.name', constraints: { type: 'StringLiteral', required: true } },
      { selector: '$.app.tags.*', constraints: { type: 'StringLiteral' } },
    ],
  });

  assert.match(schemaText, /^\/\/! format:aeos-v1\n/);
  assert.match(schemaText, /aeos:schema = \{/);
  assert.match(schemaText, /selector:sansa = \$\.app\.tags\.\*/);
  assert.match(schemaText, /path:sansa = \$\.app\.name/);
  assert.deepEqual(parseSchemaText(schemaText), {
    world: 'open',
    rules: [
      { path: '$.app.name', constraints: { type: 'StringLiteral', required: true } },
      { selector: '$.app.tags.*', constraints: { type: 'StringLiteral' } },
    ],
  });
});

test('schema codec rejects legacy indexed wildcard rules', () => {
  assert.throws(
    () => parseSchemaText(JSON.stringify({
      world: 'open',
      rules: [
        { path: '$.items[*]', constraints: { type: 'StringLiteral' } },
      ],
    })),
    /Legacy indexed wildcard '\[\*\]' is not valid/,
  );
});

test('typescript playground applies SANSA selector schema rules', async () => {
  const result = await processWithTypeScriptCore(
    'app:object = {\n  tags:list = ["ok", 3]\n}\n',
    {
      ...buildOptions('strict'),
      schemaEnabled: true,
      schemaText: JSON.stringify({
        world: 'open',
        rules: [
          { path: '$.app', constraints: { type: 'ObjectNode', required: true } },
          { path: '$.app.tags', constraints: { type: 'ListNode', required: true } },
          { selector: '$.app.tags.*', constraints: { type: 'StringLiteral' } },
        ],
      }),
    },
  );

  assert.equal(result.ok, false);
  assert.deepEqual(
    result.errors.map((error) => error.code),
    ['type_mismatch'],
  );
});

test('typescript playground resolves schema selectors with SANSA patterns, descendants, and filters', async () => {
  const result = await processWithTypeScriptCore(
    [
      'inventory:object = {',
      '  items:list = [',
      '    {',
      '      sku:string = "A-100"',
      '      qty:number = 2',
      '    }',
      '    {',
      '      sku:string = "B-200"',
      '      qty:number = 3',
      '    }',
      '  ]',
      '}',
    ].join('\n'),
    {
      ...buildOptions('strict'),
      schemaEnabled: true,
      schemaText: JSON.stringify({
        world: 'open',
        rules: [
          { selector: '$.inventory.**.("s?u")#string%string', constraints: { type: 'StringLiteral', pattern: '^A-' } },
          { selector: '$.inventory.items.*.qty#number%number', constraints: { type: 'NumberLiteral', min_value: '1' } },
        ],
      }),
    },
  );

  assert.equal(result.ok, false);
  assert.deepEqual(
    result.errors.map((error) => [error.code, error.path]),
    [['string_pattern', '$.inventory.items[1].sku']],
  );
});

test('typescript playground rejects unexpected bindings in closed schema world', async () => {
  const result = await processWithTypeScriptCore(
    'app:object = {\n  name:string = "ok"\n  debug:boolean = true\n}\n',
    {
      ...buildOptions('strict'),
      schemaEnabled: true,
      schemaText: JSON.stringify({
        world: 'closed',
        rules: [
          { path: '$.app', constraints: { type: 'ObjectNode', required: true } },
          { path: '$.app.name', constraints: { type: 'StringLiteral', required: true } },
        ],
      }),
    },
  );

  assert.equal(result.ok, false);
  assert.deepEqual(
    result.errors.map((error) => error.code),
    ['unexpected_binding'],
  );
});

test('typescript playground validates toggle pair constraints', async () => {
  const result = await processWithTypeScriptCore(
    'enabled:toggle = yes\nvisible:toggle = on\n',
    {
      ...buildOptions('strict'),
      schemaEnabled: true,
      schemaText: JSON.stringify({
        world: 'open',
        rules: [
          { path: '$.enabled', constraints: { type: 'ToggleLiteral', toggle_pair: 'yes_no' } },
          { path: '$.visible', constraints: { type: 'ToggleLiteral', toggle_pair: 'yes_no' } },
        ],
      }),
    },
  );

  assert.equal(result.ok, false);
  assert.deepEqual(
    result.errors.map((error) => error.code),
    ['toggle_pair_mismatch'],
  );
});

test('typescript playground validates nullable, null value, numeric widening, and child cardinality constraints', async () => {
  const passing = await processWithTypeScriptCore(
    'app:o = {\n  name:null = !none\n  score:infinity = Infinity\n  sample:nan = NaN\n}\n',
    {
      ...buildOptions('transport'),
      schemaEnabled: true,
      schemaText: JSON.stringify({
        world: 'open',
        rules: [
          { path: '$.app', constraints: { type: 'ObjectNode', min_children: 3, max_children: 3 } },
          { path: '$.app.name', constraints: { type: 'StringLiteral', nullable: true, null_value: 'none' } },
          { path: '$.app.score', constraints: { type: 'NumberLiteral', allow_infinity: true } },
          { path: '$.app.sample', constraints: { type: 'NumberLiteral', allow_nan: true } },
        ],
      }),
    },
  );
  assert.equal(passing.ok, true);

  const failing = await processWithTypeScriptCore(
    'app:o = {\n  name:null = !notApplicable\n  score:infinity = Infinity\n}\n',
    {
      ...buildOptions('transport'),
      schemaEnabled: true,
      schemaText: JSON.stringify({
        world: 'open',
        rules: [
          { path: '$.app', constraints: { type: 'ObjectNode', max_children: 1 } },
          { path: '$.app.name', constraints: { type: 'StringLiteral', nullable: true, null_value: 'none' } },
          { path: '$.app.score', constraints: { type: 'NumberLiteral' } },
        ],
      }),
    },
  );

  assert.equal(failing.ok, false);
  assert.deepEqual(
    failing.errors.map((error) => error.code),
    ['container_cardinality_mismatch', 'null_value_mismatch', 'type_mismatch'],
  );
});

test('typescript playground validates schema rules against SANSA attribute-space paths', async () => {
  const passing = await processWithTypeScriptCore(
    'width@{x:string = "cm"}:list = [@{unit:string = "cm"} = 3]\n',
    {
      ...buildOptions('strict'),
      schemaEnabled: true,
      schemaText: schemaToAeon({
        world: 'open',
        rules: [
          { path: '$.width.@.x', constraints: { type: 'StringLiteral', required: true } },
          { path: '$.width[0].@.unit', constraints: { type: 'StringLiteral', required: true } },
        ],
      }),
    },
  );
  assert.equal(passing.ok, true);

  const failing = await processWithTypeScriptCore(
    'width@{x:string = "cm"}:list = [@{unit:string = "cm"} = 3]\n',
    {
      ...buildOptions('strict'),
      schemaEnabled: true,
      schemaText: schemaToAeon({
        world: 'open',
        rules: [
          { path: '$.width.@.missing', constraints: { type: 'StringLiteral', required: true } },
          { selector: '$.width.*.@.unit', constraints: { type: 'NumberLiteral', required: true } },
        ],
      }),
    },
  );

  assert.equal(failing.ok, false);
  assert.deepEqual(
    failing.errors.map((error) => error.code),
    ['missing_required_field', 'type_mismatch'],
  );
});

test('typescript playground closed-world schemas use SANSA selector resolution', async () => {
  const result = await processWithTypeScriptCore(
    [
      'reading@{unit:string = "cm"}:number = 12',
      'other:string = "outside"',
    ].join('\n'),
    {
      ...buildOptions('strict'),
      schemaEnabled: true,
      schemaText: schemaToAeon({
        world: 'closed',
        rules: [
          { selector: '$.reading.@.*#string%string', constraints: { type: 'StringLiteral' } },
          { path: '$.reading', constraints: { type: 'NumberLiteral' } },
        ],
      }),
    },
  );

  assert.equal(result.ok, false);
  assert.deepEqual(
    result.errors.map((error) => [error.code, error.path]),
    [['unexpected_binding', '$.other']],
  );
});

test('schema builder seed preserves nested source paths', () => {
  const rules = seedSchemaFromAeonSource(
    [
      'app:object = {',
      '  name:string = "ok"',
      '  nested:object = {',
      '    enabled:boolean = true',
      '  }',
      '  tags:list = ["browser", "wasm"]',
      '}',
    ].join('\n'),
    {
      validationMode: 'strict',
      maxSeparatorDepth: 8,
      maxAttributeDepth: 1,
      maxGenericDepth: 1,
    },
  );

  assert.deepEqual(
    rules.map((rule) => [rule.path, rule.constraints.type]),
    [
      ['$.app', 'ObjectNode'],
      ['$.app.name', 'StringLiteral'],
      ['$.app.nested', 'ObjectNode'],
      ['$.app.nested.enabled', 'BooleanLiteral'],
      ['$.app.tags', 'ListNode'],
      ['$.app.tags[0]', 'StringLiteral'],
      ['$.app.tags[1]', 'StringLiteral'],
    ],
  );
});

test('playground validation mode does not duplicate tokenized structured headers', async () => {
  const source = [
    'aeon',
    ':',
    'header /# #/=   /# #/{',
    '  mode:',
    'string = "strict"',
    '  encoding:string = "utf-8"',
    '}',
  ].join('\n');
  const options = {
    ...buildOptions('strict'),
    finalizeScope: 'full',
  };
  const typescript = await processWithTypeScriptCore(source, options);
  const rust = await processWithRustWasm(source, options, wasmRuntime);

  assert.deepEqual(typescript.errors, []);
  assert.deepEqual(rust.errors, []);
  assert.deepEqual(rust.canonical, typescript.canonical);
  assert.deepEqual(rust.finalized, typescript.finalized);
  assert.deepEqual(
    typescript.events.map((event) => event.path),
    ['$.<"aeon">.mode', '$.<"aeon">.encoding'],
  );
  assert.deepEqual(typescript.events.map((event) => event.datatype), ['string', 'string']);
  // The published RC omits datatype on top-level header rows; the fixed local build retains it.
  const expected = testLocalWasm
    ? typescript.events
    : typescript.events.map((event) => ({ ...event, datatype: null }));
  assert.deepEqual(rust.events, expected);
});

test('typescript playground finalizes anonymous attributed children', async () => {
  const result = await processWithTypeScriptCore(
    'width:list = [@{unit:string = "cm"} = 3]\n',
    buildOptions('strict'),
  );

  assert.equal(result.errors.length, 0);
  assert.deepEqual(result.finalized.document, {
    width: [3],
    '@': {
      width: {
        '@items': {
          '0': {
            unit: 'cm',
          },
        },
      },
    },
  });
});

test('typescript playground projects binding and child attributes separately', async () => {
  const result = await processWithTypeScriptCore(
    'width@{x:string = "cm"}:list = [@{unit:string = "cm"} = 3]\n',
    buildOptions('strict'),
  );

  assert.equal(result.errors.length, 0);
  assert.deepEqual(result.finalized.document, {
    width: [3],
    '@': {
      width: {
        x: 'cm',
        '@items': {
          '0': {
            unit: 'cm',
          },
        },
      },
    },
  });
});

test('rust wasm playground adapter emits the normalized engine shape', async () => {
  const result = await processWithRustWasm(
    'state:toggle = on\n',
    buildOptions('strict'),
    wasmRuntime,
  );

  assert.equal(result.engine, 'rust-wasm');
  assert.equal(result.ok, true);
  assert.equal(result.errors.length, 0);
  assert.equal(result.events[0]?.valueType, 'ToggleLiteral');
  assert.deepEqual(result.finalized.document, { state: true });
});


for (const [engine, processSource] of [
  ['typescript', (source, options) => processWithTypeScriptCore(source, options)],
  [wasmLabel, (source, options) => processWithRustWasm(source, options, wasmRuntime)],
]) {
  test(`${engine} rejects unresolved schema selectors without dropping their constraints`, async () => {
    const source = String.raw`x\X\:number = 42`;
    for (const [selector, code] of [
      ['$.*&key("x")', 'SANSA_RESOLVE_UNSUPPORTED_PROPERTY_SCOPE'],
      ['$.*&tag("book")', 'SANSA_RESOLVE_UNSUPPORTED_PROPERTY_SCOPE'],
      ["$.\\X\\", 'SANSA_RESOLVE_UNSUPPORTED_IDENTITY'],
    ]) {
      for (const required of [false, true]) {
        const result = await processSource(source, {
          ...buildOptions('strict'),
          schemaEnabled: true,
          schemaText: JSON.stringify({rules: [{selector, constraints: {type: 'StringLiteral', required}}]}),
        });
        assert.equal(result.ok, false, `${engine}: ${selector}, required=${required}`);
        assert.deepEqual(result.errors.map(({code, path, phase}) => ({code, path, phase})), [
          {code, path: selector, phase: 'schema_validation'},
        ]);
        assert.deepEqual(result.diagnostics.errors, result.errors);
      }
    }
  });

  test(`${engine} rejects the retired headTag spelling during schema decoding`, async () => {
    await assert.rejects(
      processSource('<book>', {
        ...buildOptions('strict'),
        schemaEnabled: true,
        schemaText: JSON.stringify({
          rules: [{selector: '$.*&headTag("book")', constraints: {type: 'NodeLiteral'}}],
        }),
      }),
      {name: 'SchemaCodecError', message: /Unknown property selector/},
    );
  });

  test(`${engine} keeps supported schema matches and successful empty selections distinct`, async () => {
    for (const [selector, type, required, codes] of [
      ['$.*', 'StringLiteral', false, ['type_mismatch']],
      ['$.x', 'NumberLiteral', true, []],
      ['$.absent', 'StringLiteral', false, []],
      ['$.absent', 'StringLiteral', true, ['missing_required_field']],
    ]) {
      const result = await processSource('x:number = 42', {
        ...buildOptions('strict'),
        schemaEnabled: true,
        schemaText: JSON.stringify({rules: [{selector, constraints: {type, required}}]}),
      });
      assert.equal(result.ok, codes.length === 0, `${engine}: ${selector}`);
      assert.deepEqual(result.errors.map(error => error.code), codes);
    }
  });
}
