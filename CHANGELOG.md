# Changelog

All notable changes to `@bymax-one/nest-config` are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

Versioning is **not** strict [SemVer](https://semver.org/spec/v2.0.0.html) while this API is
pre-stable: breaking changes ship in minor and patch releases by explicit `@bymax-one` policy, so a
version number carries no compatibility information. The **Apply to a derived backend** note, on the
entries that carry one, is the compatibility contract — read it, not the number.

The `release.yml` workflow extracts the section matching the pushed `vX.Y.Z` tag
as the GitHub Release body, so each released version needs a matching
`## [X.Y.Z]` heading here.

## [Unreleased]

## [1.6.0] - 2026-12-15

### Added

- **`BymaxConfigModule` reports the `config` capability.** It registers a provider a host of capability
  contributions collects, such as `@bymax-one/nest-core` with `capabilities.enabled`, and
  `BYMAX_CONFIG_CAPABILITIES` exports the closed list of names. The entry is not public and carries no value,
  variable name or schema path. No dependency is added and there is no option.

  #### Apply to a derived backend
  1. If a contributor of your own claims `config`, or a name under `config.`, rename it under `app.`: a host
     that collects capabilities refuses a second contributor of `config`, and the boot fails.

### Changed

- **`hasSecretMarker` reads a trailing version as a copy word.** `API_KEY_V2`, `JWT_KEY_V_2` and `TOKEN_V10` now
  carry a secret marker. A bare `V` and a glued `API_KEYV2` do not. No answer changes from `true` to `false`.
- **`describeConfig` masks those names.** A leaf whose name ends in `KEY`, `KEYS`, `TOKEN` or `TOKENS` followed by
  a version, such as `CACHE_KEY_V2`, is now masked with `maskedReason: 'secret_name'` whatever `exposure` is
  declared, `plain` included, and no option turns that off. So a leaf that reported `'unclassified'` or `'declared'`
  now reports `'secret_name'`; one declared secret still reports `'secret'`. The counts in `totals` follow. Boot and
  validation are unaffected.

## [1.5.1] - 2026-12-13

### Added

- `@bymax-one/nest-config/admin`: `BymaxConfigAdminModule` and `ConfigDescriptionService`, which describe the validated configuration for a platform administrator without its secrets; `classifyLeaves`, `findUnclassifiedLeaves`, `hasSecretMarker` and the marker lists, for an application's tests. A variable nothing classifies is masked, and a name carrying a secret marker is masked whatever is declared. The entry adds no controller and no guard, and the root entry does not import it. See **Describing the configuration to an administrator** in the README.

  #### Apply to a derived backend
  1. Nothing changes until the module is imported.
  2. To use it, pass `BymaxConfigAdminModule.forRoot({ schema })` the same schema object given to `BymaxConfigModule`, and serve the service behind a platform-administrator guard.
  3. Mark secrets `meta({ secret: true })` and declare `meta({ exposure })` for what may be shown.

## [1.5.0] - 2026-12-13

### Added

- `BYMAX_CONFIG_PROVENANCE` and the `ConfigProvenance` type: which declared variables the source supplied. The record holds two read-only sets of variable names, `supplied` (a non-empty string in the source) and `declared` (every variable the schema reads), and never a value. `BymaxConfigModule` provides and exports it beside `BYMAX_CONFIG`.
- Leaf metadata `secret`, `exposure` and `description`, read through wrappers like `meta({ env })`, and namespace metadata `secret`, `exposure`, `title`, `description` and `group`. They describe a variable and do not change the configuration. `meta({ secret: true })` on a namespace marks every leaf of it as a secret; the key had no meaning on a namespace before.

### Changed

- **Behaviour change inside 1.x: a container depth limit counts schema nodes and plain objects together, along the longest route inside a leaf schema.** A nested `z.object` level costs more than one, so a deeply nested leaf schema that was read before can be refused with `BYMAX_CONFIG_INVALID` naming the container depth. A schema past a limit is refused whichever route is met first. That holds exactly for a schema without a cycle; for a cyclic one, the container limit is approximate and the verdict can differ with the order the keys are met.

  #### Apply to a derived backend
  1. Only a deeply nested leaf schema is affected; flatten it or split the namespace.

- **Breaking: a leaf that declares `meta({ secret })` with any value other than `true`, or `meta({ exposure })` with a value outside `'plain'`, `'url'` and `'masked'` (`'plain'` and `'masked'` on a namespace), now fails to boot** with `BYMAX_CONFIG_INVALID` at that leaf or namespace. `secret: true` beside `exposure: 'plain'` or `'url'` is refused the same way, as are `secret` other than `true` on a namespace and `secret: true` beside `exposure: 'plain'` on a namespace. A leaf that declares `exposure: 'plain'` or `'url'` under a namespace with `secret: true` is refused, and so is a `secret` or `exposure` declared inside a schema the search reaches in a leaf other than its wrappers and the sides of a pipe, where it could never be assigned to a leaf; before, both booted and the key was ignored. A lazy schema that recurses into a new node at every level, an unbounded schema, is refused with the depth error because a strict key below it cannot be ruled out. The search covers the properties of a schema's definition, so a key inside a check, a symbol-keyed field, a nested object or an entry of a `Map` or a `Set` is found too; a leaf schema that holds more than 100000 objects, or whose longest route of schema nodes and plain objects together is deeper than 256, is refused. A `z.lazy` getter on a leaf runs once at boot, and one that throws is refused with its message withheld, at that leaf the first time it is read. A `secret`, `exposure` or `description` on either side of a pipe or a `z.preprocess` is now read. An empty or non-string `description`, `title` or `group` is ignored.

  #### Apply to a derived backend
  1. Search the schemas for `secret:` and `exposure:` inside `.meta(`. Change `secret: false` to no `secret` key, and `exposure` to `'plain'`, `'url'` or `'masked'`.

## [1.4.0] - 2026-12-09

### Changed

- **Breaking: Node.js 26, NestJS 12 and an ESM-only package.** `engines` is `>=26.0.0`, and the `@nestjs/common` and `@nestjs/core` peers are `^12.6.0`. Node.js 24 and 25 and NestJS 11 are no longer supported. The CommonJS build is gone: no `.cjs` bundle, no `.d.cts` declaration and no `module` field, and each subpath's `exports` entry is `types` and `default`. On Node.js 26 `require()` loads the same ESM file `import` does.

  #### Apply to a derived backend
  1. Run on Node.js 26 or newer.
  2. Upgrade `@nestjs/common` and `@nestjs/core` to `^12.6.0`.
  3. A CommonJS TypeScript project on `module` `node16` or `node18` gets error TS1479 on the import: move it to `nodenext` (TypeScript 5.8 or newer) or `node20` (5.9 or newer).
  4. In a Jest suite, run Jest as `node --experimental-vm-modules node_modules/jest/bin/jest.js`; a CommonJS suite also needs Jest 30.4 or newer.
  5. Replace any path into `dist/` that names a `.cjs` or `.d.cts` file: import the package by its name or a subpath.

## [1.3.3] - 2026-12-07

### Fixed

- **An unset variable named `constructor` takes its default.** `process.env`, a class instance and an object built on either have a prototype that holds a `constructor`, which was read as the variable: boot failed with `invalid value (expected: string)`. The name is now read only as a property of the source's own, as `__proto__` already was.

  **Apply to a derived backend:** nothing to do unless a `source` supplies a variable named `constructor` through a parent object or a `Proxy` `get` trap; set it as a property of the source itself.

## [1.3.2] - 2026-12-07

### Fixed

- **An application with `@nestjs/graphql` boots again when the module is registered with `forRootAsync`.** Since 1.2.25 the options provider resolved to an object with no prototype and so no `constructor`, and GraphQL's discovery of providers threw a `TypeError` at startup, with `useFactory`, `useClass` and `useExisting` alike. The object keeps its null prototype and now has an own `constructor`, equal to `Object`, that is not enumerable, writable or configurable. `forRoot` was not affected.

### Changed

- Internal type-assertion refactors, with no behaviour change. In the published `dist/`, only `dist/internal/index.mjs` and `dist/internal/index.cjs` differ from 1.3.1; every other file of `dist/`, the type declarations among them, is the same.

## [1.3.1] - 2026-12-02

### Fixed

- **A setter on `Object.prototype` or `Array.prototype` can no longer replace, drop or add a value in the validated configuration.** Zod builds its parsed output by assigning into new objects and arrays, so an inherited setter ran on each write: it could replace a namespace or a leaf, swallow it, leave an accessor in its place, or add an undeclared key such as `then`. A validation now refuses when either prototype holds an accessor other than the engine's own `__proto__`. It checks when it starts, after the source is read, after the parse and, last, once the configuration is frozen. It also refuses a validated root that does not hold exactly the declared namespaces as objects, or that holds an accessor. The configuration returned is a copy the library builds from one read of each namespace, so host code that runs after that read, such as the key listing of a namespace held by a `Proxy`, can no longer remove, replace or add to what it holds. The refusal gives the number of accessors or keys, then the first of their names, and never a value.

### Behaviour change

- **A process with an accessor on `Object.prototype` or `Array.prototype` is refused at every validation**, even when nothing the accessor does reaches the configuration. The known case is the `should` style of an assertion library: chai's `should()` defines `Object.prototype.should` as a getter and setter, so a validation that runs after it is refused with `found at the start, 1 accessor: Object.prototype.should`. The testing helpers validate too. There is no option to allow it. The full build of core-js (`core-js` or `core-js/full`, 3.51.0) is refused the same way, for `Array.prototype.lastIndex` and `Array.prototype.lastItem`.

- **A namespace must be a plain object.** A namespace that an `overwrite` turns into a `Map`, a class instance or any object built on a prototype other than `Object.prototype` is refused, naming the namespace: the configuration holds a copy of each namespace's own properties, which would lose that object's internal state. A namespace held by a `Proxy` is returned as a plain copy, so its traps no longer run when the configuration is read.

#### Apply to a derived backend

In a process that validates a configuration, including a test suite that uses the testing helpers, use the
`expect` or `assert` style of the assertion library instead of `should`, or call `should()` only after the
last validation in that process. Import `core-js/stable` or `core-js/actual` instead of the full build. A namespace whose `overwrite` returns anything other than a plain object
returns a plain object instead, and reads its values from the configuration rather than from methods of
its own. No other declaration changes.

## [1.3.0] - 2026-11-29

### Fixed

- **A boot is refused when host code left a built-in replaced during the validation.** A rule that replaced `Array.prototype.push` with a function that does nothing made Zod drop its issues, and an invalid source was accepted. The built-ins are now compared again when the validation returns, and one still replaced refuses the boot with the count and no name or value. A replacement that the rule undoes before the validation returns is not detected.
- **The validated object is frozen and redacted, and the error keeps its fields, freeze and escaping, even when host code replaces a built-in while the validation runs.** A rule that replaced `Object.isFrozen`, `Object.freeze`, `Object.values`, `ArrayBuffer.isView` or the array iterator could leave the root or a namespace writable; one that replaced `Object.assign` or `Object.create` could leave the root printing its values; one that replaced `Object.defineProperty` or `Object.freeze` could leave the error without its `code` and `issues` or with a writable list; and one that replaced `Number.prototype.toString` could put a raw control character into an issue's message. Each of these now uses the value the built-in had when the module loaded, and the freeze walks by index. Other built-ins a validation reads are still read live: the README's security model says which are not, and a replacement of one can change which issues are reported.

### Changed

- **The testing placeholder synthesizer reads a leaf's definition through the types `zod/v4/core` publishes** instead of a local copy of their shape. Behaviour is unchanged. The import is type-only and does not reach the bundle.

### Build and release

- **The release gate is a cold mutation run that tests static code.** Static mutants are no longer ignored: the score is 100 %, 1356 of 1356 valid mutants detected, with no mutant ignored or disabled. The `Mutation (full)` workflow runs the gate in four parallel shards, with a per-shard ceiling taken from the slowest measured shard. It runs weekly and on dispatch, and CI dispatches it when a run on `main` would be cold.
- **The publish job's outbound connections are limited to the hosts a release needs**: the GitHub API and the Actions service, the npm registry, and Sigstore's Fulcio and Rekor. Any other host is refused. The build job still only audits its connections.
- **CI checks more.** Secret scanning on every change, formatting, declaration files in the type check, and the e2e suite in lint, with no warning tolerated. CI also runs the declared zod floor, the abort-on-error and descriptor-literal checks, and every script test. Every unconditional job is required.
- **The test fixtures that start git keep the caller's `GIT_*` variables out of their child processes**, so the suite run from a git hook does not write into the real repository.

No declaration change: there is nothing to apply to a derived backend.

## [1.2.29] - 2026-11-26

### Fixed

- **A testing placeholder for a number leaf stays inside the range of its number format.** A bound declared outside that range was taken as written: `uint32` with `min(-10).max(2)` gave a negative value, which validation refused.
- **A testing placeholder meets every bound a leaf declares on one side.** Of two minimums or two maximums, of a number or of a string length, only the one declared last was read.

### Documentation

- **README states a known limit: another variable's value that a rule wraps in an array or a `toString` object, and writes into a constraint field the line would print, can be printed.**

No declaration change: there is nothing to apply to a derived backend.

## [1.2.28] - 2026-11-26

### Changed

- **The unknown variables of a strict validation are ordered by sorting the source keys with no comparator, before they are judged.** The report is the same: ascending by UTF-16 code unit, which is the order the comparator it replaces gave for distinct keys.

### Fixed

- **A generated message withholds a field a rule filled with a source value, as described here.** A rule that raises a non-`custom` issue itself (`ctx.addIssue`) chooses what the printed fields hold, and 1.2.27 and earlier printed them, so the value reached the message, the report and the issues. The line now reads `invalid value` when a printed field holds its own variable's non-empty value anywhere inside it, or is, whole, another declared variable's non-empty value (a bound written as a number does not match another variable's string value). A native constraint that happens to contain the value is withheld too: `prod` against `z.enum(['development', 'production'])` reads `invalid value`. Any other text in a field is printed, as a `custom` message is.
- **A testing placeholder for a number leaf with an integer format is an integer.** A single fractional inclusive bound was taken as the value (`min(1.5)` gave `1.5`), a `float64` check was treated as an integer format, and the format `z.int()` records on the leaf itself was not read.
- **The placeholder synthesizer does not take a `lower`, `upper` or `exact` planted on `Object.prototype` for a bound of a leaf.**

### Documentation

- **Correction to the 1.2.27 known limit on a hijacked `Promise.prototype`.** The entry said a compile can succeed with `BYMAX_CONFIG` set to `null`. What was measured is narrower: a promise of Nest's own that the hijack answers for can swallow the rejection of the factory promise, so a compile can succeed without the configuration. `SECURITY.md` states the limit in those words.
- **The README states that the library has no metrics, health indicator or tracing spans, by design.**
- **`SECURITY.md` states what the value-free contract covers and what stays with the host.** The library never prints a leaf's raw value in the report, `message`, `stack`, the issues or what the hook receives. Your own `custom` message, a value your code transformed before writing it into an issue field, an error of your own code that is kept as `cause` and a configuration you print or serialize are outside the contract.
- **`BYMAX_CONFIG_UNKNOWN_KEY` is documented for its sources**: a strict source variable, a misspelled module option and an unmatched test override.
- **Statements corrected:** placeholders say nothing about secret strength; the `z.coerce.boolean()` refusal does not look inside a union, array or lazy schema; a test override is typed as the leaf's parsed output.
- **Now stated:** when `resolveSourceNames` throws, and that a leaf schema chain longer than 64 is refused.
- **Examples fixed:** the `ConfigIssue` error example no longer calls an unexported function, the `configTestingModule` example uses a port a bounded schema accepts, `BYMAX_CONFIG_OPTIONS` no longer shows an injection a consumer cannot make, a misdirected section link and the sample report's schema.

No declaration change: there is nothing to apply to a derived backend.

## [1.2.27] - 2026-11-24

### Fixed

- **An options factory or hook that returns a value that is not a promise is no longer awaited.** The `await` read `then` along the whole prototype chain, so an accessor planted on `Object.prototype` during the factory's own call could answer for the options. The library now finds `then` by descriptor and follows only a data function, into a promise of its own. A Proxy, an object with an own accessor `then`, or one whose `then` is an accessor on a prototype other than `Object.prototype` (a class getter), is read once: a throwing read refuses the result with the error as the cause, and a function it answers with is refused, not followed.
- **A thenable that an options factory or hook returns, and that resolves with a promise, is settled to that promise's value**, as an `await` would, so the options reach the module and a rejection of the inner promise refuses with it as the cause instead of going unhandled.
- **`ConfigService` no longer drops a non-enumerable accessor named `toJSON` or `then` from the namespaces it lists.** The check for the root's pinned data properties read `value` through the descriptor's prototype chain, so a `value` planted on `Object.prototype` made an accessor `toJSON` look like the pinned function. The field is now read only when the descriptor owns it, and the check of the validated root's own `then` reads its descriptor the same way.
- **A replacement installed while a validation runs no longer changes a decision.** The built-ins a validation decides with are taken when the module loads. Before, a getter of the source that replaced `String.prototype.startsWith`, `Array.prototype.sort` or `Set.prototype.has` made strict mode accept an undeclared variable.
- **`new BymaxConfigValidationError(issues)` formats with the built-ins taken at load**, as the library's own errors do.
- **A read-only or accessor `code` or `issues` planted on `Object.prototype` no longer makes the error constructor throw or hand its list to a setter.** Both are own fields written by definition.
- **The built-in baseline reads descriptor fields only from own properties**, so a `get`, `set` or `value` planted on `Object.prototype` is not taken for a field of a descriptor.
- **The baseline of built-ins records the well-known-symbol hooks on `String.prototype` as absent**, so a hook planted on them after the import is refused as a replacement.
- **A `then` or a `constructor` planted while a validation runs no longer answers for a promise the module hands to a caller that awaits it.** The promises the module returns to Nest are tagged with an own, non-writable, non-enumerable `constructor` equal to the intrinsic `Promise` taken at load, so an `await` takes them as they are and never reads a `then`. The result of the options factory is handed back in a box with no prototype, so a `then` on `Object.prototype` does not make the box a thenable.
- **The validated configuration carries an own, non-enumerable `then` of `undefined`**, so a `then` planted on `Object.prototype` is not found when a promise resolves with the root. It is visible to `Object.getOwnPropertyNames` and `Reflect.ownKeys`, and `'then' in root` is now `true`; `Object.keys`, JSON and `util.inspect` are unchanged, and `ConfigService` and `createTestConfig` skip it. A namespace named `then` keeps its own, enumerable `then`. A callable or accessor own `then` left on the root by a setter that ran during validation is refused with a `BymaxConfigValidationError`.
- **A native promise the options factory or the `onValidationError` hook returns is awaited without reading a `then` from it before the module uses it.** Accessors planted on `Promise.prototype` inside that call, which restore themselves on their first read, no longer answer for the promise: before, they could replace the options the factory returned or drop the cause a hook rejected with. The promise is pinned and awaited natively, and the fulfilment value is boxed so it is not read for a `then` a second time; a promise that cannot take a property, such as a frozen one, is followed through a new promise instead.
- **The constructor that tags a promise is taken from the engine, never from the global `Promise`.** It is read from the prototype an async function's promise has, so a host that replaced the global before the import (zone.js, bluebird, a subclass, a wrapper) still loads, as it did in 1.2.26, and the library keeps the engine's own constructor. The import stops, naming the cause, only when the `constructor` of that prototype is not a function whose `prototype` is that prototype. A replacement of both before the import is not told apart, and neither is any other replacement made before the import.
- **Known limits.** These guards are best-effort hardening against same-process code, which is trusted as it is in Node; see the threat model in `SECURITY.md`. A data `then` planted on `Object.prototype` during a host call can still be followed, the built-ins the options are copied with are read live after the options factory returns, a Proxy in the prototype chain of a returned value answers to host code (one whose prototype is itself makes the lookup of its `then` loop), a thenable that resolves with itself, or two that resolve with each other, never settles (a native `await` behaves the same way), and a throwing `Promise[Symbol.species]` planted during a call refuses the result of a frozen promise. Under a hijack of `Promise.prototype` in the same turn, Nest's own awaits are hijacked as well, and a compile can succeed with `BYMAX_CONFIG` set to `null` because Nest swallows the rejection of the factory promise. A setter on `Object.prototype` can still replace a validated value in the root that zod builds; that is not new.

No declaration change: there is nothing to apply to a derived backend.

## [1.2.26] - 2026-11-22

### Fixed

- **The option reader keeps working when `Object.hasOwn`, `Object.getPrototypeOf` or `Reflect.get` is replaced after the import.** They are taken when the module loads.
- **The module, the config provider and the options provider the library rebuilds around a factory have no prototype.** Nest reads keys such as `scope` and `useClass` from them by name, so a name planted on `Object.prototype` is not picked up from those objects. The providers a host brings in, and the objects Nest builds itself inside its builder, are left as they are and are not covered.

- **A chain of wrappers that is too deep is refused with the library's own error.** `resolveSourceNames`, which is public, raised a bare `TypeError` past the depth limit; it now raises a `BymaxConfigValidationError` that names the schema.
- **The walks over a schema check the namespaces themselves.** `findUnusableEnvOverrides` and `findCoercedBooleanLeaves`, called directly, read a leaf placed where a namespace belongs; they now refuse it as the validator does.
- **The search for a coercing boolean walks each node once.** A diamond of pipes made it take time that doubled with every level.
- **The placeholder synthesizer reads a definition as a copy of what zod put in it,** so a name planted on `Object.prototype` is not taken for a format, a bound or a kind.
- **The property descriptors the library defines are built with no prototype.** A `get`, `set` or `value` planted on `Object.prototype` was read from the descriptors of the error (`name`, `code`, `issues`, `cause`) and of the configuration's serializers, so it could make the constructor throw or change the value of `code` or `issues`; they are read from the descriptor itself now. What zod and Node define with their own descriptors is not covered.
- **A `Symbol.toStringTag` planted on a root prototype no longer makes a plain source a refused kind.** A tag the source carries, or a prototype that is not a root prototype supplies, and the engine's tests for the kinds that carry none, tell the kinds that are no record of variables apart.

- **A built-in the library calls that has been replaced since it loaded is refused.** The library records the built-ins it calls when the module loads, and a validation refuses to start when any of them differs by identity, reporting only the number that differ; nothing throws at import. Before, replacing one of them could leave the configuration printing its values, stop `strict` from refusing unknown variables or let a misspelled option through. The check counts by index, so a replaced iterator cannot hide the rest, compares an accessor by what it answers as well as by its getter, and counts a built-in it could not record at load as replaced. The refusal is built from references taken at load, so it is a structured `BymaxConfigValidationError` whichever built-in was replaced.
- **`__proto__` is read as an own property with the `Object.hasOwn` taken at load.**

No declaration change: there is nothing to apply to a derived backend.

## [1.2.25] - 2026-11-21

### Fixed

- **The copy of an issue no longer goes through the array iterator.** `new BymaxConfigValidationError(issues)`
  collected the fields of an issue into an array and destructured it, which asks the realm's
  `Array.prototype[Symbol.iterator]`; code that had replaced that iterator emptied the fields. Each field is
  now read by name.
- **The escaping of a field no longer goes through the String iterator.** Each field of an issue is written
  by `printable`, which walked the text with `for…of`; code that had replaced `String.prototype[Symbol.iterator]`
  emptied the field. The text is now read by index with `codePointAt` and `fromCodePoint` taken when the module
  loads, with the same escaping and bound.
- **The report no longer goes through the array iterator either.** The width of the variable column and the
  issue lines were computed with `for…of`, a spread and `map`; with `Array.prototype[Symbol.iterator]`
  replaced, the message lost its issue lines or a throwing iterator escaped from the constructor. The
  report is now built by index.
- **The escaping and the copy no longer follow a replaced `RegExp.prototype.test`, `RegExp.prototype.exec`,
  `Array.prototype.push`, `Reflect.get` or `Reflect.set`.** The unsafe-character check calls the `exec`
  taken when the module loaded, the copy of the issues assigns by index, and the copy and the report read
  and write through the `Reflect.get` and `Reflect.set` taken when the module loaded, so neither an unsafe
  character stops being escaped nor the copy stops being filled. Built-ins replaced after the import are
  not defended against beyond these: see the README.
- **A name planted on `Object.prototype` is no longer an option.** `forRoot`, `forRootAsync` and
  `createValidatedConfig` read their options by name, which also answers for the realm's root prototype,
  and the metadata of a schema was read for `open` and `env` the same way. With `Object.prototype.source` set, `createValidatedConfig({ schema })` validated that object in
  place of `process.env`; the other names turned strictness on, supplied a hook, a schema or a factory,
  opened every namespace to unknown variables, renamed the variable of every leaf, or made the module
  non-global. An option is now read from the object itself, from a class instance (its own fields and the
  accessors of its class), or from any prototype that has a prototype of its own. A name is not read when the
  first object that holds it, other than the options themselves, has no prototype: that is where the root
  prototype of any realm sits, and it is found without reading a property of it, so overwriting
  `Object.prototype.constructor` does not bring a planted name back. A name held only by a parent the host
  built with `Object.create(null)` is not read either.

- **A variable that only the root prototype of another realm supplies is no longer a value of the source.** A source created in another realm (a `vm` context) whose `Object.prototype` carried a required variable satisfied it, under `strict` too, because the test for an inherited value compared the answer against an object of the main realm. A source value is now read by the structural rule of the options: it is the source's own, or held on a class or a prototype that has one of its own, and it is never what the first holder on the chain answers when that holder is not the source and has no prototype, in any realm. A value held only by a parent the host built with `Object.create(null)` is not read either.

- **A name planted on `Object.prototype` is no longer taken for what a zod definition or schema holds.** The walks over a leaf schema followed `innerType` and `in` and read `type`, `coerce` and `shape` by name from the objects zod builds, which inherit from the root prototype. A planted `innerType` or `in` that pointed at a node whose own definition ended nowhere made the validation loop without end, and one carrying `meta({ env })` redirected a leaf to the variable it named; a planted `coerce` changed the refusal text of every boolean leaf, and a planted `shape` made a leaf pass for a namespace. These names are now read by the rule of the options, and a chain of wrappers past a fixed depth is refused with a `TypeError` that the validation reports as a read of the schema that threw.

### Tooling

- **`pnpm size` refuses a report on a stale `dist/`.** The `check-dist-fresh` script runs ahead of the
  size budget and fails when `dist/` is older than the sources it was built from. Nothing in the package
  changes.

No declaration change: there is nothing to apply to a derived backend.

## [1.2.24] - 2026-11-21

### Fixed

- **`new BymaxConfigValidationError(issues)` refuses a throwing read and a field that is no string.** A
  getter or a `Proxy` in the list that threw while the length, an entry or a field was read surfaced the host's
  own error, whose message can carry a value. It is now a `TypeError` of the library whose own message does not
  repeat the host's, with the thrown value kept as its `cause`: `util.inspect` and Node's uncaught-exception
  report print a `cause`, so the host's message can still reach a log from there. Each of `path`, `variable`,
  `code` and `message` must be a string, else a `TypeError` names the index and the field; a `code` that is no
  string, which 1.2.23 copied as it was, is refused, and a string `code` is written escaped and bounded like the
  others.
- **Only an array is a list of issues.** 1.2.23 read the list by index and accepted whatever answered a
  `length` and indices: an object such as `{ length: 1, 0: issue }`, an `arguments` object, an empty typed
  array and an empty string. Each is now a `TypeError` ("issues must be an array"). An array that claims no
  entries is refused only when it holds an own array index; a named property alone does not make it non-empty.

### Documentation

- **The README and the constructor documentation state the refusals** of `new BymaxConfigValidationError(issues)`.

**Apply to a derived backend:** nothing to change unless it builds a `BymaxConfigValidationError` itself. Pass
it a real array of issue objects whose `path`, `variable`, `code` and `message` are strings; an array-like, a
typed array, an `arguments` object or a string, and an issue whose `code` is no string, now throw instead of
building an error.

## [1.2.23] - 2026-11-21

### Fixed

- **`new BymaxConfigValidationError(issues)` copies the list by index.** The constructor copied the
  list through its own `map`, so a list whose `map` answered an empty array, as an `Array` subclass can,
  produced an error with no issues and a report that said "0 issues". The length is now read once, each
  entry and each field of an entry once, and a list that claims no entries while it lists some is refused
  with a `TypeError`, as is a length that is not a whole number or an entry that is not an object. A list of
  more than 10 000 issues is refused with a `RangeError` before an entry is read.
- **The class name of a rule's thrown Error is told by `util.types.isNativeError`.** An Error made in
  another realm, such as a `vm` context, failed `instanceof Error`, so the issue said "a rule threw a value
  that is not an Error" instead of naming its class.

**Apply to a derived backend:** nothing to change unless it builds a `BymaxConfigValidationError` itself
from a list that is not a plain array of issue objects; that now throws where it used to build an error
with fewer issues than the list held.

## [1.2.22] - 2026-11-21

### Documentation

- **The README names the `variable` field of an issue**, where the hook is described. A check that
  each member of a published contract is named by an inline-code span that is or begins with it
  found `variable` named only inside longer spans.
- **The README says that only a plain object is key-checked.** An options object that is not plain, an
  instance of a class or an object created with `Object.create` on an ordinary object, boots with a misspelled
  key silently ignored.

No runtime or declaration change: there is nothing to apply to a derived backend.

## [1.2.21] - 2026-11-21

### Fixed

- **A registration option the module does not read is refused.** `forRoot` and `forRootAsync`, and the
  object their options factory returns, dropped a key such as a misspelled `strict`, which left validation
  laxer without a word. A plain object that lists a key outside the options of the entry point is refused
  with a `BymaxConfigValidationError` whose issues (code `BYMAX_CONFIG_UNKNOWN_KEY`) name each key. An
  instance of a class is not examined: its own keys are its fields.
- **`onValidationError` that is set and is not a function is refused at registration** with a `TypeError`
  that names the type received. It was accepted, and on a validation failure became the `cause` of the error.
- **A `source` that is not an object of variables is refused.** An array, a `Map`, a `Set`, a function and a
  primitive give a `BymaxConfigValidationError` that describes what was received; an array was accepted.
- **A source variable named `__proto__` is taken only as a property of the source's own.** Read from a
  source whose prototype was not `Object.prototype`, it took that prototype object as its value.
- **The shape of a schema and of each of its namespaces is read once per validation**, so the bindings,
  the prefixes and the refusals describe one schema.

#### Apply to a derived backend

A registration that passes a key the module does not read now fails at boot: remove it, or fix its spelling.
This includes a plain object that the factory of `forRootAsync` returns, such as one with `isGlobal` (which
belongs to the `forRootAsync` options, not to the object the factory returns) or `{ ...process.env, schema }`:
it now fails when the options provider resolves, with every extra key listed by name and no value. Check that `onValidationError`, where you pass one, is a function, and that `source` is an object of
variables, not an array or a `Map`.

## [1.2.20] - 2026-11-21

### Fixed

- **A leaf or namespace named like a member of `Object.prototype` takes its default.** A leaf named
  `constructor`, `toString`, `valueOf` or `hasOwnProperty` was reported as missing even with a default,
  because the parse candidate inherited the member; the candidate has no prototype now (#223).
- **A declared source variable named like such a member is validated whatever it holds.** A number,
  a boolean, `null` or an array held under `toString` or `valueOf` as a non-enumerable property, inherited
  from a parent with no prototype or behind a `Proxy` was replaced by the default. Only what a plain
  object itself answers for the name is ignored.

### Changed

- A namespace or leaf named `__proto__` is refused with an `INVALID` issue. It could not be held as a
  property, so its value was dropped without a word.
  The issue reads `a namespace or leaf cannot be named __proto__: it cannot be held as a property`.
- A source from another realm that declares a variable named like a member of `Object.prototype`
  (`toString`) is validated, so the function it inherits from its own realm is refused rather than
  ignored: this realm's member is the only one recognised. It fails closed.

#### Apply to a derived backend

Rename any namespace or leaf named `__proto__`; nothing else needs a change.

## [1.2.19] - 2026-11-21

### Fixed

- **A value of a declared source variable that is not text is validated, whichever way the source holds
  it.** A number, a boolean, `null` or an array held as a non-enumerable property, an inherited property
  or behind a `Proxy` that lists nothing was replaced by the default; it is validated now, as when the
  property is enumerable. The README says that source values are strings.
- **The overrides of `createTestConfig` and `configTestingModule` are found by the names the schema
  declares.** An overrides object, or a namespace of one, held by a `Proxy` that lists no key, or built on
  a bare prototype, had every value dropped; they are applied now. An object whose prototype is a bare
  object with no prototype of its own is a plain object, where it was refused. A key the schema does not
  declare is reported only when the object lists it.
- **`ConfigService` lists no leaf of a namespace that is a function, a string or an array.** Their own
  `name`, `length` or indices were exposed as leaves.

### Changed

- Since 1.2.18, `ConfigService` accepts a `null` or `undefined` namespace, listing it with no leaves where
  it was refused with a library error, and refuses a string as the configuration root, which it accepted
  and listed by index.

#### Apply to a derived backend

- A source that held a declared variable as a non-enumerable or inherited property, or behind a `Proxy`,
  with a value that is not text used to get the default. The value is validated now, so a number, a
  boolean, `null` or an array that does not satisfy the schema is refused at boot. Pass text, or leave
  the variable out to take the default.
- An overrides object of `createTestConfig` or `configTestingModule` held by a `Proxy` that lists no key,
  or built on a bare prototype, used to have its values dropped or the object refused. Its values are
  applied now, so a test that relied on the placeholder where it passed such an object passes its own
  value instead.

### Documentation

- The README and the `ConfigService` documentation say that `BYMAX_CONFIG` must be a plain object with
  own fields: a `Proxy` that lists nothing is read as an empty configuration.

## [1.2.18] - 2026-11-21

### Fixed

- **A declared source variable held as a non-enumerable or inherited property is found.** The source
  was copied with `Object.entries`, which lists only own enumerable keys, so a variable supplied that
  way read as missing and a default silently replaced the host's value. The declared variables are read
  by name, each property once, and the other keys are listed as before, so strict mode reports the same.
- **The overrides of `createTestConfig` and `configTestingModule` and the configuration given to
  `ConfigService` are read by their own property names.** A non-enumerable namespace or leaf was dropped
  without a word. A symbol key is ignored.
- **A plain object made in another realm is accepted as overrides.** It was refused because its
  prototype is another realm's `Object.prototype`.

#### Apply to a derived backend

- A source that held a declared variable as a non-enumerable or inherited property used to supply the
  default in its place. It now supplies the value. A host that depended on the default there leaves the
  variable out.
- An override held in a non-enumerable namespace or leaf of the test helpers used to be ignored. It is
  applied now.

### Documentation

- The README names `libraryError` among the exports of `./internal` and says that code importing it can
  forge the errors the guards pass through unchanged: the brand protects against an ordinary throw of the
  public error class, not against a deliberate import of that subpath.
- The README states three edges of the guarded reads: a hook that rethrows a library error from
  another validation ends as the boot's own validation error with the hook's error as `cause`; a
  library error that crosses the CommonJS and ESM copies of the package is wrapped, with the original as
  `cause`; and `ConfigService.get` and `has` run `toString` on the path they are given, while `getAll()`
  returns the object the service was given. A library error that your code catches and throws again later
  keeps passing the guards, since the mark does not expire; it carries only the library's text.

## [1.2.17] - 2026-11-21

### Fixed

- **A configuration that runs host code which throws no longer escapes `ConfigService` raw.** The
  service reads the injected object when it is built and in `toJSON`, under the same guard as the other
  host reads: a throwing Proxy or getter is refused with a `BymaxConfigValidationError`
  (`reading the configuration`) and the original as its `cause`.
- **A validation error that the host builds and throws is refused like any other error.** The class is
  public, so a getter or a factory could throw a `BymaxConfigValidationError` of its own and have it
  reach the caller as the library's, with the host's issues and no `cause`. The library marks the errors
  it raises and passes only those through a guard; the host's is refused as the withheld issue, with it as
  the `cause`. An error the library raised inside a call that your factory makes to it still passes
  unchanged.
- **A lone surrogate in an issue field is written as an escape.** `\ud800` to `\udfff` joins the
  categories that were already written as escapes, so a report is well-formed UTF-16.

### Documentation

- The README says that the test helpers refuse a schema or an overrides argument that throws, that a
  leaf named by guidance can carry a path cut at 200 characters, and that an unknown override key is
  reported escaped and bounded without its value; that a factory result that never settles holds the
  boot; that a rule that throws keeps no `cause` on purpose, because what it throws can quote the value
  it received; and which characters stay as written.

#### Apply to a derived backend

- A host whose factory, getter or provider throws a `BymaxConfigValidationError` that it built itself
  now receives a `BymaxConfigValidationError` that the library built, and finds its own as `error.cause`.
- The `./internal` subpath, which carries no compatibility promise, gains `libraryError`.

### Tests

- The sweep spec covers `ConfigService`, and the row for `forRootAsync` now reaches a successful
  validation.

## [1.2.16] - 2026-11-20

### Fixed

- **A host accessor or Proxy that throws no longer surfaces its own error.** The options of `forRoot`
  and `forRootAsync` (including `isGlobal` and the `forRootAsync` keys), what an options factory or a
  `useClass` provider returns (read while it is awaited, so a Proxy trap, a revoked Proxy or a `then`
  getter that throws is covered), the schema and the structure read from it, and the `source` of
  `createValidatedConfig`, are read under a guard. A throw is refused with a `BymaxConfigValidationError`
  of one issue that names the step and the class of what was thrown, and the original is its
  non-enumerable `cause`. It used to reach the caller raw, with no library code. A factory that throws or
  rejects with its own error is refused the same way, since a promise cannot tell that from a result
  that throws while it settles; a `BymaxConfigValidationError` it throws passes unchanged.
  `createTestConfig` and `configTestingModule` refuse a schema or an overrides argument that throws the
  same way.
- **`createValidatedConfig` reads `source` once.** It read the option more than once, so an accessor
  that answered differently the second time validated `process.env` in place of the source it had
  handed over.
- **The text of an issue is bounded and escaped.** The variable, the path and the message of every
  issue, including a `custom` message and the names in an unknown-key or an override report, write a
  control character, a line or paragraph separator and any other invisible format character (a
  zero-width or directional mark, the soft hyphen, the byte order mark) as a `\uXXXX` escape (`\u{XXXXX}` past U+FFFF), and end with `…` once the output would pass 200 characters, an escape counting as its full length. A long or crafted name could flood a
  log line or rewrite it on a terminal.
- **A refused host read keeps its cause when the validation hook fails too.** The hook's own error is
  attached as the `cause` of a validation failure only when the failure has none, so a hook that throws
  or rejects can no longer replace the refusal with a `TypeError`.

- **The test helpers still tell a supplied override from a missing one when a name is long or escaped.**
  `createTestConfig` and `configTestingModule` attribute an issue to a leaf by the path it carries, and
  only when exactly one node of the schema, leaf or namespace, reports that path once escaped and
  bounded. Where two read alike the issue keeps its own description, so the guidance can be missing but
  never points at the wrong leaf.

  #### Apply to a derived backend
  - A host whose own `forRootAsync` factory, or the `create()` of its `useClass` or `useExisting`
    provider, throws or rejects no longer receives that error from a failed boot: it receives a
    `BymaxConfigValidationError`, and the original is its `error.cause`. Matching the original by
    identity (`error === original`), by `error.message` or by `error.code` stops working, and so does
    matching it by a class of your own (`instanceof MyError`) on the thrown error: read `error.cause` and
    match that. `error instanceof Error` and `error.cause === original` hold. A `BymaxConfigValidationError`
    your factory throws itself passes unchanged, with no `cause`, and a failure of the provider's
    constructor or of a dependency Nest injects into it is still Nest's own error. The text of the
    original reaches the Nest boot log only through the cause, which Node prints with the error, and never
    through the issue text or `error.message`.
  - A schema whose reading throws used to reach the caller as it was thrown. It is a
    `BymaxConfigValidationError` now, with the original as `error.cause`, and being one it is reported to
    `onValidationError` and written as the `CONFIG_VALIDATION_FAILED` log event.
  - The `./internal` subpath, which carries no compatibility promise, gains `guarded`, the step the guard
    is built on.

### Tests

- Test titles now state what their assertions check, and the rows that asserted no log line
  carried a value now also assert that a line was written.

## [1.2.15] - 2026-11-20

### Documentation

- The README now says what a host logger's rejected promise does: Nest drops the returned promise, so the
  rejection is unhandled and ends the process unless the application handles `unhandledRejection`. It
  previously said only that the rejection is outside what the module can observe. An end-to-end spec
  measures it in a child process through Nest's `Logger` against the built package.

### Tests

- The two specs that asserted a `jest` listener on `unhandledRejection` was never called no longer do:
  the test environment never delivers that event to a listener, so the assertion could not fail. They
  keep their assertions on the thrown error and its `cause`.

## [1.2.14] - 2026-11-20

### Fixed

- **`createValidatedConfig` reads `strict` once.** It read the option twice, once to refuse a non-boolean
  and once to decide strictness, so an accessor that answered differently the second time passed the
  check and then ran lax. One read now serves both.
- **A throwing host logger cannot change the validation failure.** The `CONFIG_VALIDATION_FAILED` event
  is written through the Nest `Logger`, which a host can replace. A logger whose `error` threw replaced
  the `BymaxConfigValidationError` with its own error and skipped the `onValidationError` hook. The write
  is now best effort: the validation error is still thrown and the hook still runs. A rejected promise
  from a host logger is not covered: the Nest `Logger` drops the value its `error` returns.

### Documentation

- The README states that the `strict` refusal also applies to a `strict` returned by a `forRootAsync`
  class or existing provider, not only a factory, and that a throwing logger does not change the outcome.

## [1.2.13] - 2026-11-20

### Fixed

- **`createValidatedConfig` refuses a `strict` that is not a boolean.** The `./internal` function the
  module's provider calls read any value other than `true` as lax, so a non-boolean `strict` there turned
  strict mode off silently, where the module's `forRoot` and `forRootAsync` already refuse it in 1.2.12. It
  now throws the same type-only `TypeError`: `createValidatedConfig: strict must be a boolean, received
<type>`. `undefined` and `null` still mean the default.

  #### Apply to a derived backend
  - A host that calls `createValidatedConfig` from `./internal` with a `strict` that is a number, a string
    or any other non-boolean now gets the `TypeError`. Pass the boolean.

## [1.2.12] - 2026-11-17

### Added

- **A stable log event for the validation failure.** When the provider throws a
  `BymaxConfigValidationError`, the module writes one object message through the Nest `Logger`, context
  `BymaxConfig`, before the `onValidationError` hook runs: `{ event, message, issues }` with the event
  `CONFIG_VALIDATION_FAILED`, the number of issues and no value. The README has a Log Events table.

### Changed

- **`isGlobal` and `strict` must be booleans.** Any value other than a boolean, `undefined` or `null`
  throws a `TypeError` naming the method, the option and the type received, never the value, at
  registration, or for a `strict` a `forRootAsync` factory, class or existing provider returns, when the
  options provider resolves.

  #### Apply to a derived backend
  - A host that passed `isGlobal` or `strict` as a number, a string such as `"false"`, or any other
    non-boolean now fails: at registration, or, for a `strict` that a `forRootAsync` factory, class or
    existing provider returns, when the options provider resolves. Pass the boolean. In 1.2.11 only `false` scoped the module and
    every other value registered it globally, so a value that was not `false` meant global; replace it
    with `true`, or omit the option. Only `true` made `strict` strict, so any other value meant not
    strict; replace it with `false`, or omit the option.
  - A log pipeline that matches the validation failure can match the `event` field,
    `CONFIG_VALIDATION_FAILED`, as well as the message text. The message is an object: an
    `@bymax-one/nest-logger` older than 1.4.23 prints it as `[object Object]`, so update it before
    upgrading; Nest's default logger prints it readably.

### Documentation

- The README documents every public export and option against the published declarations: the type,
  default and failure mode of each option and of the `forRootAsync` keys, the signatures of the testing
  helpers, what the `./internal` subpath is for, and that the error codes are raised at boot with no HTTP
  status. It no longer says that `./testing` builds its object from an explicit record: it synthesizes a
  source from the schema and the overrides.

## [1.2.11] - 2026-11-17

### Fixed

- **`isGlobal: undefined` or `null` registers a global module.** An own `isGlobal` key holding
  `undefined` or `null` overrode the builder's default, so `forRoot` and `forRootAsync` registered a
  module that was not global and `ConfigService` was not injectable outside the importing module.
  An `isGlobal` set to `undefined` or `null` now means the default.
- **Options held by an object with accessors are read.** The module copied the own keys of the options
  object, so options held by an object whose properties are accessors on its prototype (a class
  instance) were lost: a `get schema()` failed at boot with a raw `TypeError`, and a `get isGlobal()`
  was ignored. The known options are now read by property access, `source` included: the value is read
  first and the key is asked about only when the value is `undefined`, so options held by a `Proxy`
  with only a `get` trap keep their `source` instead of validating `process.env`.
- **A factory-returned `onValidationError: null` is no hook.** It was called and its `TypeError` was
  attached to the validation error as its `cause`. `undefined` and `null` now mean no hook, as
  `strict` and `isGlobal` already did.
- **A registration argument that is not an object is refused by type.** `forRoot` and `forRootAsync`
  throw a `TypeError` naming the method and the type received, never the value, and so does a
  `forRootAsync` factory, class or existing provider that resolves to something that is not an object.

  #### Apply to a derived backend
  - A host that passes `isGlobal: undefined` or `isGlobal: null`, for example
    `isGlobal: flag ? false : undefined`, now gets a global module, as the default says. Pass `false` to
    scope the module to a submodule.
  - A `source` key that is present with `undefined` or `null` is still refused with a `TypeError`: a
    source that failed to load must not become `process.env`. Omit the key to validate `process.env`.
  - The `BYMAX_CONFIG_OPTIONS` token now carries only the options the module reads (`schema`,
    `source`, `onValidationError`, `strict`), also for what an asynchronous factory returns; a key a
    host adds beyond those no longer reaches it. A provider that read such a key from the token must
    read it from the host's own options.
  - `forRoot` and `forRootAsync` throw a `TypeError` when the argument, or what an asynchronous
    provider resolves to, is not an object. A function, or a class with static options, was read through
    its own properties in 1.2.10 and is refused now.
  - Only `false` scopes the module. An `isGlobal` of `0`, an empty string or `NaN` scoped it in 1.2.10
    because they are falsy; each now registers it globally, like `undefined` and `null`. A string such as
    `"false"` registered it globally in 1.2.10 and still does. Pass the boolean `false` to scope it.
  - `strict`, `onValidationError` and `isGlobal` accept `null` and `undefined` in their types, and the
    module reads both as the default. The declarations differ from 1.2.10 only by that widening.

### Documentation

- The README section on the root's serialization names more readers that show the values and
  states the sloppy-mode behaviour of the root's own `toJSON`.

## [1.2.10] - 2026-11-17

### Fixed

- **The configuration root no longer serializes its values.** The validated root printed every value
  when serialized as JSON, because only `util.inspect` was redacted. The root now carries a
  non-enumerable `toJSON` that returns `{ service: 'BymaxConfig', namespaces }`, the declared
  namespace names and no value.

  #### Apply to a derived backend
  - A call that serializes the root to read its values, such as `JSON.stringify(config)` or
    `JSON.stringify(configService.getAll())` to snapshot or diff the configuration, now gets the
    namespace names: `getAll()` returns the root. Read the values through a namespace of the root
    (`getAll().auth`) or a leaf (`get('auth.secret')`), or spread the namespaces you need.
  - A namespace named `toJSON` is refused at boot with a `BYMAX_CONFIG_INVALID` issue, because that name is the
    root's serializer. Rename the namespace.
  - It stops at the root. A namespace serialized directly (`JSON.stringify(config.auth)`) and a copy of
    the root made by spread, `Object.assign` or `structuredClone` show their values again, and `pino`'s
    `logger.info(config)` (the root as the merge object, not under a key) prints every value, because
    `pino` spreads the enumerable keys of the object it is handed. Log `{ config }` under a key, or better
    `{ namespaces: Object.keys(config) }`.
  - `toJSON` is an own, non-enumerable property of the root: it appears in `Object.getOwnPropertyNames`
    and `Reflect.ownKeys`, and `'toJSON' in root` is `true`. In strict mode code, deleting, assigning or
    redefining it throws a `TypeError`. `util.format('%j', root)` prints the names.

## [1.2.9] - 2026-11-17

### Fixed

- **`resolveSourceNames` refuses a top-level key that is not a namespace.** 1.2.8 made `validateEnv` and
  `createTestConfig` report such a key, such as `defineEnv({ mode: z.string() })`, as one
  `BymaxConfigValidationError`, but the exported `resolveSourceNames` still failed with a raw
  `TypeError: Cannot convert undefined or null to object` from the schema walk. It now throws the same
  typed error, with the same issues, before it reads the shape of a key that has none. The key is still
  named in the `BYMAX_CONFIG_INVALID` issue.

  #### Apply to a derived backend

  A call to `resolveSourceNames` on such a schema now throws a `BymaxConfigValidationError` instead of a
  raw `TypeError`: wrap the leaf in a `z.object` namespace, as
  `defineEnv({ app: z.object({ mode: z.string() }) })`, and update a `catch` that matched the raw
  `TypeError`. A schema the types accept is unaffected.

### Changed

- **Tooling only:** the function-length check is the family template, which also measures setup and
  teardown hooks.

## [1.2.8] - 2026-11-17

### Fixed

- **A top-level key that is not a namespace is refused with a typed error.** A schema handed to
  `defineEnv` with a flat leaf in the namespace position, such as `defineEnv({ mode: z.string() })`,
  which the types reject, used to fail the boot with a raw `TypeError: Cannot convert undefined or null
to object` from the schema walk. `validateEnv`, and so `forRoot`, and `createTestConfig` now report
  every such key in one `BymaxConfigValidationError`, in declaration order, as a `BYMAX_CONFIG_INVALID`
  issue: `is not a namespace; declare it inside a z.object({ ... }) namespace`. The issue's `variable`
  is the one the key itself derives, and no source value is read or printed.

  #### Apply to a derived backend

  A boot that crashed with that `TypeError` now fails with a `BymaxConfigValidationError`: wrap the
  leaf in a `z.object` namespace, as `defineEnv({ app: z.object({ mode: z.string() }) })`. A `catch`
  that matched the raw `TypeError` needs the typed error instead. A schema the types accept is
  unaffected.

### Changed

- **Tooling only:** CI now fails a function or a test body over 50 lines, and a spec without a purpose
  and layer header, unless the file or function is on a baseline that can only shrink; the
  `eslint-plugin-import-x` development dependency is at `^4.18.1`; the budget for the internal bundle
  is 4.84 KiB brotli. No other source changed.

## [1.2.7] - 2026-11-14

### Fixed

- **A schema rule that throws is one issue of the aggregated error.** A `.transform` that calls
  `JSON.parse`, or a `.refine` that throws, used to escape the validator as the raw exception, with
  the received value in its message, outside the report and without running `onValidationError`. It is
  now one `BYMAX_CONFIG_INVALID` issue for the whole schema, with an empty `path` and the variable
  `(schema)`: `a rule threw SyntaxError; its message is withheld because it can carry the value`. Only
  the class name of an `Error` is named, and only when it is plain code. The hook runs, the override
  and unknown-key issues of the same boot are still reported, and the leaves after the throw are not.

  #### Apply to a derived backend

  A boot that failed with a raw `SyntaxError` or `TypeError` from a rule now fails with a
  `BymaxConfigValidationError`: update a `catch` that matched the raw class, and expect
  `onValidationError` to run for it. Report a failed rule with `.refine` or `ctx.issues.push`, which
  names the leaf, instead of throwing. A test that expected `createTestConfig` to rethrow a rule's
  exception now receives the one withheld issue.

- **A `Buffer`, a typed array or a `DataView` leaf no longer crashes the boot.** `deepFreeze` threw
  `Cannot freeze array buffer views with elements` on a decoded key such as
  `z.string().transform((s) => Buffer.from(s, 'base64'))`, as a raw `TypeError` outside the report.
  Such a view is now returned as it is, so its bytes stay writable, and the object that holds it is
  frozen. Any other value whose freezing throws is reported as one withheld issue, like a throwing
  rule: `freezing the validated configuration threw TypeError; its message is withheld because it can
carry the value`.

  #### Apply to a derived backend

  A schema that decodes a secret to a `Buffer` now boots. Copy the view where it must not change. A
  boot that crashed with the raw `TypeError` now reports one `BymaxConfigValidationError`, and
  `onValidationError` runs.

- **One very long variable name no longer pads every line of the report.** The variable column grows
  with the longest name up to 64 characters, then stops; a longer name is listed whole and still ends
  in the two-space gutter. A 128 KiB name beside a short one used to make every other line as long.
  Nothing to apply in a derived backend.

### Changed

- **A leaf built on `z.coerce.boolean()` is refused at boot.** That rule is `Boolean(value)`, so
  `'false'` and `'0'` parse to `true` and a flag can never be turned off. The boot now reports each such
  leaf, directly or under a wrapper such as `.optional`, `.default`, `.pipe` or `.transform`, as one
  `BYMAX_CONFIG_INVALID` issue that names the leaf: `uses z.coerce.boolean(), where 'false' parses to
true; use z.stringbool()`. `z.coerce.number()` is not refused; the README's Production Checklist
  covers its blank-string trap.

  #### Apply to a derived backend

  Search the schemas for `z.coerce.boolean()` and replace it with `z.stringbool()`, which reads
  `'false'` and `'0'` as `false`; a flag that relied on `'false'` meaning `true` changes value. A
  `z.coerce.boolean()` inside a union, array or lazy schema is not detected, so use `z.stringbool()`
  there too. Fixtures in tests that used the refused rule need the same replacement.

- **The raw configuration root prints `[BymaxConfig: values redacted]` under `util.inspect`.** It
  carries a non-enumerable property keyed by `util.inspect.custom`, so `console.log(config)`,
  `util.format` and Nest's text `ConsoleLogger` show no value, whether the root is injected through
  `BYMAX_CONFIG` or returned by `ConfigService.getAll()`. `Object.keys`, spread, `JSON.stringify` and
  equality are unchanged. A JSON logger (`pino`, Nest's `ConsoleLogger` with `json: true`), a namespace
  printed directly and `JSON.stringify` of the root still show their values.

  #### Apply to a derived backend

  Code that logged the root to read it now sees the marker: read leaves through `ConfigService.get`.
  Never log the root or a namespace to a JSON logger; use its key-based redaction for anything that can
  reach it.

- **The README has a Production Checklist.** One section after the Security Table lists the ways a
  production boot goes wrong and the fix for each. Documentation only.
- **Tooling only:** `release.yml` is the org npm-release template, so the job that holds the publish
  credential installs nothing and runs no package script, and the gates run against the tarball that is
  published; the budget for the internal bundle is 4.73 KiB brotli.

## [1.2.6] - 2026-11-13

### Changed

- **The package is built with tsup 9.** The six JavaScript bundles (`index`, `testing` and `internal`,
  each in ESM and CommonJS) are byte-identical to 1.2.5. The only difference in `dist/` is how the two
  `./internal` declaration files spell their export list: one `export { ... }` with inline `type`
  modifiers became an `export { ... }` of values plus an `export type { ... }` of types, naming the
  same exports. Nothing to apply in a derived backend.
- **The README is shorter and in the house section order.** The `.` row of the subpath table now lists
  `ConfigErrorCode`, the Security Table says the source is `process.env` or the record you inject, and
  the nest-logger bug history is one line: use `@bymax-one/nest-logger` 1.3.0 or later. Each property
  is stated once, in Features.
- **Tooling only:** a CI check fails a tracked source file over 800 lines unless it is on a shrinking
  baseline, a development tool mutates `as const` tables one entry at a time, the mutation inventory
  now fails a unit test that did not run in the mutation run, and the dev dependencies and pinned
  GitHub Actions moved forward. No runtime source changed.

## [1.2.5] - 2026-11-01

### Fixed

- **A test override that is not a plain object is one issue.** A namespace given `null` threw a raw
  `TypeError`, an array produced one issue per index, a `Map` or a `Date` applied
  nothing and said nothing, and a class instance had its own fields read as overrides. `createTestConfig` and `configTestingModule` now report each of them once,
  by name, as "the override for `x` must be an object", in the same `BymaxConfigValidationError` as any
  unmatched path. The overrides argument itself is held to the same rule and reported as "the overrides
  must be an object"; `undefined` and `null` still mean no overrides.

  #### Apply to a derived backend

  Run the test suites. A test that expected a `TypeError` for a `null` namespace now receives a
  `BymaxConfigValidationError`. A namespace override given as a class instance was applied field by
  field; it is now refused, so pass a plain object. A `Map` or a `Date` as a namespace override was
  ignored; it is now refused too.

### Changed

- **The shipped bundles no longer carry comments.** The build runs `scripts/strip-bundle-comments.mjs`
  after `tsup`: every comment is removed from `index.mjs` and `index.cjs` except the legal,
  bundler-annotation and region-marker ones the script keeps, and the script proves with the
  TypeScript parser that it changed no code. The documentation people read
  comes from the `.d.ts` files, which are untouched. The internal bundle goes from 22,079 to 16,652
  bytes and the package from 68.3 to 65.5 kB. Nothing to apply in a derived backend.
- **The internal bundle has a size budget.** `scripts/check-size.mjs` gates `dist/internal/index.mjs`,
  which carries nearly all of the code, at 4.6 KiB brotli. Tooling only.

## [1.2.4] - 2026-11-01

### Fixed

- **A `source` that is present but `undefined` fails the boot.** `BymaxConfigModule.forRoot({ schema,
source: loadSource() })` used to validate `process.env` when the loader returned nothing, and boot
  successfully on configuration the host never meant to use. Passing the key with the value `undefined` or
  `null` now throws a `TypeError` ("source was provided but is undefined or null"); omitting the key still reads
  `process.env`.

  #### Apply to a derived backend

  Search for a `source:` option that can be `undefined`. If the host relied on the fall-back to
  `process.env`, leave the key out instead of passing `undefined`.

- **A `meta({ env })` that cannot name a variable is an issue.** An `env` that is present but is not
  a non-empty string (`''`, `undefined`, a number) used to be skipped, and the leaf read the variable
  derived from its path. The aggregated validation report now lists it, naming the variable the leaf
  would read and the kind of value found, on any layer of the leaf: an inner layer whose `env` is
  unusable is reported even when an outer layer's usable one wins. The issue is its own line for
  that leaf, before the line about its value. A leaf with no `env` at all is unchanged, and
  `resolveSourceNames` still answers the derived name.

  #### Apply to a derived backend

  Search the schemas for `meta({ env: ... })` whose argument can be empty or undefined (for example
  `meta({ env: process.env.X })`) and give it a real name or remove the call.

- **A test override that matches no leaf throws.** `createTestConfig` and `configTestingModule` used to
  drop an override for a path the schema does not declare (a misspelled leaf, an undeclared namespace,
  a stale override after a rename) and answer with a config that lacked it. They now throw a
  `BymaxConfigValidationError` listing every unmatched path, before any provider is built, even when
  the override's value is `undefined`. The path is the name shown in the report, and its footer asks
  for a fix in the test rather than a restart of the process. A namespace given something other than
  an object is reported once, by name, instead of once per character.

  #### Apply to a derived backend

  Run the test suites: an override that used to be silently ignored now fails. Correct the path or
  delete the override.

### Documentation

- A leaf that ends in `.catch(fallback)` replaces an invalid value with its fallback and reports no
  issue; the README now says so.

### Changed

- **A release that changes the public declarations must say so.** `check:api`
  (`scripts/check-api-surface.mjs`) compares the built declarations with the previous published
  version and fails when they differ unless the released version's CHANGELOG section has an
  "Apply to a derived backend" note. Tooling only: nothing to apply in a derived backend.
- **The mutation gate is 100.** `thresholds.break` moves from 95 to 100, and `high` and `low` with it,
  because a cold run on `main` now has no survivor. Tooling only: nothing to apply in
  a derived backend.
- **The camelCase-to-variable converter has no equivalent mutant.** The acronym boundary is now a
  zero-width lookaround instead of a capturing group with a quantifier whose shrunken form no input
  could tell apart. Every derived variable name is unchanged: a new spec compares the converter
  with the previous two-expression form on every string up to seven characters over
  `a`, `B`, `C`, `1` and `_`. Nothing to apply in a derived backend.

### Tests

- **The README Quick Start is executed, not only type-checked.** A new spec takes the schema, the
  `BymaxConfigModule.forRoot` registration and the `FeatureProvider` from the README text,
  compiles and runs them against a real Nest testing graph, and asserts the stated outcomes: a
  complete environment boots and the provider returns `<database url>::3000`, and an environment
  missing both required variables fails with one error naming both. A wrong argument shape or a
  value that fails validation now fails a test instead of reaching a reader. No source or
  published-surface change, so there is nothing to apply in a derived backend.

## [1.2.3] - 2026-10-31

### Fixed

- **A schema in which two leaves read one variable is rejected.** `a.bC` and `aB.c` both
  derive `A_B_C`, and `httpServer.port` and `HTTPServer.port` both derive
  `HTTP_SERVER_PORT`; so does giving two leaves the same `meta({ env })`. Each pair used to
  read one value silently, so setting the variable satisfied both leaves and neither could
  tell. `forRoot`, `createValidatedConfig` and the testing helpers now throw a
  `BymaxConfigValidationError` before the source is read, with one `BYMAX_CONFIG_INVALID`
  issue per colliding leaf naming the other leaves and the shared variable. There is no
  opt-out. `resolveSourceNames` still returns every binding. **Apply to a derived
  backend:** a colliding schema now fails at boot. Give one leaf of each pair a distinct
  `meta({ env })`, or read one leaf and derive the other value from it in the consumer.

## [1.2.2] - 2026-10-31

### Added

- **`resolveSourceNames` and the `SourceBinding` type are exported from the package root.**
  `resolveSourceNames(schema)` returns one `{ path, variable }` binding per leaf of a
  `defineEnv` schema, in declaration order: the environment variable that leaf reads. It is the
  function validation resolves its variables through, so the list equals what `forRoot` reads,
  and a test can assert that every variable the schema declares appears in `.env.example`
  without re-deriving the naming rules. Two distinct paths can derive one variable and both
  bindings are returned, and declared is not required; the README section lists what the list
  does not tell you. Both names were already importable from `./internal`, which promises
  nothing; they are public now. **Apply to a derived backend:** nothing is required; import
  `resolveSourceNames` from `@bymax-one/nest-config` rather than from `./internal`.

### Fixed

- **A rule on a namespace that names no leaf is reported, not dropped.** A `.check`, `.refine` or
  `.superRefine` on a namespace whose issue sets no `path` made the validation fail with
  `environment validation failed (0 issues)` and an empty report. It is reported against the
  namespace now: the issue's `path` is the namespace key, the variable column shows its prefix
  followed by `*` (`STORAGE_*`), and the author's message is kept; a rule on the whole schema
  reports `(schema)`. Such a rule runs once the namespace's own leaves are valid.
- **`meta({ env })` is found wherever it sits in the chain.** `z.string().meta({ env: 'L' }).default('x')`
  silently read the derived name, because a wrapper builds a node that carries no metadata.
  The override is read through them, the outermost usable one wins, and `resolveSourceNames` gives
  the same answer as validation. **Apply to a derived backend:** a leaf that wrote `meta({ env })`
  before a wrapper now reads that variable instead of the derived one; check that the variable is
  set where the derived name was.
- **An asynchronous `onValidationError` that rejects no longer leaves an unhandled rejection.** The
  provider awaits the hook, so the boot fails after it finishes, with the original validation error;
  the hook's error, thrown or rejected, is attached to it as a non-enumerable `cause`. A hook that
  threw was swallowed with no trace before. The hook's type returns `unknown`, so every existing
  hook still compiles; a hook that never settles now holds the boot, since there is no timeout.
- **`createTestConfig` and `configTestingModule` synthesize more leaf types and say what to
  override.** Leaf types that used to fail validation now get a placeholder or are left to the
  schema. A leaf no placeholder can satisfy (a regex, a `.refine`)
  fails with an issue that names it and says to override it, and `configTestingModule` raises
  that when it is called instead of when the module compiles.

### Documentation

- **The README now states what the code does.** The sample failure report printed messages
  the validator never produces and was misaligned; it is now the exact output for the inputs
  it documents. The Tech Stack and mutation-score figures, and the `configTestingModule`
  example, now match the code, and the library is no longer said to have property-based
  tests (the value-free guarantee is held by sentinel-secret tests).

- **Where "deep-frozen" stops is stated.** Plain objects and arrays are frozen; a `Date`, `Map`
  or `Set` leaf is frozen as an object but keeps its mutators.

### Tests

- **A contract spec pins the README to the code.** `src/readme-contract.spec.ts` parses the
  README and asserts its documented defaults, error catalog, peer table, mutation score and
  first sample report against the code, so the next drift fails CI.

## [1.2.1] - 2026-10-30

### Security

- **The `zod` peer range now starts at `4.6.6`, the first release without
  GHSA-mrhx-c7xc-m3w5** (high: memory exhaustion while validating oversized constrained
  collections). The range `^4.0.0` declared installs below it as supported, and the
  advisory applies to them in an application that validates untrusted collection input
  through its own schemas. **Apply to a derived backend:** raise `zod` to `4.6.6` or later
  (`pnpm up zod`); an install below it is outside the declared peer range.

### Documentation

- **Support policy: only the latest minor receives security fixes, and the Discussions
  link is gone.** `SECURITY.md` supports the latest minor alone; earlier versions get no fix and no
  backport, and the guidance is to upgrade. The issue-template chooser no longer links to
  Discussions; the security contact by e-mail remains.

- **`strict` names the two prefixed-variable sources a search will not find.** Both came
  from an adopter enabling it in a real deployment. A container's own `environment:` block
  assigns a variable whose host-side name is a different one, so a search over
  interpolations misses it — and it fails on the default path, because Compose assigns an
  unset interpolation the empty string rather than absent, and validation skips only
  `undefined`. Kubernetes service links appear in no file at all: at the default
  `enableServiceLinks`, a Service named `redis` supplies `REDIS_PORT`,
  `REDIS_SERVICE_HOST`, `REDIS_SERVICE_PORT` and the `REDIS_PORT_6379_TCP*` family into a
  closed `redis` namespace — a crash loop in production that never appears in CI.

  The cost of an open namespace is also stated in its sharpest form rather than its
  general one: the typo it cannot catch may be in that namespace's own declared variable,
  so `OTEL_ENABLE` is waived, the leaf falls back to its default, and the feature stays
  off with nothing reported.

## [1.2.0] - 2026-09-04

### Added

- **A namespace can declare itself open, so `strict` is usable next to a library that
  reads its own environment.** `strict` claims a declared namespace's entire variable
  prefix: a namespace named `otel` rejects the OpenTelemetry SDK's own
  `OTEL_EXPORTER_OTLP_ENDPOINT` and `OTEL_TRACES_SAMPLER`, and one named `redis` rejects a
  `REDIS_PORT` only a compose file reads. A prefix matching no declared namespace
  (`POSTGRES_*` with no `postgres` namespace) is never inspected, so the failure lands
  hardest exactly where a schema shares a prefix with another program — which is the common
  case. `OTEL_` is an open standard; a consumer cannot rename around it.

  `z.object({ ... }).meta({ open: true })` on the namespace waives unknown-key detection
  for the remainder of that prefix. The waiver is narrow by construction: declared leaves
  stay bound and validated (an open `otel` still reads and coerces `OTEL_ENABLED`), it
  applies per namespace rather than per schema, and a more specific closed namespace still
  claims its own variables (`otelExporter` beside an open `otel` still reports
  `OTEL_EXPORTER_TYPO`). Only the literal `true` opens a namespace.

  **The cost is stated rather than designed away:** an open namespace cannot distinguish a
  foreign variable from a misspelled local one, so a typo of `OTEL_ENABLED` passes and the
  leaf falls back to its default. The two cases are indistinguishable by name. Open the
  namespaces whose prefix genuinely belongs to another program, and leave the rest closed.

  Filtering the foreign names out of `source` is not an equivalent workaround and is worse
  in a way that is easy to miss: removing `OTEL_*` from the source also unbinds the declared
  `OTEL_ENABLED`, whose `.default()` then manufactures a plausible value while the variable
  silently stops being read.

### Security

- **Development-only advisories cleared; the published package was never affected.** Eight
  advisories landed against transitive development dependencies across this cycle:
  `browserslist` (GHSA-73wf-gq98-2v4g, GHSA-c83g-rgw3-j3cx, CVSS 7.5 each), `fast-uri`
  (GHSA-5jgf-p345-68v8, GHSA-jqff-g426-hqxp — host confusion; GHSA-f65p-4m7j-42xc,
  GHSA-fph4-wmhf-6fwf — server-side request forgery; CVSS 7.5 each) and `qs`
  (GHSA-4mjr-xmp4-gh2g, GHSA-x5fp-wj9c-mxmx, CVSS 6.3 each). All three are reached through
  the mutation-testing and commit-tooling chains, none is a runtime dependency, and the
  package ships only `dist` as runtime code — so no consumer resolved a vulnerable version
  through it.

  Recorded here rather than omitted as internal because a consumer reading an advisory feed
  needs to know whether a library in their tree pulled one in, and "it did not" is an answer
  only the maintainer can give. The floors now sit above every affected range and the
  lockfile resolves `browserslist@4.28.8`, `fast-uri@3.1.6` and `qs@6.16.0`.

### Documentation

- **`strict` now documents what it claims before you enable it.** The option read as an
  unambiguous improvement and gave no warning that a declared namespace claims its whole
  prefix — the behaviour was measured by a consumer only after enabling it broke a boot on
  five correct variables. The API reference gains a `Strict mode and shared prefixes`
  section covering the claim, the open-namespace opt-out, and its cost.

## [1.1.3] - 2026-08-18

**Documentation.** The runtime bundles are byte-identical to `1.1.2`. Five files differ: the
two `./internal` declaration files, by the JSDoc noted below; `README.md` and `CHANGELOG.md`;
and `package.json`, by its `version` field alone. Verified by hashing every file in the
published `1.1.2` tarball against this build.

### Documentation

- **How to report the failure is documented, because the two obvious ways are not
  equivalent.** `onValidationError` said what the hook is and nothing about logging what it
  hands you, which left the choice at the call site with no way to know the cost. `code` and
  `issues` are the only two own enumerable properties of `BymaxConfigValidationError`,
  while `name`, `message` and `stack` are non-enumerable as on any `Error`. That splits the
  outcome three ways by representation: an error object keeps everything when the serializer
  extracts the standard fields and copies the own enumerables, which are two separate steps; `error.stack` keeps the report and drops `code` and `issues`;
  and a plain `JSON.stringify(error)` keeps `code` and `issues` and drops the report.
  Which representation reaches the sink is decided by the logging call, and that call is
  library-specific — Pino serializes an error only as the merging object or under `err`,
  and drops it entirely when it is passed as a trailing argument. The machine-readable half is the easy one to
  lose, precisely because the report keeps arriving — `code` separates a configuration
  failure from any other boot failure, and `issues` is what an alert keys on per variable.

  Wrapping the error as a `cause` also keeps all of it, wherever the serializer walks the
  chain the same way. Measured against `@bymax-one/nest-logger` 1.2.7 and 1.2.9 rather
  than assumed: a fifteen-issue report crosses the chain with every issue and the full multi-line
  `message` intact.

  Versions 1.2.6 through 1.2.9 carry a defect the README states in full: handed this error
  **directly**, the redactor dropped the whole `err` field, leaving `_redactionFailed: true`
  and no report at all. The trigger was `issues` rather than `code`, and the property
  definition rather than freezing: this error is not frozen — it defines `code` and `issues`
  as non-writable, non-configurable own properties and freezes the issue list, while the
  instance stays extensible. Only the locked object property failed, because the redactor's
  clone inherited the locked descriptors and redefining a non-configurable property fails
  exactly when the value differs, which a structurally copied object does and an identical
  string does not.

  **Fixed upstream in `1.3.0`**, measured against the published package rather than taken on
  report: a real failure logged directly now arrives with `type, message, stack, code,
issues`, the full issue array and the multi-line report intact, and this error is left
  untouched. On an affected version the workaround stands, and it is something a consumer
  writes: a `catch` receives this error unchanged, since the module rethrows the instance it
  caught, so wrapping is an explicit `new Error(message, { cause: error })`.

  The rule also covers the call site where this failure usually lands: a `catch` in
  `main.ts` runs before any logging module is registered, so it reports through
  `console.error`. Node's inspector appends an error's own enumerables after the stack,
  so `console.error(message, error)` prints the report, the `code` and the expanded `issues`, while
  `console.error(message, error.stack)` prints the report alone — the same split, one layer
  earlier.

  The same fact is now stated on `BymaxConfigValidationError` itself, so it reaches a
  consumer through the published types and not only through the README.

## [1.1.2] - 2026-08-14

**Documentation only.** `dist/` is byte-identical to `1.1.1`, verified by hashing every file in
the published tarball against a local build. Inside the package only `README.md`, `CHANGELOG.md`
and the `version` field of `package.json` differ.

### Documentation

- **The `1.1.1` apply-note understated the work for a consumer with a mutation gate.** It said
  a derived backend has nothing to change, which is true for correctness and wrong as an
  estimate. Under Stryker, a message string literal is a mutant: authoring messages for rules
  that had none converts operator-facing prose into tested behavior, and a repo gating at
  `break: 100` fails until an assertion pins each message. Reported by a consumer adopting
  `1.1.1`, which added one assertion per message to keep its gate green.

  The honest version of the note: **upgrading changes nothing** — a rule that carries no
  message renders exactly as it did before, verified byte-for-byte on a real boot. **Writing
  the messages the release makes worth writing is real work**: wherever mutation testing is a
  gate, every message needs an assertion that covers it — one assertion on the rendered report
  can cover several — and that is the work the release exists to enable.

  Also worth knowing before writing them: a rule whose variable is _absent_ rendered
  `missing required value` on `1.1.0`, not `invalid value`. For a conditionally-required
  variable that is the more misleading of the two — nothing was forgotten, another variable
  made it required — so the before/after is larger than the `invalid value` case suggests.

- The mutation badge read **99.59%**; the score measured as the `v1.1.1` release gate is
  **99.61%**. The denominator grew with the new code — 14 more killed mutants in
  `env-validator.ts`, the only file the release changed executably, and the same single
  counted survivor — so the badge, the README claim and `docs/mutation_testing_results.md`
  now state the measured number, with a dated re-run entry recording it.

## [1.1.1] - 2026-08-14

### Fixed

- **A `custom` issue is reported with the message its author wrote.** `.check`, `.refine`
  and `.superRefine` all raise Zod's `custom` code, which carries no structural constraint
  to translate, so every one of them rendered as the literal `invalid value` and the rule's
  own explanation was discarded. Built-in codes were unaffected, which is what made it easy
  to miss: the report looked correct until a rule stopped being trivial. A conditional
  requirement, a cross-field rule or a security floor states itself only through that
  message, and the aggregated report is the one artifact an operator gets for a failure that
  stops the process.

  The message is used whether the variable is absent or present-but-invalid — "required
  when `X` is enabled" explains an absent variable better than `missing required value`
  does — while `issue.code` still classifies it as `BYMAX_CONFIG_MISSING` or
  `BYMAX_CONFIG_INVALID`, so machine consumers are unaffected. Whitespace runs collapse to
  single spaces to keep the one-line-per-variable layout; the column layout and the
  resolved `variable` name are unchanged.

  A `custom` issue raised without a message of its own still reads `invalid value`. Zod
  fills a message-less `custom` issue with its locale default before the validator sees it,
  so "no authored message" is recognized by matching that default (`Invalid input`) rather
  than by absence. Two consequences, both deliberate: the string is reserved, so a schema
  that authors it verbatim reports `invalid value`; and under a configured non-English Zod
  locale or a global custom error map the localized default does not match and is reported
  as written.

  Value-free stays a contract for the text this library generates. An authored message is
  schema text and is printed as written, including a value interpolated into it. The
  exception is now stated everywhere the guarantee is made: the `ConfigIssue`,
  `BymaxConfigValidationError` and `onValidationError` contracts, `env-validator`'s own
  contract, the README (including the security table) and spec 6.1.

  **Apply to a derived backend:** nothing to change. A schema that already raises `custom`
  issues with messages starts reporting them on the next boot.

## [1.1.0] - 2026-08-11

Coordinated ecosystem release aligning every `@bymax-one/*` package after the ioredis 6 /
bullmq 6 migration. **No source, runtime, or public-API change in this package** — the
published `dist/` is byte-identical to `1.0.3`; the changes below are development
and CI tooling only.

### Changed

- Bumped the `dev-dependencies` group with 3 updates. None of these reaches the published bundle.
- Bumped the pinned `pnpm/action-setup` CI action from 6.0.9 to 6.0.10.
- Bumped the pinned `github/codeql-action/upload-sarif` CI action from 4.37.4 to 4.37.6 in the
  codeql group.
- Reworked the mutation workflow to run incrementally on each push and to measure cold once a week.

## [1.0.3] - 2026-08-07

**Documentation and tooling.** `dist/` differs from `1.0.2` only in the text of the comments
described below; no runtime code changed.

### Changed

- **Equivalent mutants are documented in the source instead of only in the report.** Ten of
  the eleven now carry `// Stryker disable next-line <Mutator>: <reason>` on the line they
  apply to, which is the convention now shared across the `@bymax-one/nest-*` libraries. The
  measured score moves from **95.74%** to **99.59%** — no test and no production logic
  changed; Stryker excludes an ignored mutant from the denominator instead of counting it as
  one the suite failed to kill.

  Two needed the block `disable`/`restore` form, because `next-line` binds to the following
  statement and those mutants do not sit on one.

  The eleventh stays a **counted survivor**. A directive on the line above it was measured,
  not assumed, to do nothing — one does not attach to a `.replace()` inside a method chain,
  and the mutant still reported as surviving. Silencing it would take a block directive
  spanning the neighbouring `.replace()`, whose own regex mutants the suite does kill, and a
  killable mutant is never disabled to raise a number. It is argued in a plain comment at the
  line and counted in the report.

- The README claimed **Zero suppressions** as a rule. It states what is true now: every
  suppression carries its reason, in the grammar Stryker parses.

### Security

- **`js-yaml` is floored at the patched release** (GHSA-5p4m-2wfm-xmqj, CVSS 7.5), which was
  open as a Dependabot alert. It reaches this repo only through `jest` ->
  `babel-plugin-istanbul` -> `@istanbuljs/load-nyc-config`; this package declares
  `"dependencies": {}`, so `js-yaml` is never installed beside it and no consumer was
  exposed. `dist/` is unaffected. (Landed separately, recorded here because it ships in this
  version.)

### Added

- `check:mutants` gate (`scripts/check-mutation-directives.mjs`) — validates every
  `// Stryker` comment against the parser's own regular expression, rejecting a reason
  written after `--` instead of a colon, a reason wrapped onto a second comment line, a
  stray comma in the mutator list, and a mutator name Stryker does not know, which matches
  nothing and so silences nothing. Wired into CI and `prepublishOnly`.

## [1.0.2] - 2026-08-06

**Documentation only.** `dist/` is byte-identical to `1.0.1`.

### Documentation

- The mutation badge said **95.72%**; the re-measured score is **95.74%**. The report gains a
  dated re-run recording that three of the eleven documented equivalents were re-verified by
  running the mutants rather than by reading them.

## [1.0.1] - 2026-08-04

### Security

- `ConfigService` no longer discloses configured values when an instance is serialized.
  The validated root and its flattened lookup moved from TypeScript `private` properties —
  which are erased at runtime, leaving enumerable own properties — to ECMAScript private
  fields. `JSON.stringify`, `Object.entries`, object spread and `util.inspect` (including
  `showHidden`) previously emitted every secret the application declared in plaintext,
  which is what code that renders an injected provider incidentally does: a logger
  formatting its arguments, an error reporter capturing the scope of a throw.
- `ConfigService.toJSON` reports the declared namespace names and nothing else, so a
  serialized instance stays informative for debugging without carrying values.

Reading on purpose is unchanged. `get`, `has` and `getAll` return the same values as
before; only incidental serialization is affected. No API was removed.

## [1.0.0] - 2026-08-03

First published release. Everything below ships in it.

The `Fixed` and `Security` entries record defects found and corrected before
publication, not regressions any consumer saw — there is no earlier release to
have regressed from. They are kept because the reasoning is worth having.

### Added

- `defineEnv`: a thin, typed factory over `z.object(...)` establishing the
  two-level namespace convention, with deterministic `SCREAMING_SNAKE_CASE`
  source-variable mapping and a `meta({ env })` override for legacy names.
- Validation pipeline: a single aggregated pass over the source that never
  echoes raw values, exposed through `BymaxConfigValidationError`,
  `ConfigIssue`, and the frozen `ConfigErrorCode` catalog
  (`BYMAX_CONFIG_VALIDATION`, `BYMAX_CONFIG_MISSING`, `BYMAX_CONFIG_INVALID`,
  `BYMAX_CONFIG_UNKNOWN_KEY`).
- `BymaxConfigModule`: a global NestJS dynamic module with `forRoot` and
  `forRootAsync` registration, the `BYMAX_CONFIG` and `BYMAX_CONFIG_OPTIONS`
  Symbol injection tokens, and deep-freezing of the validated configuration
  before it enters the DI container.
- `ConfigService<TConfig>`: a typed accessor with compile-time dot-path
  inference (`get`, `getAll`, `has`) limited to the two-level namespace
  convention.
- `./testing` subpath: `createTestConfig` and `configTestingModule`,
  synthesizing a complete, schema-compliant source with selective overrides
  and running the exact production validation and freeze pipeline.
- Repository scaffold: package manifest with the two-subpath exports map,
  build tooling, lint and test configuration, mutation testing configuration,
  commit governance, and the open-source baseline files.

- **`pnpm check:exports`** runs `attw --pack . --profile strict` against the packed
  tarball, which is what surfaced both resolution defects above.
- **`pnpm check:runtime`** packs the tarball, lays it out the way npm would, and
  boots NestJS against it in ESM _and_ CommonJS, registering `configTestingModule`
  and resolving the root's tokens through it. Every other gate reads the source or
  the declarations, so a defect in how the entry points are bundled was invisible
  to all of them. Both run in CI, as their own release steps — they pack a
  tarball, and a pack nested inside a publish fails, so they cannot live in
  `prepublishOnly`.
- **An end-to-end spec for the `./testing` subpath**, run against `dist`. The e2e
  harness already resolved the built artifact but never exercised the two entry
  points together, which is the gap the defect lived in.

### Fixed

- **`configTestingModule()` provided tokens no consumer could inject.** Registering
  it from `@bymax-one/nest-config/testing` and then resolving `ConfigService` or
  `BYMAX_CONFIG` imported from the package root failed with
  `UnknownElementException` — the flow `configTestingModule`'s own documentation
  describes. `createTestConfig` rejected with a `BymaxConfigValidationError` that
  did not satisfy `instanceof` against the class the root exports, so a consumer
  narrowing on it silently reported an unexpected failure instead of a
  configuration one.

  Each entry point is a separate bundle, so `BymaxConfigModule`,
  `BymaxConfigValidationError` and the validation helpers the testing subpath
  reached by a relative path were copied into it. A copied class is a different
  injection token and a different `instanceof` target. The shared runtime now
  lives in one bundle, `./internal`, which both entry points import by package
  specifier — one identity in CommonJS as well as ESM, which code splitting could
  not give, since esbuild splits ESM only. The testing bundle drops from 20.7 KB
  to 6.2 KB, the duplicate being all of the difference.

- **CommonJS consumers resolved ESM type declarations.** The `exports` map
  declared a single `types` condition, so `require()` landed on `.d.ts` instead of
  `.d.cts` — `attw` reports it as _Masquerading as ESM_ on both subpaths. Types
  are now declared per condition.

- **`node10` type resolution failed outright** for both subpaths: the manifest
  carried no `main`, `module` or `types`, and no `typesVersions`. All four are now
  present.

### Security

- **Peer floors raised to exclude known-vulnerable NestJS versions.** The declared
  ranges were `@nestjs/common ^11.0.0` and `@nestjs/core ^11.0.0`, and both
  admitted versions carrying published advisories:

  | Peer             | Advisory                                                                                                                                    | Vulnerable                    | New floor  |
  | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | ---------- |
  | `@nestjs/common` | [GHSA-cj7v-w2c7-cp7c](https://github.com/advisories/GHSA-cj7v-w2c7-cp7c) — remote code execution via the `Content-Type` header              | `>= 11.0.0-next.1, < 11.0.16` | `^11.0.16` |
  | `@nestjs/core`   | [GHSA-36xv-jgw5-4q75](https://github.com/advisories/GHSA-36xv-jgw5-4q75) — improper neutralization of special elements in downstream output | `<= 11.1.17`                  | `^11.1.18` |

  A peer range is a statement about which versions this library supports. A floor
  below a published advisory tells a consumer that a vulnerable install is a
  supported one, and nothing in their tooling contradicts it — the install resolves
  cleanly and silently. Corrected before the first publish, so no released version
  ever carried the permissive range. No runtime behaviour changed.

[1.0.0]: https://github.com/bymaxone/nest-config/releases/tag/v1.0.0
[1.0.2]: https://github.com/bymaxone/nest-config/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/bymaxone/nest-config/compare/v1.0.0...v1.0.1
[1.0.3]: https://github.com/bymaxone/nest-config/compare/v1.0.2...v1.0.3
[1.1.0]: https://github.com/bymaxone/nest-config/compare/v1.0.3...v1.1.0
[1.1.1]: https://github.com/bymaxone/nest-config/compare/v1.1.0...v1.1.1
[1.1.2]: https://github.com/bymaxone/nest-config/compare/v1.1.1...v1.1.2
[1.1.3]: https://github.com/bymaxone/nest-config/compare/v1.1.2...v1.1.3
[1.2.0]: https://github.com/bymaxone/nest-config/compare/v1.1.3...v1.2.0
[1.2.1]: https://github.com/bymaxone/nest-config/compare/v1.2.0...v1.2.1
[1.2.2]: https://github.com/bymaxone/nest-config/compare/v1.2.1...v1.2.2
[1.2.3]: https://github.com/bymaxone/nest-config/compare/v1.2.2...v1.2.3
[1.2.4]: https://github.com/bymaxone/nest-config/compare/v1.2.3...v1.2.4
[1.2.5]: https://github.com/bymaxone/nest-config/compare/v1.2.4...v1.2.5
[1.2.6]: https://github.com/bymaxone/nest-config/compare/v1.2.5...v1.2.6
[1.2.7]: https://github.com/bymaxone/nest-config/compare/v1.2.6...v1.2.7
[1.2.8]: https://github.com/bymaxone/nest-config/compare/v1.2.7...v1.2.8
[1.2.9]: https://github.com/bymaxone/nest-config/compare/v1.2.8...v1.2.9
[1.2.10]: https://github.com/bymaxone/nest-config/compare/v1.2.9...v1.2.10
[1.2.11]: https://github.com/bymaxone/nest-config/compare/v1.2.10...v1.2.11
[1.2.12]: https://github.com/bymaxone/nest-config/compare/v1.2.11...v1.2.12
[1.2.13]: https://github.com/bymaxone/nest-config/compare/v1.2.12...v1.2.13
[1.2.14]: https://github.com/bymaxone/nest-config/compare/v1.2.13...v1.2.14
[1.2.15]: https://github.com/bymaxone/nest-config/compare/v1.2.14...v1.2.15
[1.2.16]: https://github.com/bymaxone/nest-config/compare/v1.2.15...v1.2.16
[1.2.17]: https://github.com/bymaxone/nest-config/compare/v1.2.16...v1.2.17
[1.2.18]: https://github.com/bymaxone/nest-config/compare/v1.2.17...v1.2.18
[1.2.28]: https://github.com/bymaxone/nest-config/compare/v1.2.27...v1.2.28
[1.2.29]: https://github.com/bymaxone/nest-config/compare/v1.2.28...v1.2.29
[1.4.0]: https://github.com/bymaxone/nest-config/compare/v1.3.3...v1.4.0
[1.3.3]: https://github.com/bymaxone/nest-config/compare/v1.3.2...v1.3.3
[1.3.2]: https://github.com/bymaxone/nest-config/compare/v1.3.1...v1.3.2
[1.3.1]: https://github.com/bymaxone/nest-config/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/bymaxone/nest-config/compare/v1.2.29...v1.3.0
[1.2.27]: https://github.com/bymaxone/nest-config/compare/v1.2.26...v1.2.27
[1.2.26]: https://github.com/bymaxone/nest-config/compare/v1.2.25...v1.2.26
[1.2.25]: https://github.com/bymaxone/nest-config/compare/v1.2.24...v1.2.25
[1.2.24]: https://github.com/bymaxone/nest-config/compare/v1.2.23...v1.2.24
[1.2.23]: https://github.com/bymaxone/nest-config/compare/v1.2.22...v1.2.23
[1.2.22]: https://github.com/bymaxone/nest-config/compare/v1.2.21...v1.2.22
[1.2.21]: https://github.com/bymaxone/nest-config/compare/v1.2.20...v1.2.21
[1.2.20]: https://github.com/bymaxone/nest-config/compare/v1.2.19...v1.2.20
[1.2.19]: https://github.com/bymaxone/nest-config/compare/v1.2.18...v1.2.19
[Unreleased]: https://github.com/bymaxone/nest-config/compare/v1.6.0...HEAD
[1.6.0]: https://github.com/bymaxone/nest-config/compare/v1.5.1...v1.6.0
[1.5.1]: https://github.com/bymaxone/nest-config/compare/v1.5.0...v1.5.1
[1.5.0]: https://github.com/bymaxone/nest-config/compare/v1.4.0...v1.5.0
