# effect-bun

What every [Effect](https://effect.website) program in this repository shares,
imported as `@universe/effect-bun/<Module>` on [Bun](https://bun.sh). Anything
two packages would otherwise both write moves here.

## Modules

| Module                            | Provides                                                                                        |
| --------------------------------- | ----------------------------------------------------------------------------------------------- |
| [`Script`](src/Script.ts)         | `main`: runs an `effect/cli` command as the program on Bun, so its module can also be imported  |
| [`Subprocess`](src/Subprocess.ts) | Commands by argv (no shell) on Effect's `ChildProcess`; a non-zero exit fails with `ExitError`  |
| [`Atomic`](src/Atomic.ts)         | `replace`: writes a file beside its target and renames it over, so readers never see half of it |
| [`JsonSchema`](src/JsonSchema.ts) | Compiles upstream JSON Schemas (Draft-4 through 2020-12) into Effect `Schema` values            |
| [`Testing`](src/Testing.ts)       | `effect`: Effect tests under `bun test`, with Bun's services, a scope and temporary directories |

Every package's TypeScript scripts and tests ([catppuccin](../catppuccin),
[macos-desktop](../macos-desktop), [rex](../rex), [shell](../shell),
[skills](../skills), [xcode](../xcode), [xdg](../xdg)) are built on it.
