/**
 * Declare exceptional clean-tree work without loading generated bindings.
 * The CLI checks the provider root and chooses policy before calling Build.
 */
type Target = "bindings" | "build";

// Distinguish a constructor result from a record that merely names a provider.
export class Bootstrap {
  public readonly target: Target;

  public constructor(target: Target) {
    this.target = target;
    Object.freeze(this);
  }
}

export const bootstrap = (target: Target): Bootstrap => new Bootstrap(target);
