/**
 * Time Isomer's native decision in a fresh Bun process. The parent owns
 * the disposable fixture and invokes a separate unmodified Cargo command.
 */
import * as Script from "effected/bun/runtime";
import { Clock, Config, Console, Effect, Schema } from "effect";
import { Command } from "effect/cli";
import { nativeStep } from "#IsomerNative";

const snapshot = Schema.Struct({
  root: Schema.String,
  src: Schema.String,
  environment: Schema.Struct({
    CARGO_TARGET_DIR: Schema.String,
    CARGO_BUILD_BUILD_DIR: Schema.String,
  }),
  previous: Schema.Struct({
    key: Schema.String,
    output: Schema.String,
    destination: Schema.String,
  }),
});
const main = Command.make("decision", {}, () =>
  Effect.gen(function* () {
    const sample = yield* Config.schema(Schema.fromJsonString(snapshot), "SAMPLE");
    const cpu = process.cpuUsage();
    const start = yield* Clock.currentTimeNanos;
    const decision = yield* nativeStep(sample, sample.previous);
    const durationNS = Number((yield* Clock.currentTimeNanos) - start);
    const usage = process.cpuUsage(cpu);
    yield* Console.log(
      JSON.stringify({ ...decision, durationNS, cpuUS: usage.user + usage.system }),
    );
  }),
);
Script.main(import.meta, main);
