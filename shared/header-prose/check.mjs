// Rehearsal only. Run with the candidate packages built in the matching checkout.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { renderContactsAeon } from '../../typescript/validating-a-contact-list/src/generate-sample.js';

assert(process.env.AEON_ROOT, 'Set AEON_ROOT to a built header-prose checkout');
const load = name => import(pathToFileURL(resolve(process.env.AEON_ROOT,
  'implementations/typescript/packages', name, 'dist/index.js')));
const { inspectAeon, checkDocumentConformance } = await load('core');
const { validateDocument } = await load('aeos');
const { canonicalizeHeaderProse } = await load('canonical');
const here = new URL('./', import.meta.url);
const root = new URL('../../', here);
const read = (base, path) => readFile(new URL(path, base), 'utf8');
const hash = text => createHash('sha256').update(text).digest('hex');
const options = { target: 'header-prose', datatypePolicy: 'allow_custom' };
const manifest = JSON.parse(await read(here, 'inputs.json'));
const files = (await readdir(here, { recursive: true })).filter(name => name.endsWith('.aeon'));
assert.deepEqual(files.sort(), manifest.map(item => item.path).sort());
const guides = new Map([
  ['shared/contracts-baseline/sample-with-contracts.aeon', 'shared/contracts-baseline'],
  ['shared/reference-safe-schema/valid-person.aeon', 'shared/reference-safe-schema'],
  ['shared/schema-policy-showcase/document.aeon', 'shared/schema-policy-showcase'],
  ['typescript/aeon-3-sayonara-sun/sun.aeon', 'typescript/aeon-3-sayonara-sun'],
  ['typescript/validating-a-contact-list/data/contacts.aeon', 'typescript/validating-a-contact-list'],
]);
for (const [sample, directory] of guides) {
  const guide = new URL(directory + '/README.md', root);
  const section = (await read(guide, '')).split('## Revised header (opt-in)\n');
  assert.equal(section.length, 2, directory);
  const link = section[1].match(/\[revised document\]\(([^)]+)\)/)?.[1];
  assert.equal(new URL(link, guide).href, new URL(sample, here).href, directory);
  const block = section[1].match(/^```aeon\n([\s\S]*?)^```$/m)?.[1];
  const expected = (await read(here, sample)).match(/^:aeon = \{\n[\s\S]*?\n\}\n/)?.[0];
  assert.ok(expected, sample);
  assert.equal(block, expected, directory);
}
for (const item of manifest) {
  const original = await read(root, item.path);
  const text = await read(here, item.path);
  assert.equal(hash(original), item.input_sha256, item.path);
  assert.equal(hash(text), item.output_sha256, item.path);
  const parsed = inspectAeon(text, options);
  assert.equal(checkDocumentConformance(parsed), null, item.path);
  const header = parsed.events.filter(event => event.sourcePlane === 'header');
  assert.deepEqual(header.map(event => [event.key, event.datatype ?? null, event.value.value]),
    item.header, item.path);
  if (header.some(event => event.key === 'version')) {
    assert.equal(parsed.inspection.versionSupport, 'supported', item.path);
  }
  const canonical = canonicalizeHeaderProse(text, options);
  assert.equal(canonical.ok, true, item.path);
  assert.equal(hash(canonical.text), item.canonical_sha256, item.path);
  if (item.diagnostics) {
    const schema = JSON.parse(await read(root, 'shared/reference-safe-schema/schema.json'));
    const result = validateDocument(text, schema, options);
    assert.equal(result.schemaChecked, true);
    assert.deepEqual(result.validation.errors.map(e => [e.code, e.path]), item.diagnostics);
  }
  if (item.path.endsWith('/data/contacts.aeon')) {
    const contacts = [];
    for (const event of parsed.events) {
      if (event.sourcePlane !== 'body') continue;
      if (event.value.type === 'ObjectNode') contacts.push({});
      if (event.value.type === 'StringLiteral') contacts.at(-1)[event.key] = event.value.value;
    }
    assert.equal(renderContactsAeon(contacts), original);
    assert.equal(renderContactsAeon(contacts, 'header-prose'), text);
  }
}
console.log('Verified five guide headers and %d sources, headers and canonical digests, including the AEOS controls.', files.length);

const playground = new URL('typescript/aeon-alignment-playground/fixtures/', root);
const parity = JSON.parse(await read(playground, 'playground-parity.json'));
const control = parity.find(c => c.name === 'prose-trimticks-and-backticks-preserve-payload');
const presets = { strict: 'strict', transport: 'transport', sansa: 'strict', custom: 'custom' };
for (const [name, mode] of Object.entries(presets)) {
  const source = await read(playground, 'header-prose/' + name + '.aeon');
  const doc = inspectAeon(source, options);
  assert.equal(checkDocumentConformance(doc), null, name);
  assert.equal(doc.inspection.effectiveMode, mode, name);
  assert.equal(doc.inspection.versionSupport, 'supported', name);
  assert.deepEqual(doc.events.filter(e => e.sourcePlane === 'header')
    .map(e => [e.key, e.datatype, e.value.value]), [
    ['mode', 'symbol', mode], ['profile', 'string', 'aeon.gp.profile.v1'], ['version', 'kadot', '1.0'],
  ], name);
  assert.equal(canonicalizeHeaderProse(source, options).ok, true, name);
}
const prose = await read(playground, 'header-prose/prose.aeon');
assert.equal(prose, control.source);
const parsed = inspectAeon(prose, { ...options, mode: control.validationMode });
assert.equal(checkDocumentConformance(parsed), null);
assert.deepEqual(parsed.events.map(e => [e.key, e.value.type, e.value.value]), [
  ['trimmed', 'ProseLiteral', control.finalizedDocument.trimmed],
  ['raw', 'StringLiteral', control.finalizedDocument.raw],
]);
console.log('Verified four alignment presets and the prose parity control.');
