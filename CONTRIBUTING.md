# Contributing to @bymax-one/nest-config

Thank you for your interest in contributing! This document describes the
workflow and quality gates for this library. By participating, you agree to
abide by our [Code of Conduct](./CODE_OF_CONDUCT.md).

## Reporting security issues

**Do not open public issues for security vulnerabilities.** Follow the private
reporting process described in [SECURITY.md](./SECURITY.md).

## Prerequisites

- Node.js >= 26
- pnpm, at the version `packageManager` in `package.json` names

## Getting started

```bash
pnpm install
pnpm build
```

## Development workflow

This is a published npm library, not an application. Keep `dependencies`
empty; everything ships as a `peerDependency` or a `node:` builtin.

1. Create a branch from `main`.
2. Make your change; add or update co-located `*.spec.ts` tests (100% coverage
   is a hard gate, not a target).
3. Run the full verification suite before opening a PR.

## Verification, run before every PR

```bash
pnpm typecheck && pnpm lint && pnpm format:check && pnpm test:cov:all && pnpm build && pnpm size
```

All of the following must pass:

- **Typecheck**: `tsc --noEmit` (strict, zero errors)
- **Lint**: ESLint (zero `any`, import order, security rules)
- **Format**: Prettier over every file it can parse that neither `.gitignore` nor `.prettierignore` excludes
- **Coverage**: 100% statements / branches / functions / lines
- **Build**: tsup produces ESM + `.d.ts` for every subpath
- **Size**: every subpath stays within the budget in `scripts/check-size.mjs`

Mutation testing is a release gate, never run on every PR: a cold run at 100 % on
the commit a release is cut from. The `Mutation (full)` workflow, dispatched on
`main`, makes that run on hosted runners in four parallel shards; `pnpm mutation:full`
makes the same run on one machine. The same workflow also runs every week.

### Some checks always report `SKIPPED`, and none of them is a path filter

A pull request's rollup shows the checks below as `SKIPPED` on **every** run,
whatever the diff touches. That is deliberate, and it is worth knowing because
`SKIPPED` renders as a non-failure rather than as something visibly different
from a pass.

| Check                                  | Why it never runs                        | What covers it instead                                                            |
| -------------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------- |
| `ci / Build`                           | `run-build: false` to the reusable       | The `verify` job here — build, output integrity across every subpath, size budget |
| `ci / Mutation testing`                | Push to `main` and manual dispatch only  | The release gate, run cold before tagging                                         |
| `full-mutation`                        | On `main` only, when a run would be cold | The `Mutation (full)` workflow it dispatches, and its weekly run                  |
| `ci / Latest peers in range`           | Opt-in in the reusable, not enabled      | Nothing                                                                           |
| `security / Semgrep`                   | Opt-in in the reusable, not enabled      | The `codeql` workflow, a different static analyser                                |
| `security / Audit registry signatures` | Opt-in in the reusable, not enabled      | Nothing                                                                           |

There is no `paths` or `paths-ignore` filter anywhere in `ci.yml`, so nothing is
skipped _because of_ which files a change touches — the same ones skip on a
one-line README edit and on a rewrite of `src/`. In particular `scripts/` is
linted by `pnpm lint`, but not every script runs in
`ci.yml`. `dogfood-smoke-test.mjs` runs only in
`release.yml`, so a change to it is linted and not executed by a pull request.
`pnpm lint` also runs every `scripts/*.test.mjs` with `node --test`.

## Commits, Conventional Commits

Commit messages are validated by commitlint via the `commit-msg` hook:

```
<type>(<scope>): <subject>
```

Types: `feat | fix | docs | refactor | perf | test | build | ci | chore | revert`.
The `pre-commit` hook runs lint-staged (ESLint + Prettier on staged files).

## Pull requests

- Keep PRs focused and small.
- Record user-facing changes under the `Unreleased` section of `CHANGELOG.md`.
- All active CI checks must be green. The `ci` workflow runs on every pull
  request; the `codeql` and `scorecard` security workflows activate once the
  repository is public.

## License

By contributing, you agree that your contributions will be licensed under the
[MIT License](./LICENSE).

