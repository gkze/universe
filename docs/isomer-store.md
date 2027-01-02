# One owner per store root

**Production rule routing is active on `owner.blood` (`0.9.0-pre.10`);
post-cutover lifecycle hardening remains open.**
Milestone 1 recovery passed on `0.9.0-pre.10`: the 0.8.4 checkpoint
failure in the [checkpoint experiment](isomer.md#storage-and-worker-experiments)
is fixed by the pin, `TRUNCATING` is in the un-ignored `store_owner`
`BARRIERS` matrix, and `coordinator.blood`, `projection.blood`,
`artifact.blood`, and `work.blood` are unified on `owner.blood`
(`store/owner.db`, `OWNER_FORMAT = 1`) with startup reconciliation,
idempotent crash-claim recording, and `SIGKILL` lifecycle tests. Full
power-loss durability remains unqualified.

**Separate rollback risk.** A [partial restore](isomer.md#storage-and-worker-experiments)
made an acknowledged request disappear in four disposable copies. The
unmodified roots recovered it. All published file contents in the copies
matched an earlier valid state, including the format stamp. A checksum
stored and restored alongside those bytes cannot establish freshness.

**Offline recovery contract.** Preserve acknowledged commits across process
crashes on an unchanged root. Replacing files with an authentic earlier
snapshot can silently lose later history. Even then, require the same
answers as a fresh evaluation. Revalidate observations and the complete
object closure before reuse. Allow repeated computation. Never infer
permission to repeat a visible effect from a missing request or delivery.
Verify the destination against the intended result and current authority.
If the outcome remains ambiguous, return an indeterminate result.

Import a verified snapshot offline into a new generation. Invalidate old
tickets and require fresh authorization. An undeclared rollback can also
restore the generation and nonce. On restart, stored tickets and queued
rows alone cannot authorize publication. A retained client receipt can
expose missing history for that request. Universal detection needs a
separate durable witness outside the restore set and is out of scope.
Refuse detectable corruption or inconsistent histories before serving.
Qualify these rules on disposable stores before routing production traffic.

**Restart and delivery.** Follow the [ticket decision](decisions.md#rotate-pending-tickets-after-restoring-a-build-journal-2026-12-29).
The snapshot ID remains useful for inspection. A pending client reconnects,
recaptures its inputs and checks the returned ID before acting with a
fresh ticket. Never silently redirect cancellation to a changed snapshot.
Resume only inspects the receipt and compares the destination. A new
request naming the intended snapshot and destination must authorize
delivery, including after deletion. A fresh top-level build that explicitly
requests materialization qualifies. An existing conflicting tree must
remain untouched. The deployed journal retains its existing semantics.

**Decision for the next store revision.** Keep [Turso](https://github.com/tursodatabase/turso)
0.9.0-pre.10 open in one process per private root. The [pinned core](../Cargo.lock)
[rejects the multiprocess WAL option with MVCC](https://docs.rs/crate/turso_core/0.9.0-pre.10/source/database.rs#2294).
The [Unix backend](https://docs.rs/crate/turso_core/0.9.0-pre.10/source/io/unix.rs#67)
normally takes a nonblocking exclusive file lock on a writable open.
This advisory lock is process-scoped and can be disabled. Independent
writers could then lose commits because each maintains its own log offset.
Use `store/owner.db` in fresh roots (no `-v2` path suffix while
unreleased; 0.9.0-pre.10 writes LML3 v3 logs).
`isomer-turso` is one static library pinned to `turso_core` `0.9.0-pre.10`.
The legacy `turso_sdk_kit` KV adapter (`store.blood` / `isomer.db`) has
been retired; rule snapshots, shared evaluations, build delivery state,
`projection_cache`, `artifact_slot`, and `work_journal` all run through
the crash-qualified [MVCC bridge](../packages/isomer/src/mvcc.rs) in
[owner.blood](../packages/isomer/src/owner.blood).

**Ownership.** Extend the [Blood coordinator](../packages/isomer/src/coordinator.blood).
Reuse same-executable startup, the private root checks, lifetime lock,
stale socket checks, peer authentication and bounded frames and waits.
Move database open and close inside the lock lifetime.
The [bridge](../packages/isomer/src/mvcc.rs) refuses disabled core locking
and takes a nonblocking directory lock before header inspection. Every
connection retains it. This prevents another open in the same process
from silently releasing the core lock. The first client can already hold
`startup.lock` when the owner starts. Recognize the coordinator's validated
lock files during creation. A missing database alone cannot justify
initializing a root that contains staging files or existing state.

Create the schema and version stamp in a private staging directory. The
[pinned core](https://docs.rs/crate/turso_core/0.9.0-pre.10/source/vdbe/execute.rs#13797)
requires an exclusive transaction for schema changes. Use `BEGIN` only
for initialization before admitting clients. Close the database, sync
the directory, rename it into place and sync its parent. Preserve an
interrupted staging directory for inspection. Open only the published
directory on recovery and repeat the parent sync. Require an existing
database and logical log, MVCC mode and the expected format before
serving clients. A checkpoint can leave an empty log. Reject rollback
journals and multiprocess coordination files. Presence alone cannot
detect a restored log from a different generation.
Route reads, recovery and bindings
through the versioned socket. A losing starter connects as a client.
Bind each request ID to its payload digest and reject a different payload
on replay. Keep builds and file transfer outside transactions.

**Relations.** Require `NOT NULL` on every component of each unique key.
Reference rows committed earlier or written in the same transaction.

| Relation    | Key                          | Contents                                                                                   |
| ----------- | ---------------------------- | ------------------------------------------------------------------------------------------ |
| Job         | Snapshot ID                  | Revision and current attempt                                                               |
| Attempt     | Job, generation, number      | Unique ticket nonce, state and owner epoch                                                 |
| Request     | Request ID                   | Payload digest, job and durable outcome                                                    |
| Value       | Kind, canonical value digest | Verified object reference, length and file executable flag where applicable                |
| Evaluation  | Evaluation ID                | Node, attempt and value                                                                    |
| Read        | Evaluation, ordinal          | Question, authority, answer or child value                                                 |
| Head        | Node key                     | Revision and committed evaluation                                                          |
| Claim       | Canonical destination        | Revision and active attempt                                                                |
| Delivery    | Request, destination         | Value and verified receipt                                                                 |
| GcRoot      | root ID                      | Kind, target digest, updated time (active/rollback generations, lock scopes, offline pins) |
| GcLease     | lease ID                     | Holder PID, target digest, acquired time (in-flight staged work)                           |
| ArtifactRef | From digest, to digest, kind | Transitive closure edge (`TreeChild`, `PrefixRef` or `RuntimeDep`)                         |

**Execution lock and GC.** `execution.lock` is a per-root advisory file in
the private owner directory. A live `Sealed` attempt holds it shared for the
whole attempt so owner startup cannot sweep its live `sealed-*` workspace
and independent keys may execute concurrently via 64 striped `slot-XX.lock`
files. Owner startup takes `execution.lock` exclusively on a non-blocking
probe to remove abandoned `stage-*`, `sealed-*` and `.object-*` leftovers
and reaps stale `gc_lease` rows only when that exclusive acquisition
succeeds. All owner metadata mutations follow the strict lock order
`execution.lock` → `coordinator.lock`: `owner_acquire_lease` acquires
`execution.lock` (`SharedNonBlocking`), inserts the lease row under
`coordinator.lock` and returns a scoped `OwnerLease` handle released via
`owner_release_lease(root, move lease)` (succeeding when uncontended or
shared, and failing closed when held exclusively). `owner_gc_plan` acquires
`execution.lock` (`ExclusiveNonBlocking`, failing closed with
`Error.Unavailable` while executions or leases are active) and holds
`coordinator.lock` across its `BEGIN CONCURRENT` snapshot, disk-digest scan,
database queries and fail-closed manifest expansion. GC roots (`gc_root`),
leases (`gc_lease`), `Complete` slot/journal results and reference edges
(`artifact_ref`, with `TreeChild`, `PrefixRef` and `RuntimeDep` kinds) feed
`owner_gc_plan` reachability; the physical sweep plus eviction policy is
owned by [owner.blood](../packages/isomer/src/owner.blood) as recorded in
[decisions.md](decisions.md#close-isomer-m5m10-locally-inside-universe-with-a-mise-provisioning-seam-2026-12-31).

Keep [file identity](decisions.md#separate-artifact-identity-from-filesystem-projection-2026-12-29)
distinct from the blob it references. Two file values can differ only in
their executable flag and share one object. Bind delivery evidence to
the value and the requested projection.

Index unfinished attempts. Verify objects before publishing a value, trace
and head together. Reconcile delivery after commit. Import old roots offline
into a fresh root and preserve the original until explicit cutover.
The [bridge](../packages/isomer/src/mvcc.rs) binds two nonempty values per
write. It reads a single BLOB per key with either an exact length or an
explicit maximum. Additional bound fields and ordered trace reads remain
necessary for the full relations.

**Concurrency.** Each writer uses its own connection and `BEGIN CONCURRENT`.
Interleave database steps on one owner thread initially. Yield between
the snapshot read and the claim, and between staging and commit. Never
wait for a client, build or transfer while a transaction is open.
The [fixture](../packages/isomer/tests/store_owner.rs)
exercises overlapping transactions on one thread.
[Snapshot isolation](https://docs.rs/crate/turso_core/0.9.0-pre.10/source/mvcc/mod.rs)
allows write skew. Two writers could both see a free destination and claim
it in different jobs. Require both to write the same destination row. Make
claim, cancel, retry and publication update the same job revision and check
the live state, current attempt, nonce and fresh owner authority.
Protect cross-row constraints with a unique key or a shared
revision row per invariant. Check the write and the commit. A first insert
can succeed in both snapshots. The conflict can surface at commit.

The [pinned SDK](https://docs.rs/crate/turso_sdk_kit/0.9.0-pre.10/source/src/rsapi.rs)
erases the core's `WriteWriteConflict` into a generic error. Use the
core directly behind a generated binding for the new owner. Return the
typed cause and transaction state to Blood. An automatic
abort needs no second rollback. Roll back a still-active stale snapshot
before revalidation. A conflict can precede the other writer's rollback.
Recheck in a fresh transaction with a deadline and jitter. Report a held
claim only after observing it committed. For an ambiguous commit,
query the request record first. Compare the payload and outcome with any
retained receipt. Absence after recovery is inconclusive. Never retry a
generic error as a conflict.

**Acknowledgment.** Set and read back `synchronous=FULL` on every connection
and `fullfsync=ON` on Apple platforms. On Apple platforms, open-time recovery
also promotes `Fsync` to `FullFsync` through `FullFsyncIO`. The [commit path](https://docs.rs/crate/turso_core/0.9.0-pre.10/source/mvcc/database/mod.rs#3896)
syncs the logical log using the pager's sync type. Pay that cost before
acknowledging publication. Require durable, verified object bytes and a
committed value and trace. Delivery has its own receipt. Reconcile the
actual destination before accepting a competing claim after recovery.
A matching file alone cannot establish who delivered it. Process kills
leave the page cache intact. Power-loss durability remains unqualified.

**Checkpoints and crashes.** Keep automatic MVCC checkpoints disabled with
`PRAGMA mvcc_checkpoint_threshold = -1`. The owner is the sole checkpoint
trigger with an Isomer-owned `OWNER_CHECKPOINT_LIMIT = 4,120,000` bytes and
a latched `CheckpointGate` (`Open | Draining | Stopped`). Record log size,
oldest reader age, checkpoint stalls and restart latency. Bound transaction
lifetimes. Even short transactions can
[overlap continuously](isomer.md#storage-and-worker-experiments).
At the threshold stop admitting new transactions, drain readers and writers,
then checkpoint explicitly. Never infer completion from
`logical_log_offset == 0`. Require `PRAGMA wal_checkpoint(TRUNCATE)` to return
non-busy with equal, nonnegative frame counts, and verify that both `.db-log`
and `.db-wal` exist as single-link regular files (`nlink == 1`) with length 0.
Reserve space for outstanding commits. Before rollout, cap the logical log at
the threshold plus the maximum encoded bytes of all admitted transactions.
Bound both the number of writers and the encoded size per transaction,
including framing. Set a drain deadline and fail closed on expiry, latching
the gate until a fresh owner epoch. Qualify peak disk usage including the WAL
separately. Never truncate logs manually. Caller SQL rejects `PRAGMA`,
`ATTACH`, `DETACH` and `VACUUM` at parse time before `prepare()`. Any fatal
I/O error on checkpoint, commit, write, execute or read latches the database
handle poisoned, failing closed until close and reopen. Kill the owner before
commit, after commit before reply, during checkpoint and between publication
and delivery. Race two starters, two destination claims, cancellation against
completion, and restore against old tickets. Reopen, check invariants and
compare every acknowledged result with its verified trace and objects.

**Disposable qualification.** The [generated binding](../packages/isomer/src/mvcc.blood)
passed the [disposable database tests](isomer.md#storage-and-worker-experiments)
and [cancellation races](../packages/isomer/src/mvcc_job_tests.blood).
Creation barriers (`SeedPreCommit`, `SeedSynced`, `Published`, `RootSynced`),
future-format refusal, backup-restore rollback, and interrupted redelivery
barriers (`Invalidate`, `FileWritten`, `Staged`, `Rename`, `Complete`)
deliver real `SIGKILL` inside the
[production owner](../packages/isomer/src/owner.blood) and
[tree.blood](../packages/isomer/src/tree.blood) (`publish_tree`) via the
test-only [crash entry](../packages/isomer/tests/owner_crash_entry.blood)
in [store_owner.rs](../packages/isomer/tests/store_owner.rs), then recover
with the real production binary. Each owner
rejects a previous process's epoch, and a pinned reader exercises
[checkpoint contention and recovery](../packages/isomer/src/checkpoint.blood).

The [production owner](../packages/isomer/src/owner.blood) serializes
build requests under [coordinator.blood](../packages/isomer/src/coordinator.blood).
Only immutable queries may share replies. Each submission gets a separate
grant, even when another peer sends the same bytes. One grant per snapshot
remains live in memory. A fresh submission supersedes that
grant. Renewal checks the original ID and requires a surviving job.
Cancellation ends that job. Finish commits a manifest
and its snapshot reference without delivering. On a fresh ticket, a
repeated Finish confirms the same commit only after revalidating its
trace and complete object tree. It leaves delivery state untouched.
The [tree evaluator](../packages/isomer/src/tree.blood)
can derive the expected manifest without writing objects or running a worker.
Before reporting delivery, check the entire stored tree, the recorded
wrapper digest and the actual destination. A matching tree with a lost
receipt stays indeterminate even when a client reconnects.

Each snapshot fixes one private destination. Before staging, write the
ticket nonce and wrapper digest to its row and clear any old receipt in
the same transaction. Check admission again after that commit. Confirm
delivery only if the same claim remains after rename and verification.
A competing write can now lose before either file becomes visible. A
claim alone cannot prove who placed a matching tree. Leave it untouched
and report uncertainty. A missing tree needs a new explicit request.
This bounds the unresolved record to one per snapshot. A general owner
must also arbitrate paths shared by different snapshots.

The serial owner checks the request deadline before and after draining.
The second admission uses the same deadline. A busy or late drain closes
admission. A synchronous call can still overrun its deadline. The
[overlap measurements](isomer.md#storage-and-worker-experiments)
cover one schema, two writers and a fixed payload. The [bounded model](../packages/isomer/src/evaluation.qnt)
assumes an encoded size limit. It cannot verify the encoder or bound
the time spent inside the database.

The [controller](../packages/isomer/tests/store_owner.rs) starts the
production owner explicitly. The Rust unit suite and production owner
tests distinguish definite write conflicts, contention, storage failures,
refused requests and uncertain commits.
For integration, promote the tested transitions behind a versioned
protocol and repeat the crash cases through automatic startup. Exercise
concurrent jobs, general trace relations, retry after cancellation and
sustained checkpoint pressure together before rollout.

**Milestone 1 qualification.** On 0.9.0-pre.10, the owner recovered the
winning claim, value and ordered reads at all 8 crash points for both winners,
at 4 injected I/O errors for both winners and at 16 interrupted open-time
recovery points. All 4 saved 0.8.4 crash roots reopened through both
`mvcc::open` and `store_owner`. Bounded drain peaked at 4,169,720 bytes
against the 4,187,584-byte cap. The suite passed 58 Blood tests and 24 Quint
checks on both Argus and Rocinante under rustc 1.100.1. On 0.9.0-pre.10
`TRUNCATING` is in the un-ignored `store_owner` `BARRIERS` matrix.

**Milestone 2 qualification.** The production owner in
[owner.blood](../packages/isomer/src/owner.blood) uses `store/owner.db`
with a normalized BCNF schema (`OWNER_FORMAT = 1`),
starts automatically via `serve-idle`, and holds one persistent
`CheckpointGate`. Argus and Rocinante passed 69/69 native Blood tests, the
disposable owner probe, and the compiled-engine owner-status smoke check
(`checkpoint_limit: 4120000`, `gate_state: "open"`).
[Owner.integration.ts](../packages/isomer/src/Owner.integration.ts) passed on
Zeus and covers automatic startup, racing starters, destination
conflict/release, cancellation/completion fencing, replay/mismatch, and
idle SIGKILL restart with a stale ticket and `Resume`. Production-owner
crash injection, checkpoint pressure and I/O failure through `@owner`
frames remain open before cutover.

**Kill criterion.** Stop the rollout on any double owner, acknowledged
commit lost on an unchanged root, stale publication, write skew, unbounded
recovery or unbounded log growth under bounded readers.
Require recovery of the winning claim, value and ordered reads at every
tested crash point for both winner orders before resuming rollout.
Milestone 1 met this on 0.9.0-pre.10, and Milestone 2 covers the production
owner's `serve-idle`, persistent gate and integration paths, but
production-owner crash injection, checkpoint pressure and I/O failure
through `@owner` frames remain open before cutover.
Continuous overlap also remains disqualified until the owner enforces
and demonstrates the bounds above.
After rollback, stop on a wrong answer, stale authority, duplicate effect
or false confirmation of delivery. Also stop if the pinned interface cannot
demonstrate two independent overlapping writers with distinguishable
conflicts and a clean reopen. Preserve the previous root and report the
failed invariant before changing storage technology or guarantees.
