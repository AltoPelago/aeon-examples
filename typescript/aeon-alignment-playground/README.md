# AEON Alignment Playground

Browser playground for AEON implementation alignment:

- `TypeScript` runs directly in the frontend from published `@altopelago` packages.
- `Rust` runs in the frontend through the published `@altopelago/aeon-wasm` package.
- `Compare` runs both engines and reports normalized output matches and mismatches.

It focuses on the shared processing path:

- source editor
- TypeScript, Rust WASM, and comparison actions
- TypeScript vs Rust WASM comparison
- validation mode selector
- canonical output
- finalized JSON output
- annotation stream output
- optional AEOS-shaped schema validation
- schema builder overlay for peer, child, and wildcard child rules
- normalized event summary comparison
- diagnostics
- fixture-driven parity tests

## Revised examples (opt-in)

The [development fixtures](fixtures/header-prose/) are for a matching `header-prose` reader. The browser still uses its published engines and original presets.

- [Strict](fixtures/header-prose/strict.aeon), [transport](fixtures/header-prose/transport.aeon) and [SANSA](fixtures/header-prose/sansa.aeon) retain their preset modes.
- [Custom](fixtures/header-prose/custom.aeon) declares `|custom|` to match its selector and keep `brandcolor` and `phase`.
- [Prose](fixtures/header-prose/prose.aeon) keeps the original text bytes. With strict validation, `trimmed` produces a `ProseLiteral` and `raw` produces a `StringLiteral`. Both finalized values stay the same.

Run `node shared/header-prose/check.mjs` from the repository root with [the candidate packages](../../shared/header-prose/).

## Install

From this directory:

```bash
npm install --ignore-scripts
```

This example pins published AEON `0.21.0` and SANSA `0.17.0`.
The source builder emits intrinsic node tags. In named scopes the binding key
is the tag, while indexed slots keep their own editable tag. See the
[0.18.0 migration guide](https://github.com/AltoPelago/aeon/blob/de691abe8c1f16493f45720fd753547cf126f62f/docs/migration-0.18.0.md).
Before installing, run `npm run check:npm-package-age` from the repository
root. Its seven-day third-party quarantine explicitly exempts the first-party
AltoPelago release packages. This example also ships an `.npmrc` with
`ignore-scripts=true` so dependency lifecycle scripts do not run during install.

## Run

```bash
npm run dev
```

To run against the local AEON monorepo builds instead of the published npm
packages:

```bash
cd ../../../aeon/implementations/typescript
pnpm -r build
pnpm --filter @altopelago/aeon-wasm build:wasm
cd ../../../aeon-examples/typescript/aeon-alignment-playground
npm run dev:local
```

For a production frontend build:

```bash
npm run build
```

## Test

```bash
npm run test:playground
```

The default tests use the installed npm WASM binary, including SANSA literals,
symbols, reduced dates/WTC, second 60, authored fractional precision and
canonical trimtick/backtick payloads. They do not silently prefer a sibling
checkout. To run the suite in a separate process against a locally built WASM binary:

```bash
AEON_TEST_LOCAL=1 npm run test:playground
```

Set `AEON_LOCAL_WASM_ARTIFACT` to the absolute path of a WASM binary built in a
different checkout. The binary and the built wrapper must belong to the same
checkout.

The same command also tests the editor's trimtick token pattern: a single `>`
with optional SPACE/TAB before the backtick is highlighted as a trimtick string;
repeated `>>`, `>>>` and `>>>>` markers are not. This is a highlighting fix, not
a parser or canonical-writer behavior change.

The comparison normalizes native string-spelling labels, identifies WTC
separately from ordinary datetime, retains authored header order, and supplies
the known finalization phase for TypeScript finalizer diagnostics. Header rows
use `$.<"aeon">` addresses. The selected view controls which source planes appear
in the event table. Projected JSON can compact sequences, so the table leaves
values blank when they would have to be inferred from a compacted index.
Both engines retain authored datatypes in header rows. Symbol JSON rejection
currently differs between engines in diagnostic wording and start
span. Those exact differences are regression-tested and remain visible as a
diagnostics mismatch; canonical output, event families and data are still
compared independently without discarding diagnostic messages or spans.

The former canonical-reference TODO regressions are ordinary passing assertions
against the published packages. Default reference-safe ordering preserves
reference legality and chooses the smallest eligible key at each step. Both
engines must preserve round-trip payloads and canonical fixed points; separate
tests check clone/pointer forms and targets without comparing authored spans or
requiring event emission order to survive sorting. Invalid authored references
are rejected, not repaired by canonicalization. See the
[0.16.0 migration guide](https://github.com/AltoPelago/aeon/blob/main/docs/migration-0.16.0.md)
before reusing stored canonical bytes or numeric clarifier ASTs.

## Chromium checks

After the locked install with `npm ci --ignore-scripts`, run:

```bash
npm exec -- playwright install --only-shell chromium
npm run test:browser
```

The browser suite builds and serves the production bundle with the published
AEON 0.21.0 packages. It checks the TypeScript and Rust WASM buttons and Compare
in Chromium, including address collisions, reference rejection, and all three
projection scopes. A diagnostic mismatch checks that Compare exercises both
engines. The suite verifies the WASM bytes delivered to the browser against
the installed npm binary. Every discovered browser test must run and pass.

## Notes

- The frontend uses published `@altopelago/aeon-*` package versions.
- `npm run dev:local` and `npm run build:local` alias `@altopelago/aeon-*`
  imports to `../../../aeon/implementations/typescript/packages/*/dist` and the
  local Rust WASM artifact.
- Local mode also aliases `@altopelago/sansa` to `../../../sansa/src/index.js`
  so current SANSA address literal parser changes are available before publish.
- Rust comparison uses `@altopelago/aeon-wasm`.
- AEON open/save uses browser file and download APIs.
- Schema validation is intentionally dependency-light in this playground and
  supports the shared v1 rule shape used by AEOS: `world`, `rules`, exact
  `path` rules, SANSA `selector` rules using `.*`, and common constraints such
  as `required`, `type`, `datatype`, string length and pattern checks, numeric
  bounds, container kind, and exact child count.

## Schema selector capability boundary

The optional AEOS-shaped validator uses the playground's event-summary namespace.
It supports its existing structural selectors, patterns, descendants and filters.
That namespace does not advertise child-identity or property inspection, so schema
selectors containing identities, `&key` or `&tag` produce explicit
SANSA diagnostics in the `schema_validation` phase in both engines. Schema
decoding rejects the retired `&headTag` syntax. A parser
accepting the syntax does not add the missing host capability. Successful empty
selections remain valid for optional rules; unresolved selectors never silently
drop their constraints. This does not change inert SANSA literals in source data
or admit a new schema evaluator/profile.

Compare retains existing rejected-schema differences: TypeScript withholds its
finalized document while Rust WASM can retain native output produced before the
playground's schema check, and diagnostic span availability can differ. Both
engines still report `ok: false`; consult the diagnostics rather than treating a
retained document or a comparison mismatch as validation success.
