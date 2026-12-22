import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';

import fixtures from '../../fixtures/playground-parity.json' with { type: 'json' };

const engines = ['Process TS', 'Process Rust'];
const collision = [
  'aeon:header={poem={title="header"}, version:number=2}',
  '"aeon:poem"={title="body"}',
  'aeon={poem="ordinary"}',
].join('\n');

const header = { poem: { title: 'header' }, version: 2 };
const payload = { 'aeon:poem': { title: 'body' }, aeon: { poem: 'ordinary' } };
const headerRows = [
  ['$.<"aeon">.poem'],
  ['$.<"aeon">.poem.title', 'header'],
  ['$.<"aeon">.version', '2'],
];
const payloadRows = [
  ['$.["aeon:poem"]'],
  ['$.aeon'],
  ['$.["aeon:poem"].title', 'body'],
  ['$.aeon.poem', 'ordinary'],
];

async function openCase(page, source, { scope = 'full', validationMode = 'transport' } = {}) {
  await page.goto(`http://127.0.0.1:${process.env.ALIGNMENT_PORT}/`);
  await expect(page.locator('#run-status')).toHaveText('ready');
  await page.locator('#source').fill(source);
  await page.getByRole('button', { name: 'Options', exact: true }).click();
  await page.locator('#validation-mode').selectOption(validationMode);
  await page.locator('#materialization-mode').selectOption('all');
  await page.locator('#finalize-scope').selectOption(scope);
  await expect(page.locator('#run-status')).toHaveText('stale');
}

async function runAction(page, button, status) {
  await page.getByRole('button', { name: button, exact: true }).click();
  await expect(page.locator('#run-status')).toHaveText(status);
}

async function expectFinalized(page, expected) {
  await page.getByRole('button', { name: 'Finalized', exact: true }).click();
  expect(JSON.parse(await page.locator('#output').innerText())).toEqual(expected);
}

const projections = [
  { scope: 'full', document: { header, payload }, expectedRows: [...headerRows, ...payloadRows] },
  { scope: 'header', document: header, expectedRows: headerRows },
  { scope: 'payload', document: payload, expectedRows: payloadRows },
];

for (const { scope, document, expectedRows } of projections) {
  test(`${scope} scope keeps header and body addresses and values separate`, async ({ page }) => {
    for (const engine of engines) {
      await test.step(engine, async () => {
        await openCase(page, collision, { scope });
        await runAction(page, engine, 'ready');
        await page.getByRole('button', { name: 'AES', exact: true }).click();
        const output = await page.locator('#output').innerText();
        const rows = output.split('\n').slice(2).map(row => {
          const [, path, , , , value] = row.trim().split(/ {2,}/);
          return [path, value];
        });
        expect(rows.map(([path]) => path).sort()).toEqual(expectedRows.map(([path]) => path).sort());
        const values = new Map(rows);
        for (const [path, value] of expectedRows) {
          if (value !== undefined) expect(values.get(path), path).toBe(value);
        }
        await expectFinalized(page, document);
      });
    }

    await openCase(page, collision, { scope });
    await runAction(page, 'Compare', 'match');
    const comparison = page.locator('#output');
    await expect(comparison).toContainText('typescript ok: true');
    await expect(comparison).toContainText('rust wasm ok: true');
    await expect(comparison).toHaveText(/^status: match[\s\S]*^match: all normalized fields$/m);
    await expectFinalized(page, document);
  });
}

test('Compare shows the distinct TypeScript and Rust WASM diagnostics', async ({ page }) => {
  const fixture = fixtures.find(fixture => fixture.name === 'symbol-family-canonical-and-json-boundary');
  const { typescriptMessage, rustMessage } = fixture.diagnosticDifferences;

  await openCase(page, fixture.source, { validationMode: fixture.validationMode });
  await runAction(page, 'Compare', 'mismatch');

  const output = page.locator('#output');
  await expect(output).toHaveText(/^mismatch: diagnostics$/m);
  await expect(output).toContainText('typescript ok: false');
  await expect(output).toContainText('rust wasm ok: false');
  const [, diagnostics] = (await output.innerText()).split('Mismatch: diagnostics\n');
  const [section] = diagnostics.split('\n\nMismatch: ');
  const [typescript, rust] = section.split('--- Rust WASM\n');
  expect(typescript).toContain(typescriptMessage);
  expect(rust).toContain(rustMessage);
});

test('a real quoted body key satisfies clones and pointers in both engines', async ({ page }) => {
  const source = [
    'aeon:version=2',
    '"aeon:version"=4',
    'clone=~["aeon:version"]',
    'pointer=~>["aeon:version"]',
  ].join('\n');
  for (const engine of engines) {
    await openCase(page, source);
    await runAction(page, engine, 'ready');
    await expectFinalized(page, {
      header: { version: 2 },
      payload: { 'aeon:version': 4, clone: 4, pointer: '~>["aeon:version"]' },
    });
  }
});

const referenceCases = [
  ...['aeon.version', '["aeon:header"].version', '["aeon:version"]'].map(target => ({
    label: `body alias ${target}`,
    source: operator => `aeon:version=2\nref=${operator}${target}`,
    code: 'MISSING_REFERENCE_TARGET',
  })),
  {
    label: 'header to body',
    source: operator => `aeon:header={ref=${operator}body}\nbody=4`,
    code: 'MISSING_REFERENCE_TARGET',
  },
  {
    label: 'explicit header address',
    source: operator => `aeon:version=2\nref=${operator}<"aeon">.version`,
    code: 'SYNTAX_ERROR',
  },
];

for (const [kind, operator] of [['clone', '~'], ['pointer', '~>']]) {
  for (const { label, source, code } of referenceCases) {
    test(`${kind} rejects ${label}`, async ({ page }) => {
      for (const engine of engines) {
        await test.step(engine, async () => {
          await openCase(page, source(operator));
          await runAction(page, engine, 'error');
          await expect(page.locator('#diagnostics')).toContainText(`[${code}]`);
        });
      }
    });
  }
}

test('Chromium loads the published WASM binary', async ({ page }) => {
  const packageRoot = new URL('../../node_modules/@altopelago/', import.meta.url);
  for (const name of ['aeon-core', 'aeon-wasm']) {
    const manifest = JSON.parse(await readFile(new URL(`${name}/package.json`, packageRoot), 'utf8'));
    expect(manifest.version, name).toBe('0.21.0');
  }
  const wasm = await readFile(new URL('aeon-wasm/pkg/aeon_wasm_bg.wasm', packageRoot));
  await openCase(page, collision);
  const [response] = await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname.endsWith('.wasm')),
    runAction(page, 'Process Rust', 'ready'),
  ]);
  expect(response.ok()).toBe(true);
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  expect(hash(await response.body())).toBe(hash(wasm));
});
