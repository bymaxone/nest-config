# v2.0 candidates

Changes judged too wide for a 1.x release. Each row states the limit as it holds today, what closing it
takes, and where the measurement is.

| Candidate                                   | Limit today                                                                                                                                                                                                                                                                                                                           | What closing it takes                                                                                                                                                                      |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Built-ins read live while a validation runs | The built-ins are compared with their load-time values before a validation starts and when it returns. A rule is host code and can undo its own change: one replaced and put back inside the validation is read live by the library and by Zod, which collects its issues with `Array.prototype.push`, so an invalid source can pass. | Take every built-in listed below at load and walk with index loops, as `src/builtins.ts` and `src/deep-freeze.ts` already do. [Measurement](#built-ins-read-live-while-a-validation-runs). |

## Built-ins read live while a validation runs

The freeze of the validated object (`src/deep-freeze.ts`), the redaction of its root, the fields,
freeze and escaping of the error, and the option reader take what they call at load
(cases in `src/builtins.after-boot.spec.ts`). What follows does not.

Reads of a global by name, inside a function that runs after host code may have run. Found with a
TypeScript AST scan of `src/*.ts` (specs excluded), value positions only:

| File                    | Global and use                                                               | Lines                                            |
| ----------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------ |
| `constraint-message.ts` | `String()`                                                                   | 112                                              |
| `env-validator.ts`      | `Object.assign`, `Object.create`, `Object.fromEntries`                       | 136                                              |
| `env-validator.ts`      | `Object.keys`                                                                | 685, 738                                         |
| `env-validator.ts`      | `Object.defineProperty`                                                      | 585                                              |
| `env-validator.ts`      | `Object.getPrototypeOf`                                                      | 484                                              |
| `env-validator.ts`      | `Reflect.get`                                                                | 650, 686                                         |
| `env-validator.ts`      | `Array.isArray`, `Symbol.toStringTag`                                        | 630, 633                                         |
| `env-validator.ts`      | `String()`                                                                   | 269, 270, 628                                    |
| `env-validator.ts`      | `new Map`                                                                    | 372                                              |
| `errors.ts`             | `Array.isArray`, `Number.isInteger`, `Object.keys`                           | 179, 183, 193                                    |
| `errors.ts`             | `Number()`, `String()`                                                       | 114, 115                                         |
| `errors.ts`             | `new TypeError`, `new RangeError` (changes only the class of what is thrown) | 131, 150, 180, 184, 189, 194, 200                |
| `host-promise.ts`       | `new TypeError` (changes only the class of what is thrown)                   | 56                                               |
| `source-mapping.ts`     | `Object.entries`, `Object.fromEntries`                                       | 187, 188, 212, 273, 274, 331, 332, 392, 393, 420 |

Line numbers drift as the files change; re-run the scan rather than trusting them.

Beside these, the same functions call methods through built-in prototypes, and iterate with
`for...of` and spread, which read the iterators live; most are found by
`grep -cE '\.(map|filter|flatMap|some|every|includes|join|push|slice|sort|find|indexOf|split|replace|trim|startsWith|padEnd|padStart|repeat|toUpperCase|entries|keys|values|set|get|has|add)\(|for \(const .* of |\.\.\.'`.

Not listed: option parsing in `config.module.ts` and `config.providers.ts`, which runs before the entry
check, so a replacement made there is refused by it; and the `ConfigService` constructor, which runs
right after its own check on the frozen root with no host code in between.
