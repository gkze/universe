import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Path, Schema } from "effect";
import { appVersion, packageRoot, releaseArchive } from "#Build";
import { YAML } from "bun";
import { expect } from "bun:test";

const step = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  run: Schema.optionalKey(Schema.String),
  if: Schema.optionalKey(Schema.String),
  env: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
});
const release = Schema.Struct({ steps: Schema.Array(step), if: Schema.String });
const workflow = Schema.Struct({
  env: Schema.Struct({ APP: Schema.String, CLI: Schema.String }),
  jobs: Schema.Struct({
    release,
  }),
});

// Read the publishing job as data. Neither the release command nor gh runs.
Testing.effect("the uploader uses the planned tag, built archive and triggering commit", () =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    const file = path.resolve(yield* packageRoot(), "../../.github/workflows/meerkat.yml");
    const { env, jobs } = yield* Schema.decodeUnknownEffect(workflow)(
      YAML.parse(yield* fs.readFileString(file)),
    );
    expect(env.CLI).toBe("packages/meerkat/src/Bin.ts");
    expect(env.APP).toBe("packages/meerkat/build/Meerkat.app");
    expect(jobs.release.if).toContain("github.ref == 'refs/heads/main'");
    const { steps } = jobs.release;
    const plan = steps.findIndex(({ id }) => id === "plan");
    const build = steps.findIndex(({ run }) => run === 'bun run "$CLI" release');
    const uploads = steps.filter(({ run }) => run?.startsWith("gh release create") === true);
    expect(uploads).toHaveLength(1);
    const [upload] = uploads;
    expect(plan).toBeGreaterThanOrEqual(0);
    expect(build).toBeGreaterThan(plan);
    expect(steps.at(-1)).toBe(upload);
    expect(steps[build]?.if).toBe("steps.plan.outputs.publish == 'true'");
    expect(upload?.if).toBe(steps[build]?.if);
    expect(upload?.env?.["TAG"]).toBe(`\${{ steps.plan.outputs.tag }}`);
    expect(upload?.env?.["VERSION"]).toBe(`\${{ steps.plan.outputs.version }}`);
    const command = upload?.run?.replaceAll("$VERSION", appVersion);
    expect(command).toContain('gh release create "$TAG"');
    expect(command).toContain(`"packages/meerkat/${releaseArchive}"`);
    expect(command).toContain('"$APP/Contents/Resources/THIRD_PARTY_NOTICES"');
    expect(command).toContain('--target "$GITHUB_SHA"');
  }),
);
