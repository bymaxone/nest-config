# v2.0 candidates

Changes judged too wide for a 1.x release. Each row states the limit as it holds today, what closing it
takes, and where the measurement is.

| Candidate                                   | Limit today                                                                                                                                                                                                                              | What closing it takes                                                                                                                                                                      |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Built-ins read live while a validation runs | The entry check compares the built-ins with their load-time values before a validation starts. Host code that runs inside the validation (a rule, a getter of the source or of the schema) can replace one the library reads afterwards. | Take every built-in listed below at load and walk with index loops, as `src/builtins.ts` and `src/deep-freeze.ts` already do. [Measurement](#built-ins-read-live-while-a-validation-runs). |

## Built-ins read live while a validation runs

The freeze of the validated object (`src/deep-freeze.ts`), the redaction of the root
(`Object.defineProperty` in `src/config.providers.ts`), the escaping of issue text and the option
reader take what they call at load. What follows does not.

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
| `errors.ts`             | `Object.defineProperty`                                                      | 290, 303, 313                                    |
| `errors.ts`             | `Object.freeze`, `Object.setPrototypeOf`                                     | 147, 317, 325                                    |
| `errors.ts`             | `Array.isArray`, `Number.isInteger`, `Object.keys`                           | 169, 173, 183                                    |
| `errors.ts`             | `Number()`, `String()`                                                       | 104, 105                                         |
| `errors.ts`             | `new TypeError`, `new RangeError` (changes only the class of what is thrown) | 121, 140, 170, 174, 179, 184, 190                |
| `host-promise.ts`       | `new TypeError` (changes only the class of what is thrown)                   | 56                                               |
| `option-read.ts`        | `Object.assign`, `Object.create`                                             | 24                                               |
| `source-mapping.ts`     | `Object.entries`, `Object.fromEntries`                                       | 187, 188, 212, 273, 274, 331, 332, 392, 393, 420 |

Line numbers drift as the files change; re-run the scan rather than trusting them.

Beside these, the same functions call methods through the prototypes of arrays, strings, maps and sets,
and iterate with `for...of` and spread, which read the iterators live. Lines matching
`grep -cE '\.(map|filter|flatMap|some|every|includes|join|push|slice|sort|find|indexOf|split|replace|trim|startsWith|padEnd|padStart|repeat|toUpperCase|entries|keys|values|set|get|has|add)\(|for \(const .* of |\.\.\.'`:
`env-validator.ts` 39, `source-mapping.ts` 18, `errors.ts` 2, `report-formatter.ts` 2,
`constraint-message.ts` 1.

Not listed: option parsing in `config.module.ts` and `config.providers.ts`, which runs before the entry
check, so a replacement made there is refused by it; and the `ConfigService` constructor, which runs
right after its own check on the frozen root with no host code in between.
