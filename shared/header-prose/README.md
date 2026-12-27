# Header and prose migration examples

These are opt-in examples for the [revised AEON reader](https://github.com/AltoPelago/aeon/tree/a27d66f3f056d8c280c55473b8cb17f7107a880c). The published examples elsewhere in this repository still run against their original packages. Use the paths in [inputs.json](inputs.json) relative to the repository root for the originals and relative to this directory for the revised examples.

The [contracts example](shared/contracts-baseline/sample-with-contracts.aeon) now declares the standard mode and profile types and the registry's string schema identifier explicitly. Transport examples keep absent declarations. The [contact list](typescript/validating-a-contact-list/data/contacts.aeon) and [todo list](typescript/aeon-web-todo/sample.todos.aeon) omit the old UTF-8 source claim. Seven revised headers now claim AEON `^1.0`, including these two, the three reference-safe fixtures, the schema policy showcase and TypeScript Sayonara Sun. This is an explicit migration of the original `"1"` claims.

The two `invalid-` examples still fail at `$.person.postcode` under the original reference-safe schema. The fixture with a laundered terminal fails the number constraint. The swapped domain also fails the reference target constraint. The revised [Rust Sayonara Sun](rust/sayonara-sun/sun.aeon), [TypeScript Goodnight Moon](typescript/aeon-2-goodnight-moon/moon.aeon) and [TypeScript Sayonara Sun](typescript/aeon-3-sayonara-sun/sun.aeon) examples declare `|custom|` so their application-specific datatypes and payloads stay intact. The TypeScript Sun header declares `version:kadot = ^1.0` independently of the unchanged payload version `^1.2.0`.

## Verification

Set `AEON_ROOT` to a checkout of the linked revision with TypeScript packages built. Run `node shared/header-prose/check.mjs` from the examples repository. It verifies the pinned inputs, header declarations, canonical bytes against the Python result, AEOS diagnostics and both contact renderings. It also checks the five displayed guide headers and the [five alignment fixtures](../../typescript/aeon-alignment-playground/fixtures/header-prose/). Two headerless files are included as unchanged controls.

To generate a new list from `typescript/validating-a-contact-list`, run `npm run generate-sample -- --header-prose ./candidate.aeon` with a new output path. The published reader examples expect the historical header. Keep their input files separate.
