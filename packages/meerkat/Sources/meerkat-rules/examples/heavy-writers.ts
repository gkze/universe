// Moves a process to the background band when it writes more than 50 MB/s
// for 30 seconds, and says so, with a button that moves it back.
// Background processes are throttled for CPU, disk and network; nothing is
// killed. It observes only your own processes, the only ones it may change.
import { Effect, Schema } from "effect";
import { Notify, ProcessPriority, rule } from "meerkat";

const UndoData = Schema.Struct({
  pid: Schema.Number,
  startedAt: Schema.Number,
});

export const throttle = rule({
  name: "throttle",
  on: "process.hot",
  params: { metric: "diskWriteMBps", above: 50, sustainSeconds: 30 },
  match: { phase: "started" },
  rate: { throttleSeconds: 60 },
  capabilities: { process: { observe: "own", priority: true }, notify: true },
  handle: (event) =>
    Effect.gen(function* () {
      const { pid, startedAt, name } = event.process;
      const priority = yield* ProcessPriority;
      const notify = yield* Notify;
      yield* priority.setPriority({ pid, startedAt }, "background");
      yield* notify.send({
        // One notification per process: throttling it again replaces it.
        id: `${pid}-${startedAt}`,
        title: `${name} moved to background`,
        body: `Wrote ${event.value.toFixed(0)} MB/s for ${event.aboveForSeconds.toFixed(0)} s.`,
        actions: [{ id: "undo", title: "Move back" }],
        data: { pid, startedAt },
      });
    }),
});

// The click on "Move back" arrives here: responses reach only rules in the
// file whose rule posted the notification.
export const undo = rule({
  name: "undo",
  on: "meerkat.notification",
  match: { rule: "throttle", action: "undo" },
  capabilities: { process: { priority: true } },
  handle: (event) =>
    Effect.gen(function* () {
      const decoded = yield* Schema.decodeUnknownEffect(UndoData)(event.data).pipe(Effect.option);
      if (decoded._tag === "None") return;
      const priority = yield* ProcessPriority;
      yield* priority.setPriority(decoded.value, "normal");
    }),
});