---

## Releasing

Publishing is driven entirely from CI through the `release.yml` workflow, which
uses npm OIDC trusted publishing (no long-lived npm token) and attaches build
provenance. Provenance and the security workflows (CodeQL, Scorecard, dependency review)
require a public repository; this repository is public, so those jobs run.

Go-live is a deliberate, manual sequence performed by a maintainer:

1. **Verify the gates.** A cold mutation run on the release commit (the
   `Mutation (full)` workflow dispatched on `main`, or `pnpm mutation:full`
   locally), then `pnpm prepublishOnly`, `pnpm build && pnpm test:e2e`, and
   `pnpm publish --dry-run` (confirm the tarball packs only `dist/`, `LICENSE`,
   `README.md`, and `CHANGELOG.md`).

   **`mutation:full`, not `mutation`.** `stryker.config.json` sets
   `incremental: true`, so `pnpm mutation` may reuse stored verdicts instead of
   executing a mutant — and a reused verdict for a static mutant can be stale.
   `mutation:full` deletes `reports/stryker-incremental.json` first, so every
   mutant runs. An incremental run cannot establish the bar below, because the
   bar is about mutants having been _executed_.

   The release bar for mutation is **100%**, and `break: 100` in
   `stryker.config.json` enforces it: a surviving mutant fails the run. An
   equivalent mutant is handled in the source, with a `// Stryker disable
next-line` directive carrying its reason, and `docs/mutation_testing_results.md`
   argues why no test can observe a behavioural difference. That argument must
   have been checked by **running the mutant**, not by reading it. When a
   directive cannot attach, rewrite the code so the equivalent construct is gone.

   **The bar reaches survivors, not ignored mutants.** A mutant suppressed by a
   `// Stryker disable` directive is excluded before the run, so no release
   re-adjudicates it: if a later test change makes it killable, the directive
   keeps suppressing it and nothing reports the drift. `check:mutants` enforces
   that each directive carries a reason; it cannot tell whether the reason is
   still true. Auditing that means removing a directive and running — a
   deliberate act, not something this gate performs.

   A killable mutant is never disabled to reach the number: that is forbidden
   here and recorded in the results doc as a standing rule.

   Two checks protect the number itself. `check:test-titles` fails when a test
   title is built from a value of a mutated file: a mutant changes the title, and
   the tests recorded for it are no longer selected. The `Mutation (full)` workflow
   fails above a ceiling of `RuntimeError` mutants, which the score leaves out
   (`scripts/check-runtime-errors.mjs` holds the number and the run it comes from).

2. **Confirm the version.** `package.json` `version` and the top dated
   `CHANGELOG.md` heading must both read the version being released.
3. **Confirm the repository is public.** Provenance publishing and the CodeQL,
   Scorecard and dependency-review gates all require it. It is public today; this
   step exists so a repository that was made private for any reason is not tagged
   for release while those jobs cannot run.
4. **Tag from `main`.** Push an annotated `vX.Y.Z` tag matching the manifest
   version. The tag push triggers `release.yml`, which verifies the tag against
   `package.json`, re-runs the release gates, and publishes with provenance.
5. **Post-publish verification.** Booting a fixture proves the package starts. It
   does not connect what the registry serves to the build the gates measured, and
   every gate above runs against a local build. Two checks close that gap.

   **Compare the published tarball against a local pack**, under distinct
   filenames — `npm pack @bymax-one/nest-config@<version>` and `npm pack` from the
   repository, then `diff -r` the unpacked trees. Distinct names matter: packing
   into the same directory overwrites the download, and the comparison then reads
   a tarball against itself and reports success.

   **Then a throwaway consumer installing from the registry**, not from a local
   path: typecheck it under `--module nodenext --strict`, and import from all
   three subpaths with `import` and `require`. Confirm `ConfigService` from the package
   root is the same object as from `./internal` — a copied class is a different
   injection token, and that is the property no source-level gate can see.

   Read the exit code rather than chaining `&& echo` onto a pipeline; a `tail`
   succeeding says nothing about the `tsc` before it.
