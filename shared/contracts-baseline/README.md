# Contracts Baseline Example

Run from repo root:

```bash
npx --ignore-scripts @altopelago/aeon-cli@0.15.0 bind shared/contracts-baseline/sample-with-contracts.aeon --contract-registry <path-to-contract-registry.json> --strict
```

This example resolves `aeon:profile` and `aeon:schema` through the trusted registry and verifies contract artifact hashes before load.

## Revised header (opt-in)

Use the [revised document](../header-prose/shared/contracts-baseline/sample-with-contracts.aeon) with the `header-prose` reader. The original examples above use the published format.

```aeon
:aeon = {
  mode:symbol = |strict|
  profile:string = "aeon.gp.profile.v1"
  schema:string = "aeon.gp.schema.v1"
}
```

Strict mode requires declarations on these fields. The profile and schema identifiers still select the same registry entries.
