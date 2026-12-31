//! Exercise the pinned Turso core in one disposable owner process. Two local
//! clients drive overlapping publications before a hard kill and a fresh open.
//! The fixed interleaving belongs to this test, never to the production adapter.

#![cfg(unix)]

use std::{
    env, fs,
    io::{self, BufRead, BufReader, Read, Write},
    net::Shutdown,
    os::unix::{
        fs::{FileTypeExt, PermissionsExt},
        net::{UnixListener, UnixStream},
        process::ExitStatusExt,
    },
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{Arc, OnceLock, mpsc},
    thread,
    time::{Duration, Instant},
};
use turso_core::{
    Buffer, Completion, Connection, Database, File, IO, LimboError, OpenFlags, OpenOptions,
    PlatformIO, Value,
    io::FileSyncType,
    io::clock::{Clock, MonotonicInstant, WallClockInstant},
};
use turso_core::{ConnectOpts, SessionRole};
use turso_sqlite::SqliteDialect;

type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;
const WAIT: Duration = Duration::from_secs(15);
const ROLE: &str = "ISOMER_OWNER_TEST_ROLE";
const SOCKET: &str = "requests.sock";
const JOURNAL: &str = "journal.db";
const COORDINATOR_LOCK: &str = "coordinator.lock";
const COORDINATOR_SOCKET: &str = "coordinator.sock";
const RECOVERY_SOCKET: &str = "recovery.sock";
const PROBE_ROLE: &str = "ISOMER_OWNER_PROBE_ROLE";
const PROBE_TEST: &str = "blood_owner_probe_survives_owner_loss";
const FIXTURE_DIR: &str = "ISOMER_OWNER_FIXTURE_DIR";
const BEFORE_COMMIT: u8 = b'B';
const BEFORE_DELIVERY: u8 = b'E';
const BEFORE_REPLY: u8 = b'D';
const ACKNOWLEDGED: u8 = b'A';
const CHECKPOINTED: u8 = b'K';
const TRUNCATING: u8 = b'T';
const DATABASE_SYNC: u8 = b'I';
const WAL_TRUNCATE: u8 = b'W';
const WAL_SYNC: u8 = b'F';
const LOG_WRITE: u8 = b'L';
const CHECKPOINT_IO: [u8; 4] = [DATABASE_SYNC, TRUNCATING, WAL_TRUNCATE, WAL_SYNC];
const RECOVERY_IO: [u8; 4] = [DATABASE_SYNC, LOG_WRITE, WAL_TRUNCATE, WAL_SYNC];
const OWNER_CHECKPOINT_LIMIT: u64 = 4_120_000;
#[derive(Clone, Copy, Debug)]
enum Stop {
    Kill(u8),
    Restore,
    Exit,
}

const PROBE_BARRIERS: [u8; 4] = [BEFORE_COMMIT, BEFORE_DELIVERY, BEFORE_REPLY, ACKNOWLEDGED];
const BARRIERS: [u8; 8] = [
    BEFORE_COMMIT,
    BEFORE_REPLY,
    ACKNOWLEDGED,
    DATABASE_SYNC,
    TRUNCATING,
    WAL_TRUNCATE,
    WAL_SYNC,
    CHECKPOINTED,
];
// Independent SHA-256 vectors for the output, trace, and operation payloads.
const VALUE_1_DIGEST: &str = "EFF9EB68B7EAA494BC421F36109B0C996249389C6926DD47C8CCD5BFB9067C3E";
const PUBLISH_1: &str = "1/publish:snap:dist:value-1";
const CANCEL_1: &str = "1/cancel:snap:dist";
const PUBLISH_2: &str = "2/publish:snap:dist:value-2";
const PUBLISH_1_DIGEST: &str = "BA3CBC75E48ED16BF55FB4FAB25A1A9CE0568292E2A290BD96011285B785A0FC";
const CANCEL_1_DIGEST: &str = "67D2E238297DD8B7A5D44CF4B36A14A2CD53B0DB9BD54F9A14B4856D471E2F7E";
const PUBLISH_2_DIGEST: &str = "427879B1874E9050F7F381E1FFB77B450DDA1F070F657A30F147FD6DC94C0D95";
const VALUE_1_TRACE_DIGEST: &str =
    "086e0b6c406a8b4bd2456e98d799d1d678ee82c8a33a0af3c9da75992497fb97";

// A deliberately small relational fixture. Two candidates can publish
// disjoint rows, but both must write the same canonical destination.
// INT avoids the INTEGER PRIMARY KEY alias that generates a row ID for NULL.
const SCHEMA: &str = "
    CREATE TABLE claim(destination TEXT NOT NULL PRIMARY KEY, holder INTEGER);
    CREATE TABLE product(attempt INT NOT NULL PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE observation(attempt INTEGER NOT NULL, ordinal INTEGER NOT NULL, answer TEXT NOT NULL,
      PRIMARY KEY(attempt, ordinal));
    INSERT INTO claim VALUES('dist',NULL);";

fn rows(conn: &Arc<Connection>, query: &str) -> Result<Vec<Vec<Value>>> {
    Ok(conn.prepare(query)?.run_collect_rows()?)
}

fn connect(db: &Arc<Database>) -> Result<Arc<Connection>> {
    let conn = db.connect(ConnectOpts::new(SessionRole::Superuser))?;
    conn.execute("PRAGMA synchronous = FULL")?;
    assert_eq!(rows(&conn, "PRAGMA synchronous")?, [[Value::from_i64(2)]]);
    #[cfg(target_vendor = "apple")]
    {
        conn.execute("PRAGMA fullfsync = ON")?;
        assert_eq!(rows(&conn, "PRAGMA fullfsync")?, [[Value::from_i64(1)]]);
    }
    Ok(conn)
}

// Delay real file operations only in the explicitly interrupted owner.
// The default storage layer still chooses its own files and ordering.
struct CheckpointIO {
    platform: PlatformIO,
    barrier: Arc<OnceLock<UnixStream>>,
}

impl Clock for CheckpointIO {
    fn current_time_monotonic(&self) -> MonotonicInstant {
        self.platform.current_time_monotonic()
    }
    fn current_time_wall_clock(&self) -> WallClockInstant {
        self.platform.current_time_wall_clock()
    }
}

impl IO for CheckpointIO {
    fn open_file(
        &self,
        path: &str,
        flags: OpenFlags,
        direct: bool,
    ) -> turso_core::Result<Arc<dyn File>> {
        let file = self.platform.open_file(path, flags, direct)?;
        let point = match Path::new(path).file_name().and_then(|n| n.to_str()) {
            Some(JOURNAL) => DATABASE_SYNC,
            Some("journal.db-log") => TRUNCATING,
            Some("journal.db-wal") => WAL_TRUNCATE,
            _ => return Ok(file),
        };
        Ok(Arc::new(CheckpointFile {
            file,
            point,
            barrier: Arc::clone(&self.barrier),
        }))
    }
    fn remove_file(&self, path: &str) -> turso_core::Result<()> {
        self.platform.remove_file(path)
    }
}

struct CheckpointFile {
    file: Arc<dyn File>,
    point: u8,
    barrier: Arc<OnceLock<UnixStream>>,
}

impl CheckpointFile {
    fn before(&self, point: u8) -> turso_core::Result<()> {
        if let Some(mut peer) = self.barrier.get() {
            peer.write_all(&[point])
                .map_err(|e| turso_core::io_error(e, "controller"))?;
            match receive(&mut peer).map_err(|e| LimboError::InternalError(e.to_string()))? {
                b'>' => (),
                b'!' => {
                    return Err(turso_core::io_error(
                        io::ErrorKind::Other.into(),
                        "injected",
                    ));
                }
                _ => return Err(LimboError::InternalError("bad checkpoint command".into())),
            }
        }
        Ok(())
    }
}

impl File for CheckpointFile {
    fn lock_file(&self, exclusive: bool) -> turso_core::Result<()> {
        self.file.lock_file(exclusive)
    }
    fn unlock_file(&self) -> turso_core::Result<()> {
        self.file.unlock_file()
    }
    fn pread(&self, pos: u64, c: Completion) -> turso_core::Result<Completion> {
        self.file.pread(pos, c)
    }
    fn pwrite(&self, pos: u64, data: Arc<Buffer>, c: Completion) -> turso_core::Result<Completion> {
        if self.point == TRUNCATING && self.barrier.get().is_some() {
            self.before(LOG_WRITE)?;
        }
        self.file.pwrite(pos, data, c)
    }
    fn pwritev(
        &self,
        pos: u64,
        data: Vec<Arc<Buffer>>,
        c: Completion,
    ) -> turso_core::Result<Completion> {
        if self.point == TRUNCATING && self.barrier.get().is_some() {
            self.before(LOG_WRITE)?;
        }
        self.file.pwritev(pos, data, c)
    }
    fn size(&self) -> turso_core::Result<u64> {
        self.file.size()
    }
    fn sync(&self, c: Completion, kind: FileSyncType) -> turso_core::Result<Completion> {
        if self.point == DATABASE_SYNC {
            self.before(DATABASE_SYNC)?;
        } else if self.point == WAL_TRUNCATE && self.file.size()? == 0 {
            self.before(WAL_SYNC)?;
        }
        self.file.sync(c, kind)
    }
    fn truncate(&self, len: u64, c: Completion) -> turso_core::Result<Completion> {
        if self.barrier.get().is_some() && self.point != DATABASE_SYNC {
            assert_eq!(len, 0);
            assert!(self.file.size()? > 0);
            self.before(self.point)?;
        }
        self.file.truncate(len, c)
    }
}

fn checkpoint_database() -> Result<(Arc<Database>, Arc<CheckpointIO>)> {
    let io = Arc::new(CheckpointIO {
        platform: PlatformIO::new()?,
        barrier: Arc::default(),
    });
    let db = Database::open(
        io.clone(),
        JOURNAL,
        OpenOptions::new(Arc::new(SqliteDialect)),
    )?;
    Ok((initialize(db, true)?, io))
}

// Open an existing store with the barrier already armed, so recovery I/O
// during Database::open stops for the controller.
fn recovering_database() -> Result<Arc<Database>> {
    let stream = UnixStream::connect(RECOVERY_SOCKET)?;
    stream.set_read_timeout(Some(WAIT))?;
    stream.set_write_timeout(Some(WAIT))?;
    let io = Arc::new(CheckpointIO {
        platform: PlatformIO::new()?,
        barrier: Arc::new(OnceLock::from(stream)),
    });
    let db = Database::open(io, JOURNAL, OpenOptions::new(Arc::new(SqliteDialect)))?;
    initialize(db, false)
}

fn database(path: &Path) -> Result<Arc<Database>> {
    Ok(Database::open(
        Arc::new(PlatformIO::new()?),
        path.to_str().ok_or("non-UTF-8 test root")?,
        OpenOptions::new(Arc::new(SqliteDialect)),
    )?)
}

fn open(path: &Path, create: bool) -> Result<Arc<Database>> {
    assert_eq!(path.try_exists()?, !create);
    initialize(database(path)?, create)
}

fn initialize(db: Arc<Database>, create: bool) -> Result<Arc<Database>> {
    let conn = connect(&db)?;
    if create {
        conn.execute("PRAGMA journal_mode = mvcc")?;
        conn.execute(SCHEMA)?;
    }
    conn.disable_mvcc_auto_checkpoint()?;
    assert_eq!(
        rows(&conn, "PRAGMA journal_mode")?,
        [[Value::from_text("mvcc")]]
    );
    assert_eq!(
        rows(&conn, "PRAGMA mvcc_checkpoint_threshold")?,
        [[Value::from_i64(-1)]]
    );
    Ok(db)
}

fn log_offset(db: &Database) -> Result<u64> {
    Ok(db
        .get_mv_store()
        .as_ref()
        .ok_or("missing MVCC store")?
        .logical_log_offset())
}

// Keep another writer active at each commit, even though no transaction
// lives longer than two inserts. At the threshold stop admitting new work
// and let the last writer finish. Automatic checkpoints are disabled, so
// the explicit TRUNCATE checkpoint at each drain is the only reset.
// Reopen admission only after truncation leaves both files empty and accounts for all WAL frames.
#[test]
fn checkpoint_after_draining_overlapping_writers() -> Result {
    const PAYLOAD: u64 = 32 * 1024;
    // One insert commits a table row plus its primary-key index entry in one TX
    // frame. Include the log header, TX framing, op headers/varints, and key record;
    // 1024 bytes is a conservative encoded allowance above the payload.
    const ENCODED_ALLOWANCE: u64 = 1024;
    let limit = OWNER_CHECKPOINT_LIMIT;
    assert!((PAYLOAD..=16 * 1024 * 1024).contains(&limit));
    let hard_cap = limit + 2 * (PAYLOAD + ENCODED_ALLOWANCE);
    let mut peak = 0;
    let root = tempfile::tempdir()?;
    let path = root.path().join(JOURNAL);
    let db = open(&path, true)?;
    let writers = [connect(&db)?, connect(&db)?];
    assert_eq!(
        rows(&writers[0], "PRAGMA mvcc_checkpoint_threshold")?,
        [[Value::from_i64(-1)]]
    );
    let count = 3 * limit.div_ceil(PAYLOAD);
    let mut commit = |db: &Database, conn: &Arc<Connection>| -> Result<u64> {
        let before = log_offset(db)?;
        conn.execute("COMMIT")?;
        let after = log_offset(db)?;
        assert!(after >= before, "log offset {before} became {after}");
        let growth = after - before;
        assert!(
            (PAYLOAD..=PAYLOAD + ENCODED_ALLOWANCE).contains(&growth),
            "growth {growth}"
        );
        assert!(after <= hard_cap, "log offset {after} above {hard_cap}");
        peak = peak.max(after);
        assert!(peak <= hard_cap);
        Ok(after)
    };
    let mut pending: Option<&Arc<Connection>> = None;
    let mut drains = 0;
    let mut aborted = None;
    let mut drain_duration = Duration::ZERO;
    for id in 1..=count {
        let next = &writers[usize::from(id % 2 == 0)];
        let admitted = log_offset(&db)?;
        assert!(
            admitted <= hard_cap,
            "log offset {admitted} above {hard_cap}"
        );
        assert!(admitted < limit, "admission after threshold");
        next.execute("BEGIN CONCURRENT")?;
        next.execute(format!(
            "INSERT INTO product VALUES ({id},zeroblob({PAYLOAD}))"
        ))?;
        if let Some(previous) = pending.take() {
            let offset = commit(&db, previous)?;
            assert!(!next.get_auto_commit());
            if offset >= limit {
                let drain_started = Instant::now();
                if aborted.is_none() {
                    next.execute("ROLLBACK")?;
                    aborted = Some(id);
                    assert!(log_offset(&db)? >= limit);
                } else {
                    let drain_offset = commit(&db, next)?;
                    assert!(drain_offset >= limit, "{drain_offset}");
                }
                assert!(
                    log_offset(&db)? <= hard_cap,
                    "drain offset above {hard_cap}"
                );
                finish_checkpoint(next, &db, &path)?;
                drain_duration += drain_started.elapsed();
                drains += 1;
                continue;
            }
        }
        pending = Some(next);
    }
    if let Some(last) = pending {
        let _ = commit(&db, last)?;
    }
    assert!(drains >= 2);
    let omitted = i64::try_from(aborted.ok_or("no aborted drain")?)?;
    for writer in writers {
        writer.close()?;
    }
    drop(db);
    let reopen_started = Instant::now();
    let reopened = open(&path, false)?;
    let reader = connect(&reopened)?;
    let expected = (1..=i64::try_from(count)?)
        .filter(|&id| id != omitted)
        .map(|id| vec![Value::from_i64(id)])
        .collect::<Vec<_>>();
    let query =
        format!("SELECT attempt FROM product WHERE value=zeroblob({PAYLOAD}) ORDER BY attempt");
    assert_eq!(rows(&reader, &query)?, expected);
    let reopen_duration = reopen_started.elapsed();
    writeln!(
        io::stdout().lock(),
        "threshold={limit} peak_sample={peak} drains={drains} drain_time={drain_duration:?} reopen_verify={reopen_duration:?}"
    )?;
    assert!(drain_duration < WAIT && reopen_duration < WAIT);
    Ok(())
}

// Exercise the first insert as well as updates to a pre-existing guard.
// Both writers observe absence. An unrelated destination must stay writable.
#[test]
fn first_claim_and_independent_destinations() -> Result {
    for independent in [true, false] {
        let root = tempfile::tempdir()?;
        let db = open(&root.path().join(JOURNAL), true)?;
        let a = connect(&db)?;
        let b = connect(&db)?;
        for conn in [&a, &b] {
            conn.execute("BEGIN CONCURRENT")?;
            assert_eq!(
                rows(
                    conn,
                    "SELECT destination FROM claim WHERE holder IS NOT NULL"
                )?,
                Vec::<Vec<Value>>::new()
            );
        }
        b.execute("INSERT INTO claim VALUES ('new',2)")?;
        if independent {
            a.execute("INSERT INTO claim VALUES ('other',1)")?;
            a.execute("COMMIT")?;
            b.execute("COMMIT")?;
        } else {
            // An absent row has no existing guard to lock. Validation may
            // reject this insert immediately or wait until COMMIT.
            let inserted = a.execute("INSERT INTO claim VALUES ('new',1)");
            b.execute("COMMIT")?;
            let result = inserted.and_then(|()| a.execute("COMMIT"));
            assert!(
                matches!(result, Err(LimboError::WriteWriteConflict)),
                "{result:?}"
            );
            assert!(a.get_auto_commit());
        }
        let mut expected = vec![vec![Value::from_text("new"), Value::from_i64(2)]];
        if independent {
            expected.push(vec![Value::from_text("other"), Value::from_i64(1)]);
        }
        assert_eq!(
            rows(
                &a,
                "SELECT destination,holder FROM claim WHERE holder IS NOT NULL ORDER BY destination"
            )?,
            expected
        );
    }
    Ok(())
}

#[test]
fn reject_null_guards_and_discard_failed_transactions() -> Result {
    let root = tempfile::tempdir()?;
    let db = open(&root.path().join(JOURNAL), true)?;
    let conn = connect(&db)?;
    for statement in [
        "INSERT INTO claim VALUES(NULL,1)",
        "INSERT INTO product VALUES(NULL,'bad')",
        "INSERT INTO observation VALUES(NULL,0,'bad')",
        "INSERT INTO observation VALUES(1,NULL,'bad')",
    ] {
        conn.execute("BEGIN CONCURRENT")?;
        assert!(matches!(
            conn.execute(statement),
            Err(LimboError::Constraint(_))
        ));
        if !conn.get_auto_commit() {
            conn.execute("ROLLBACK")?;
        }
    }
    // A preparation error leaves the candidate live. Preserve the cause
    // and explicitly roll back before giving this connection to a new writer.
    stage(&conn, 1)?;
    let invalid = conn.execute("SELECT FROM");
    assert!(
        matches!(invalid, Err(LimboError::LexerError(_))),
        "{invalid:?}"
    );
    assert!(!conn.get_auto_commit());
    conn.execute("ROLLBACK")?;
    stage(&conn, 1)?;
    conn.execute("ROLLBACK")?;
    Ok(())
}

#[test]
fn retry_after_provisional_claim_is_withdrawn() -> Result {
    let root = tempfile::tempdir()?;
    let db = open(&root.path().join(JOURNAL), true)?;
    let a = connect(&db)?;
    let b = connect(&db)?;
    stage(&a, 1)?;
    claim(&a, 1)?;
    // Retry once while the first claimant is still open. A conflict
    // establishes neither a committed claim nor a durable outcome.
    for _ in 0..2 {
        stage(&b, 2)?;
        assert!(matches!(claim(&b, 2), Err(LimboError::WriteWriteConflict)));
        assert!(b.get_auto_commit());
    }
    a.execute("ROLLBACK")?;
    stage(&b, 2)?;
    claim(&b, 2)?;
    assert_eq!(b.changes(), 1);
    b.execute("COMMIT")?;
    verify(&a, 2)
}

fn stage(conn: &Arc<Connection>, attempt: u8) -> Result {
    conn.execute("BEGIN CONCURRENT")?;
    assert_eq!(
        rows(conn, "SELECT holder FROM claim WHERE destination='dist'")?,
        [[Value::Null]]
    );
    // Insert out of order. Recovery must follow trace ordinals, not scan order.
    conn.execute(format!("INSERT INTO product VALUES({attempt},'value-{attempt}');
        INSERT INTO observation VALUES({attempt},1,'child-{attempt}'),({attempt},0,'input-{attempt}');"))?;
    assert!(!conn.get_auto_commit());
    Ok(())
}

fn claim(conn: &Arc<Connection>, attempt: u8) -> turso_core::Result<()> {
    conn.execute(format!(
        "UPDATE claim SET holder={attempt} WHERE destination='dist' AND holder IS NULL"
    ))
}

fn verify(conn: &Arc<Connection>, winner: u8) -> Result {
    verify_history(conn, Some((winner, winner)), false)
}

// Compare the complete relations, including absence of every losing write,
// before and after a second recovery. Check ordinal order independently.
fn verify_history(conn: &Arc<Connection>, winner: Option<(u8, u8)>, post: bool) -> Result {
    let mut claims = vec![[
        Value::from_text("dist"),
        winner.map_or(Value::Null, |(attempt, _)| Value::from_i64(attempt.into())),
    ]];
    let mut products = Vec::new();
    let mut observations = Vec::new();
    if let Some((attempt, n)) = winner {
        let id = Value::from_i64(attempt.into());
        products.push([id.clone(), Value::from_text(format!("value-{n}"))]);
        for (ordinal, name) in [(0, "input"), (1, "child")] {
            observations.push([
                id.clone(),
                Value::from_i64(ordinal),
                Value::from_text(format!("{name}-{n}")),
            ]);
        }
    }
    if post {
        let id = Value::from_i64(3);
        claims.push([Value::from_text("post"), id.clone()]);
        products.push([id.clone(), Value::from_text("value-post")]);
        observations.push([id, Value::from_i64(0), Value::from_text("input-post")]);
    }
    conn.execute("BEGIN")?;
    assert_eq!(
        rows(
            conn,
            "SELECT destination,holder FROM claim ORDER BY destination"
        )?,
        claims
    );
    assert_eq!(
        rows(conn, "SELECT attempt,value FROM product ORDER BY attempt")?,
        products
    );
    assert_eq!(
        rows(
            conn,
            "SELECT attempt,ordinal,answer FROM observation ORDER BY attempt,ordinal"
        )?,
        observations
    );
    conn.execute("COMMIT")?;
    Ok(())
}

fn receive(stream: &mut impl Read) -> Result<u8> {
    let mut frame = [0];
    stream.read_exact(&mut frame)?;
    Ok(frame[0])
}

fn expect(stream: &mut impl Read, byte: u8) -> Result {
    assert_eq!(receive(stream)?, byte);
    Ok(())
}

fn accept(listener: &UnixListener) -> Result<UnixStream> {
    listener.set_nonblocking(true)?;
    let start = Instant::now();
    let peer = loop {
        match listener.accept() {
            Ok((stream, _)) => break stream,
            Err(e) if e.kind() == io::ErrorKind::WouldBlock && start.elapsed() < WAIT => {
                thread::sleep(Duration::from_millis(5));
            }
            Err(e) => return Err(e.into()),
        }
    };
    peer.set_nonblocking(false)?;
    peer.set_read_timeout(Some(WAIT))?;
    peer.set_write_timeout(Some(WAIT))?;
    Ok(peer)
}

// Every marker blocks until the controller permits the next step or kills
// this process. In particular, neither writer drops before the crash.
fn pause(first: &mut (impl Read + Write), marker: u8) -> Result {
    first.write_all(&[marker])?;
    expect(first, b'>')
}

// Called only by the lock holder. A crash may leave either a stale socket
// or no directory entry. Never follow a link or remove an unrelated file.
fn bind(path: &Path) -> io::Result<UnixListener> {
    match fs::symlink_metadata(path) {
        Ok(entry) if entry.file_type().is_socket() => fs::remove_file(path)?,
        Ok(_) => return Err(io::ErrorKind::AlreadyExists.into()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => return Err(e),
    }
    UnixListener::bind(path)
}

#[test]
fn socket_recovery_preserves_unrelated_entries() -> Result {
    let root = tempfile::tempdir_in("/tmp")?;
    let path = root.path().join(SOCKET);
    drop(bind(&path)?);
    drop(bind(&path)?);
    fs::remove_file(&path)?;
    fs::write(&path, b"keep")?;
    let target = root.path().join("target");
    drop(bind(&target)?);
    let link = root.path().join("link");
    std::os::unix::fs::symlink(&target, &link)?;
    for entry in [&path, &link] {
        assert!(matches!(bind(entry), Err(e) if e.kind() == io::ErrorKind::AlreadyExists));
    }
    assert_eq!(fs::read(&path)?, b"keep");
    assert_eq!(fs::read_link(link)?, target);
    Ok(())
}

fn serve(role: &str) -> Result {
    let create = !matches!(role, "recover" | "recover-post" | "recover-crash");
    let lock = fs::File::options()
        .create(true)
        .truncate(false)
        .write(true)
        .open("owner.lock")?;
    match lock.try_lock() {
        Ok(()) => {}
        // Only an initial candidate may concede. Recovery must acquire the lock.
        Err(fs::TryLockError::WouldBlock) if create => return Ok(()),
        Err(e) => return Err(e.into()),
    }
    // The controller kills this process while open waits at a recovery
    // barrier, so reaching the next line means recovery passed every point.
    if role == "recover-crash" {
        let _db = recovering_database()?;
        return Err("recovery passed the controller's barrier".into());
    }
    let (db, log) = if role == "checkpoint" {
        let (db, log) = checkpoint_database()?;
        (db, Some(log))
    } else {
        (open(Path::new(JOURNAL), create)?, None)
    };
    let listener = bind(Path::new(SOCKET))?;
    let mut first = accept(&listener)?;
    if !create {
        let conn = connect(&db)?;
        let winner = match receive(&mut first)? {
            winner @ (1 | 2) => Some(winner),
            b'E' => None,
            _ => return Err("unknown recovery check".into()),
        };
        let post = role == "recover-post";
        verify_history(&conn, winner.map(|winner| (winner, winner)), post)?;
        pause(&mut first, b'V')?;
        if post {
            return Ok(());
        }
        // Commit an independent write and checkpoint before the controller
        // kills this process, then a later open verifies both histories.
        let writer = connect(&db)?;
        let before = log_offset(&db)?;
        writer.execute("BEGIN CONCURRENT")?;
        writer.execute(
            "INSERT INTO claim VALUES('post',3);
            INSERT INTO product VALUES(3,'value-post');
            INSERT INTO observation VALUES(3,0,'input-post')",
        )?;
        writer.execute("COMMIT")?;
        let committed = log_offset(&db)?;
        assert!(committed > before, "post commit must enter the log");
        finish_checkpoint(&writer, &db, Path::new(JOURNAL))?;
        return pause(&mut first, CHECKPOINTED);
    }

    let winner = receive(&mut first)?;
    let first_writer = connect(&db)?;
    stage(&first_writer, 1)?;
    first.write_all(b"S")?;
    let mut second = accept(&listener)?;
    expect(&mut second, 2)?;
    let second_writer = connect(&db)?;
    stage(&second_writer, 2)?;
    let (left, right, loser) = match winner {
        1 => (first_writer, second_writer, 2),
        2 => (second_writer, first_writer, 1),
        _ => return Err("unexpected winner".into()),
    };
    assert!(!Arc::ptr_eq(&left, &right));
    assert!(!left.get_auto_commit() && !right.get_auto_commit());
    claim(&left, winner)?;
    assert_eq!(left.changes(), 1);
    // The SDK flattens this variant into a generic error. Never treat a
    // constraint, busy timeout or I/O failure as evidence of a conflict.
    let conflict = claim(&right, loser);
    assert!(
        matches!(conflict, Err(LimboError::WriteWriteConflict)),
        "{conflict:?}"
    );
    assert!(right.get_auto_commit());
    pause(&mut first, BEFORE_COMMIT)?;
    let before = log_offset(&db)?;
    left.execute("COMMIT")?;
    assert!(
        log_offset(&db)? > before,
        "committed trace must still be in the log"
    );
    pause(&mut first, BEFORE_REPLY)?;
    verify(&right, winner)?;
    second.write_all(&[winner])?;
    // Confirm delivery before advertising the kill point to the controller.
    expect(&mut second, b'>')?;
    pause(&mut first, ACKNOWLEDGED)?;
    if let Some(log) = log {
        assert!(log.barrier.set(first.try_clone()?).is_ok());
    }
    if let Err(error) = finish_checkpoint(&left, &db, Path::new(JOURNAL)) {
        if matches!(
            error.downcast_ref::<LimboError>(),
            Some(LimboError::CompletionError(
                turso_core::CompletionError::IOError(_, "injected")
            ))
        ) {
            return pause(&mut first, b'!');
        }
        return Err(error);
    }
    pause(&mut first, CHECKPOINTED)
}

fn finish_checkpoint(writer: &Arc<Connection>, db: &Database, path: &Path) -> Result {
    let outcome = rows(writer, "PRAGMA wal_checkpoint(TRUNCATE)")?;
    assert_eq!(
        outcome,
        [[Value::from_i64(0), Value::from_i64(0), Value::from_i64(0)]]
    );
    assert_eq!(log_offset(db)?, 0);
    for suffix in ["db-log", "db-wal"] {
        let file = path.with_extension(suffix);
        assert!(file.is_file(), "missing {}", file.display());
        assert_eq!(
            fs::metadata(&file)?.len(),
            0,
            "{} not empty",
            file.display()
        );
    }
    Ok(())
}

struct Peer(Child);

impl Peer {
    fn spawn(root: &Path, role: &str) -> Result<Self> {
        Ok(Self(
            Command::new(env::current_exe()?)
                .current_dir(root)
                .args([
                    "--exact",
                    "concurrent_publication_survives_owner_loss",
                    "--nocapture",
                ])
                .env(ROLE, role)
                .spawn()?,
        ))
    }

    fn spawn_probe_client(root: &Path, role: &str) -> Result<Self> {
        Ok(Self(
            Command::new(env::current_exe()?)
                .current_dir(root)
                .args(["--ignored", "--exact", PROBE_TEST, "--nocapture"])
                .env(PROBE_ROLE, role)
                .spawn()?,
        ))
    }

    // One candidate must concede before the other serves any requests. If
    // both exit, connect() will detect the missing owner. Two listeners
    // would instead fail the bounded wait or the bind.
    fn elect(root: &Path, point: u8) -> Result<Self> {
        let role = if CHECKPOINT_IO.contains(&point) {
            "checkpoint"
        } else {
            "start"
        };
        let mut a = Self::spawn(root, role)?;
        let mut b = Self::spawn(root, role)?;
        let start = Instant::now();
        while start.elapsed() < WAIT {
            if let Some(status) = a.0.try_wait()? {
                assert!(status.success(), "first candidate: {status}");
                return Ok(b);
            }
            if let Some(status) = b.0.try_wait()? {
                assert!(status.success(), "second candidate: {status}");
                return Ok(a);
            }
            thread::sleep(Duration::from_millis(5));
        }
        Err("neither owner candidate conceded".into())
    }

    fn connect(&mut self, root: &Path, request: u8) -> Result<UnixStream> {
        let start = Instant::now();
        loop {
            if let Some(status) = self.0.try_wait()? {
                return Err(format!("owner exited before accepting requests: {status}").into());
            }
            match UnixStream::connect(root.join(SOCKET)) {
                Ok(mut peer) => {
                    peer.set_read_timeout(Some(WAIT))?;
                    peer.set_write_timeout(Some(WAIT))?;
                    peer.write_all(&[request])?;
                    return Ok(peer);
                }
                Err(e)
                    if matches!(
                        e.kind(),
                        io::ErrorKind::NotFound | io::ErrorKind::ConnectionRefused
                    ) && start.elapsed() < WAIT =>
                {
                    thread::sleep(Duration::from_millis(10));
                }
                Err(e) => return Err(e.into()),
            }
        }
    }

    fn crash(&mut self) -> Result {
        self.0.kill()?;
        assert_eq!(self.0.wait()?.signal(), Some(9));
        Ok(())
    }
}

impl Drop for Peer {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

#[test]
fn concurrent_publication_survives_owner_loss() -> Result {
    match env::var(ROLE).as_deref() {
        Ok(role @ ("start" | "recover" | "recover-post" | "recover-crash" | "checkpoint")) => {
            return serve(role);
        }
        Ok(role @ ("win" | "lose")) => {
            let mut stream = UnixStream::connect(SOCKET)?;
            stream.set_read_timeout(Some(WAIT))?;
            stream.set_write_timeout(Some(WAIT))?;
            stream.write_all(&[2])?;
            expect(&mut stream, if role == "win" { 2 } else { 1 })?;
            stream.write_all(b">")?;
            return Ok(());
        }
        Err(env::VarError::NotPresent) => {}
        _ => return Err("unexpected test role".into()),
    }
    for winner in [1, 2] {
        for point in BARRIERS {
            crash_at(point, winner, false).map_err(|e| {
                format!("owner loss at {}, winner {winner}: {e}", char::from(point))
            })?;
        }
    }
    Ok(())
}

// A different process must fail on the core lock itself, independently
// of the explicit lock used for election.
fn check_core_lock(root: &Path) {
    assert!(matches!(
        database(&root.join(JOURNAL)),
        Err(e) if matches!(e.downcast_ref::<LimboError>(), Some(LimboError::LockingError(_)))
    ));
}

#[test]
fn checkpoint_reports_io_failure_before_recovery() -> Result {
    for winner in [1, 2] {
        for point in CHECKPOINT_IO {
            crash_at(point, winner, true).map_err(|e| {
                format!(
                    "checkpoint error at {}, winner {winner}: {e}",
                    char::from(point)
                )
            })?;
        }
    }
    Ok(())
}

fn crash_owner(point: u8, winner: u8, fail_io: bool) -> Result<tempfile::TempDir> {
    // Short socket paths also work under macOS's small sockaddr_un limit.
    let root = private_root()?;
    let mut owner = Peer::elect(root.path(), point)?;
    let mut client = owner.connect(root.path(), winner)?;
    expect(&mut client, b'S')?;
    check_core_lock(root.path());
    let competing = fs::File::options()
        .write(true)
        .open(root.path().join("owner.lock"))?;
    assert!(matches!(
        competing.try_lock(),
        Err(fs::TryLockError::WouldBlock)
    ));
    let mut contender = Peer::spawn(root.path(), if winner == 2 { "win" } else { "lose" })?;
    for barrier in BARRIERS {
        if CHECKPOINT_IO.contains(&barrier) && !CHECKPOINT_IO.contains(&point) {
            continue;
        }
        expect(&mut client, barrier)?;
        if barrier == CHECKPOINTED {
            check_core_lock(root.path());
        }
        if point == barrier {
            if fail_io {
                client.write_all(b"!")?;
                expect(&mut client, b'!')?;
            }
            break;
        }
        client.write_all(b">")?;
    }
    let replied = !matches!(point, BEFORE_COMMIT | BEFORE_REPLY);
    if !replied {
        // The loser is still waiting for its answer at both earlier barriers.
        contender.crash()?;
    }
    owner.crash()?;
    if CHECKPOINT_IO.contains(&point) {
        let log = fs::metadata(root.path().join("journal.db-log"))?.len();
        let wal = fs::metadata(root.path().join("journal.db-wal"))?.len();
        assert_eq!(log == 0, matches!(point, WAL_TRUNCATE | WAL_SYNC));
        assert_eq!(wal == 0, point == WAL_SYNC);
        writeln!(
            io::stdout().lock(),
            "winner={winner} before={} fail_io={fail_io} log={log} wal={wal}",
            char::from(point)
        )?;
    }
    if replied {
        assert!(contender.0.wait()?.success());
    }
    Ok(root)
}

fn crash_at(point: u8, winner: u8, fail_io: bool) -> Result {
    let root = crash_owner(point, winner, fail_io)?;
    recover_continuation(root.path(), (point != BEFORE_COMMIT).then_some(winner))
}

// Recover a dead owner's root through default reopen, an independent
// committed write, a checkpoint, a second process loss, and a verification reopen.
fn recover_continuation(root: &Path, original: Option<u8>) -> Result {
    let check = original.unwrap_or(b'E');
    let mut replacement = Peer::spawn(root, "recover")?;
    let mut reader = replacement.connect(root, check)?;
    expect(&mut reader, b'V')?;
    reader.write_all(b">")?;
    expect(&mut reader, CHECKPOINTED)?;
    replacement.crash()?;
    let mut reopened = Peer::spawn(root, "recover-post")?;
    let mut verified = reopened.connect(root, check)?;
    expect(&mut verified, b'V')?;
    reopened.crash()?;
    Ok(())
}

// Copy the regular files of a stopped owner's root. Sockets and other
// transient entries stay behind, so each recovery interruption starts from
// the exact on-disk state the crashed owner left.
fn copy_files(source: &Path, destination: &Path) -> Result {
    for entry in fs::read_dir(source)? {
        let entry = entry?;
        if entry.file_type()?.is_file() {
            let _ = fs::copy(entry.path(), destination.join(entry.file_name()))?;
        }
    }
    Ok(())
}

// Interrupt a reopening owner at every recovery I/O point on a root left by
// an interrupted checkpoint. A third fresh owner must still recover the
// winning history, commit, checkpoint and reopen cleanly.
#[test]
fn recovery_survives_interrupted_reopen() -> Result {
    for winner in [1u8, 2] {
        for initial in [TRUNCATING, WAL_TRUNCATE] {
            let crashed = crash_owner(initial, winner, false).map_err(|error| {
                format!(
                    "owner loss at {}, winner {winner}: {error}",
                    char::from(initial)
                )
            })?;
            for point in RECOVERY_IO {
                let root = private_root()?;
                copy_files(crashed.path(), root.path())?;
                let listener = bind(&root.path().join(RECOVERY_SOCKET))?;
                let mut recovering = Peer::spawn(root.path(), "recover-crash")?;
                let mut peer = accept(&listener)?;
                for expected in RECOVERY_IO {
                    let received = receive(&mut peer).map_err(|error| {
                        format!(
                            "winner={winner} initial={} recovery={}: {error}",
                            char::from(initial),
                            char::from(point)
                        )
                    })?;
                    assert_eq!(
                        received,
                        expected,
                        "winner={winner} initial={} recovery={}: barrier {} != {}",
                        char::from(initial),
                        char::from(point),
                        char::from(received),
                        char::from(expected)
                    );
                    if expected == point {
                        recovering.crash()?;
                        break;
                    }
                    peer.write_all(b">")?;
                }
                recover_continuation(root.path(), Some(winner)).map_err(|error| {
                    format!(
                        "winner={winner} initial={} recovery={}: {error}",
                        char::from(initial),
                        char::from(point)
                    )
                })?;
                writeln!(
                    io::stdout().lock(),
                    "winner={winner} initial={} recovery={} verified",
                    char::from(initial),
                    char::from(point)
                )?;
            }
        }
    }
    Ok(())
}

// Load the prior checkpoint-loss triplets from an explicit fixture directory
// after copying them into private roots. Never open the original evidence.
#[test]
#[ignore = "requires ISOMER_OWNER_FIXTURE_DIR containing sync-winner-1 and sync-winner-2"]
fn prior_sync_fixtures_survive_continuation() -> Result {
    let directory = PathBuf::from(env::var(FIXTURE_DIR)?);
    for winner in [1u8, 2] {
        let source = directory.join(format!("sync-winner-{winner}"));
        let original = directory_bytes(&source)?;
        let root = private_root()?;
        for (name, bytes) in &original {
            fs::write(root.path().join(name), bytes)?;
        }
        let result = recover_continuation(root.path(), Some(winner));
        assert_eq!(
            directory_bytes(&source)?,
            original,
            "fixture evidence changed"
        );
        result.map_err(|error| format!("sync-winner-{winner}: {error}"))?;
        writeln!(
            io::stdout().lock(),
            "fixture={} winner={winner} verified",
            source.display()
        )?;
    }
    Ok(())
}

// Blood 0.0.20 grants the full host only to the declared package entry.
// Use the same modules, manifest, and archive, replacing only that entry in
// an isolated workspace. The production executable has no crash controls.
fn blood(root: &Path, store: &str) -> Command {
    let mut command = Command::new("blood");
    let _ = command
        .current_dir(root)
        .env("BLOOD_CACHE_DIR", root.join(store).join("cache"))
        .env("BLOOD_DAEMON", "0")
        .env("BLOOD_NO_VERDICT_CACHE", "1")
        .env("BLOOD_OBJ_CACHE", "0")
        .args(["--db", store]);
    command
}

fn isolate_workspace(root: &Path) -> Result {
    let package = Path::new(env!("CARGO_MANIFEST_DIR"));
    let packages = package.parent().ok_or("missing packages")?;
    let repo = packages.parent().ok_or("missing repo root")?;
    let lock = fs::read_to_string(repo.join("package.lock"))?;
    let marker = "    LockedDep {\n      name: \"verify\"";
    let start = lock
        .find(marker)
        .ok_or("missing verify entry in package.lock")?;
    let rest = &lock[start..];
    let end = rest
        .find("\n    }")
        .ok_or("unterminated verify LockedDep")?;
    let verify_block = &rest[..end + "\n    }".len()];
    fs::write(
        root.join("package.lock"),
        format!("Lock {{\n  deps: [\n{verify_block}\n  ]\n}}\n"),
    )?;
    fs::write(
        root.join("workspace.blood"),
        r#"Workspace { members: ["isomer", "blood-effect"] }"#,
    )?;
    for name in ["isomer", "blood-effect"] {
        let source = packages.join(name);
        let dest = root.join(name);
        fs::create_dir_all(dest.join("src"))?;
        let _ = fs::copy(source.join("package.blood"), dest.join("package.blood"))?;
        for entry in fs::read_dir(source.join("src"))? {
            let entry = entry?;
            let path = entry.path();
            if path.extension().is_some_and(|ext| ext == "blood") {
                let _ = fs::copy(path, dest.join("src").join(entry.file_name()))?;
            }
        }
    }
    fs::create_dir_all(root.join("isomer/.build/isomer"))?;
    let archive = ".build/isomer/libisomer_turso.a";
    let _ = fs::copy(package.join(archive), root.join("isomer").join(archive))?;
    Ok(())
}

// Build the exact production engine entry against the local archive in an
// isolated workspace. Only the disposable probe replaces main.blood.
fn production_binary(root: &Path) -> Result<PathBuf> {
    isolate_workspace(root)?;
    let binary = root.join("owner");
    let status = blood(root, "compiler")
        .args(["build", "isomer.main", "-o"])
        .arg(&binary)
        .status()?;
    assert!(status.success(), "production build failed: {status}");
    Ok(binary)
}

fn probe_binary(root: &Path) -> Result<PathBuf> {
    let package = Path::new(env!("CARGO_MANIFEST_DIR"));
    isolate_workspace(root)?;
    let binary = root.join("owner");
    // A retained compiler database has linked an older native ABI even
    // with verdict caching disabled. Test the original entry against this
    // exact archive, then use a different store for the crash fixture.
    let status = blood(root, "suite").args(["lint", "isomer"]).status()?;
    assert!(status.success(), "service lint failed: {status}");
    let status = blood(root, "suite")
        .args(["test", "isomer", "bloodeffect", "--engine", "native"])
        .status()?;
    assert!(status.success(), "isolated service tests failed: {status}");
    let _ = fs::copy(
        package.join("tests/owner_probe.blood"),
        root.join("isomer/src/main.blood"),
    )?;
    // Include the disposable job guard and build protocol only in the
    // substitute executable. Normal builds omit both *_tests.blood files.
    let src = root.join("isomer/src");
    for module in ["job", "build"] {
        fs::rename(
            src.join(format!("mvcc_{module}_tests.blood")),
            src.join(format!("probe_{module}.blood")),
        )?;
    }
    // The substitute entry cannot reach the CLI and worker exports.
    let status = blood(root, "compiler")
        .args(["lint", "isomer/src/main.blood"])
        .status()?;
    assert!(status.success(), "owner lint failed: {status}");
    let status = blood(root, "compiler")
        .args(["build", "isomer.main", "-o"])
        .arg(&binary)
        .status()?;
    assert!(status.success(), "owner build failed: {status}");
    Ok(binary)
}

struct Probe {
    child: Child,
    input: ChildStdin,
    markers: mpsc::Receiver<String>,
    reader: Option<thread::JoinHandle<()>>,
}

impl Probe {
    fn spawn(binary: &Path, root: &Path, mode: &str) -> Result<Self> {
        let mut child = Command::new(binary)
            .arg(root)
            .arg(mode)
            .current_dir(root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .map_err(|e| format!("cannot run {}: {e}", binary.display()))?;
        let input = child.stdin.take().ok_or("owner stdin unavailable")?;
        let stdout = child.stdout.take().ok_or("owner stdout unavailable")?;
        let (sender, markers) = mpsc::channel();
        let reader = thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            loop {
                let mut line = String::new();
                match reader.read_line(&mut line) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {
                        if sender.send(line).is_err() {
                            break;
                        }
                    }
                }
            }
        });
        Ok(Self {
            child,
            input,
            markers,
            reader: Some(reader),
        })
    }

    fn marker(&self, expected: u8) -> Result {
        self.marker_until(expected, Instant::now() + WAIT)
    }

    fn marker_until(&self, expected: u8, deadline: Instant) -> Result {
        let want = format!("{}\n", char::from(expected));
        let remaining = deadline
            .checked_duration_since(Instant::now())
            .ok_or_else(|| format!("deadline passed before marker {want:?}"))?;
        match self.markers.recv_timeout(remaining) {
            Ok(line) if line == want => Ok(()),
            Ok(line) => Err(format!("expected owner marker {want:?}, got {line:?}").into()),
            Err(mpsc::RecvTimeoutError::Timeout) => {
                Err(format!("timed out waiting for owner marker {want:?}").into())
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                Err(format!("owner closed stdout before marker {want:?}").into())
            }
        }
    }

    // Keep one deadline from the second client through both staged writes.
    fn staged(&self) -> Result {
        let deadline = Instant::now() + WAIT;
        for &[previous, progress] in b"SCPWTB".array_windows() {
            self.marker_until(progress, deadline)
                .map_err(|e| format!("last phase {}: {e}", char::from(previous)))?;
        }
        Ok(())
    }

    fn proceed(&mut self) -> Result {
        self.input.write_all(b">\n")?;
        self.input.flush()?;
        Ok(())
    }

    fn crash(&mut self) -> Result {
        self.child.kill()?;
        assert_eq!(self.child.wait()?.signal(), Some(9));
        Ok(())
    }
}

impl Drop for Probe {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        if let Some(reader) = self.reader.take() {
            let _ = reader.join();
        }
    }
}

fn wait_exit(child: &mut Child, what: &str, code: i32) -> Result {
    let start = Instant::now();
    while start.elapsed() < WAIT {
        if let Some(status) = child.try_wait()? {
            assert_eq!(status.code(), Some(code), "{what} exited with {status}");
            return Ok(());
        }
        thread::sleep(Duration::from_millis(5));
    }
    Err(format!("{what} did not exit").into())
}

fn elect(mut first: Probe, mut second: Probe) -> Result<Probe> {
    let start = Instant::now();
    loop {
        if let Some(status) = first.child.try_wait()? {
            assert_eq!(status.code(), Some(3), "losing starter: {status}");
            assert!(second.child.try_wait()?.is_none(), "both starters exited");
            return Ok(second);
        }
        if let Some(status) = second.child.try_wait()? {
            assert_eq!(status.code(), Some(3), "losing starter: {status}");
            assert!(first.child.try_wait()?.is_none(), "both starters exited");
            return Ok(first);
        }
        if start.elapsed() >= WAIT {
            return Err("no owner starter conceded".into());
        }
        thread::sleep(Duration::from_millis(5));
    }
}

fn request(owner: &mut Probe, root: &Path, frame: &str) -> Result<UnixStream> {
    let start = Instant::now();
    loop {
        if let Some(status) = owner.child.try_wait()? {
            return Err(format!("owner exited before accepting clients: {status}").into());
        }
        match UnixStream::connect(root.join(COORDINATOR_SOCKET)) {
            Ok(mut stream) => {
                stream.set_read_timeout(Some(WAIT))?;
                stream.set_write_timeout(Some(WAIT))?;
                stream.write_all(format!("{frame}\n").as_bytes())?;
                stream.shutdown(Shutdown::Write)?;
                return Ok(stream);
            }
            Err(e)
                if matches!(
                    e.kind(),
                    io::ErrorKind::NotFound | io::ErrorKind::ConnectionRefused
                ) && start.elapsed() < WAIT =>
            {
                thread::sleep(Duration::from_millis(10));
            }
            Err(e) => return Err(e.into()),
        }
    }
}

// Drain through EOF after the kill. Even a single byte written before
// commit or before the reply barrier invalidates a silent schedule.
fn expect_frame(stream: &mut UnixStream, expected: &str) -> Result {
    let mut frame = Vec::new();
    let _ = stream.take(16).read_to_end(&mut frame).map_err(|error| {
        format!(
            "waiting for {expected:?}, got {} bytes before {error}",
            frame.len()
        )
    })?;
    assert_eq!(frame, expected.as_bytes(), "unexpected client reply");
    Ok(())
}

fn replay(owner: &mut Probe, root: &Path, frame: &str, expected: &str) -> Result {
    let mut stream = request(owner, root, frame)
        .map_err(|error| format!("sending {} bytes for {expected:?}: {error}", frame.len()))?;
    expect_frame(&mut stream, expected)
}

fn serve_client(role: &str) -> Result {
    let expected = match role {
        "silent" => "",
        "won" => "won\n",
        "lost" => "lost\n",
        _ => return Err(format!("unexpected client role {role}").into()),
    };
    let mut stream = UnixStream::connect(COORDINATOR_SOCKET)?;
    stream.set_read_timeout(Some(WAIT))?;
    stream.set_write_timeout(Some(WAIT))?;
    writeln!(stream, "{PUBLISH_2}")?;
    stream.shutdown(Shutdown::Write)?;
    expect_frame(&mut stream, expected)
}

// Short socket paths also work under macOS's small sockaddr_un limit.
fn private_root() -> Result<tempfile::TempDir> {
    Ok(tempfile::Builder::new()
        .permissions(fs::Permissions::from_mode(0o700))
        .tempdir_in("/tmp")?)
}

fn check_owner(root: &Path) -> Result {
    check_core_lock(&root.join("store"));
    let competing = fs::File::options()
        .write(true)
        .open(root.join(COORDINATOR_LOCK))?;
    assert!(matches!(
        competing.try_lock(),
        Err(fs::TryLockError::WouldBlock)
    ));
    Ok(())
}

#[derive(Clone, Copy)]
enum Scenario {
    Publication,
    Cancellation,
}

impl Scenario {
    const fn label(self) -> &'static str {
        match self {
            Self::Publication => "publication",
            Self::Cancellation => "cancellation",
        }
    }

    const fn frame(self, id: u8) -> &'static str {
        match (self, id) {
            (Self::Cancellation, 1) => CANCEL_1,
            (Self::Publication, 1) => PUBLISH_1,
            _ => PUBLISH_2,
        }
    }

    fn mode(self, winner: u8) -> String {
        match self {
            Self::Publication => winner.to_string(),
            Self::Cancellation => format!("cancel{winner}"),
        }
    }

    fn job_row(self, winner: u8, committed: bool) -> Vec<Value> {
        let (revision, nonce, state) = match (self, committed) {
            (Self::Cancellation, true) => (
                2,
                9,
                if winner == 1 {
                    "cancelled"
                } else {
                    "completed"
                },
            ),
            _ => (1, 7, "live"),
        };
        vec![
            Value::from_text("snap"),
            Value::from_i64(revision),
            Value::from_i64(1),
            Value::from_i64(nonce),
            Value::from_text(state),
        ]
    }

    const fn attempt(self, request: u8) -> u8 {
        match self {
            Self::Cancellation => 1,
            Self::Publication => request,
        }
    }

    fn history_winner(self, winner: u8, committed: bool) -> Option<(u8, u8)> {
        match (self, winner) {
            (Self::Cancellation, 1) => None,
            _ => committed.then_some((self.attempt(winner), winner)),
        }
    }
}

fn directory_bytes(
    path: &Path,
) -> io::Result<std::collections::BTreeMap<std::ffi::OsString, Vec<u8>>> {
    fs::read_dir(path)?
        .map(|entry| {
            let entry = entry?;
            Ok((entry.file_name(), fs::read(entry.path())?))
        })
        .collect()
}

// Replace only a stopped disposable owner's logical log with a captured
// prefix. The entire database directory must then match the earlier state.
fn restore_prefix(
    store: &Path,
    earlier: &std::collections::BTreeMap<std::ffi::OsString, Vec<u8>>,
) -> Result {
    let log = std::ffi::OsStr::new("journal.db-log");
    let committed = fs::read(store.join(log))?;
    let prefix = &earlier[log];
    assert!(committed.len() > prefix.len() && committed.starts_with(prefix));
    fs::write(store.join(log), prefix)?;
    assert_eq!(&directory_bytes(store)?, earlier);
    Ok(())
}

fn exercise(binary: &Path, scenario: Scenario, winner: u8, stop: Stop) -> Result {
    let kill = match stop {
        Stop::Kill(point) => Some(point),
        Stop::Restore => Some(ACKNOWLEDGED),
        Stop::Exit => None,
    };
    let temp = private_root()?;
    let root = fs::canonicalize(temp.path())?;
    let mode = scenario.mode(winner);
    let first = Probe::spawn(binary, &root, &mode)?;
    let second = Probe::spawn(binary, &root, &mode)?;
    let mut owner = elect(first, second)?;
    assert!(
        root.join(COORDINATOR_LOCK).try_exists()?,
        "starter removed winner lock"
    );
    let mut client = request(&mut owner, &root, scenario.frame(1))?;
    owner.marker(b'S')?;
    let ticket = owner.markers.recv_timeout(WAIT)?;
    let epoch = ticket
        .strip_suffix('\n')
        .ok_or("missing epoch terminator")?;
    assert_eq!(epoch.len(), 64);
    assert!(epoch.bytes().all(|b| b.is_ascii_hexdigit()));
    check_owner(&root)?;
    // No second client yet. The owner is blocked in accept before any DML.
    let store = root.join("store");
    let before = matches!(stop, Stop::Restore)
        .then(|| directory_bytes(&store))
        .transpose()?;
    let silent = matches!(kill, Some(BEFORE_COMMIT | BEFORE_DELIVERY | BEFORE_REPLY));
    let role = if silent {
        "silent"
    } else if winner == 2 {
        "won"
    } else {
        "lost"
    };
    let mut contender = Peer::spawn_probe_client(&root, role)?;
    owner.staged()?;
    for point in PROBE_BARRIERS {
        if point != BEFORE_COMMIT {
            owner.marker(point)?;
        }
        check_owner(&root)?;
        if kill == Some(point) {
            owner.crash()?;
            break;
        }
        owner.proceed()?;
    }
    if kill.is_none() {
        wait_exit(&mut owner.child, "owner", 0)?;
    }
    let expected = if silent {
        ""
    } else if winner == 1 {
        "won\n"
    } else {
        "lost\n"
    };
    expect_frame(&mut client, expected)?;
    wait_exit(&mut contender.0, "second client", 0)?;
    if let Some(earlier) = before {
        // Both replies have been checked. Leave the objects and destination in
        // place. The replacement receives no hint that its log went backwards.
        restore_prefix(&store, &earlier)?;
    }
    recover(binary, &root, scenario, winner, stop, epoch)
}

// Exercise object closure and delivery reconciliation without changing the
// committed outcome. Each damaged fixture is restored exactly before retry.
fn publication_closure_controls(owner: &mut Probe, root: &Path, frame: &str) -> Result {
    let output = root.join(format!("sha256-{}", VALUE_1_DIGEST.to_ascii_lowercase()));
    let original = fs::read(&output)?;
    assert_eq!(original.as_slice(), &b"value-1"[..]);
    let mut corrupted = original.clone();
    corrupted[0] ^= 1;
    assert_eq!(corrupted.len(), original.len());
    assert_ne!(corrupted, original);
    fs::write(&output, &corrupted)?;
    replay(owner, root, frame, "invalid\n")?;
    fs::write(&output, &original)?;
    assert_eq!(fs::read(&output)?, original);
    replay(owner, root, frame, "won\n")?;

    let trace = root.join(format!("sha256-{VALUE_1_TRACE_DIGEST}"));
    let trace_bytes = fs::read(&trace)?;
    assert_eq!(trace_bytes.as_slice(), &b"input-1\nchild-1"[..]);
    fs::remove_file(&trace)?;
    replay(owner, root, frame, "invalid\n")?;
    fs::write(&trace, &trace_bytes)?;
    assert_eq!(fs::read(&trace)?, trace_bytes);
    replay(owner, root, frame, "won\n")?;

    let destination = root.join("result-probe").join("out");
    let extra = root.join("result-probe/extra");
    fs::write(&extra, b"unrelated")?;
    replay(owner, root, frame, "indeterminate\n")?;
    assert_eq!(fs::read(&extra)?, b"unrelated");
    fs::remove_file(extra)?;
    replay(owner, root, frame, "won\n")?;
    let held = root.join("result-probe.out.held");
    let delivered = fs::read(&destination)?;
    assert!(!held.try_exists()?);
    fs::rename(&destination, &held)?;
    assert!(!destination.try_exists()?);
    replay(owner, root, frame, "indeterminate\n")?;
    assert!(
        !destination.try_exists()?,
        "retry recreated the removed destination"
    );
    assert_eq!(fs::read(&held)?, delivered);
    fs::rename(&held, &destination)?;
    assert!(!held.try_exists()?);
    assert_eq!(fs::read(&destination)?, delivered);
    replay(owner, root, frame, "won\n")?;
    assert_eq!(fs::read(&output)?, original);
    assert_eq!(fs::read(&trace)?, trace_bytes);
    assert_eq!(fs::read(&destination)?, delivered);
    Ok(())
}

fn recover(
    binary: &Path,
    root: &Path,
    scenario: Scenario,
    winner: u8,
    stop: Stop,
    epoch: &str,
) -> Result {
    let committed = !matches!(stop, Stop::Kill(BEFORE_COMMIT) | Stop::Restore);
    let published = scenario.history_winner(winner, true).is_some();
    let delivered = published && !matches!(stop, Stop::Kill(BEFORE_COMMIT | BEFORE_DELIVERY));
    let outcome = if !committed || (published && !delivered) {
        "indeterminate\n"
    } else {
        "won\n"
    };
    let controls = committed && delivered && winner == 1;
    let destination = root.join("result-probe/out");
    assert_eq!(destination.try_exists()?, delivered);
    let prior = if delivered {
        let bytes = fs::read(&destination)?;
        assert_eq!(bytes, format!("value-{winner}").as_bytes());
        Some((bytes, fs::metadata(&destination)?.modified()?))
    } else {
        None
    };
    let other = 3 - winner;
    let original = scenario.frame(winner);
    // The Blood service must recover first. A direct open must remain
    // excluded until the replacement dies after acknowledging a fresh write.
    let reopen = |mode| -> Result<Probe> {
        let mut owner = Probe::spawn(binary, root, mode)?;
        owner.marker(b'L')?;
        check_owner(root)?;
        for operation in [1, 2] {
            replay(&mut owner, root, &format!("{operation}/{epoch}"), "stale\n")?;
        }
        let changed = if committed {
            "mismatch\n"
        } else {
            "indeterminate\n"
        };
        let opposite = match scenario {
            Scenario::Publication => CANCEL_1,
            Scenario::Cancellation => PUBLISH_1,
        };
        for (frame, expected) in [
            (original, outcome),
            (opposite, changed),
            (
                scenario.frame(other),
                if committed {
                    "lost\n"
                } else {
                    "indeterminate\n"
                },
            ),
            (original, outcome),
            ("2/publish:snap:elsewhere:value-2", changed),
        ] {
            replay(&mut owner, root, frame, expected)
                .map_err(|error| format!("{mode} replay: {error}"))?;
        }
        Ok(owner)
    };
    let mut recovered = reopen(if controls { "verify" } else { "recover" })?;
    if controls {
        publication_closure_controls(&mut recovered, root, original)?;
        recovered.marker(CHECKPOINTED)?;
        check_owner(root)?;
        let store = root.join("store");
        assert_eq!(fs::metadata(store.join("journal.db-log"))?.len(), 0);
        assert_eq!(fs::metadata(store.join("journal.db-wal"))?.len(), 0);
        recovered.crash()?;
        recovered = reopen("recover")?;
    }
    assert_eq!(destination.try_exists()?, delivered);
    recovered.marker(b'R')?;
    check_owner(root)?;
    recovered.crash()?;
    let mut replayed = reopen("replay")?;
    wait_exit(&mut replayed.child, "replay after unrelated commit", 0)?;
    if let Some((bytes, modified)) = prior {
        assert_eq!(fs::read(&destination)?, bytes);
        assert_eq!(fs::metadata(&destination)?.modified()?, modified);
    } else {
        assert!(!destination.try_exists()?);
    }
    verify_recovered(root, scenario, winner, committed)
}

fn verify_recovered(root: &Path, scenario: Scenario, winner: u8, committed: bool) -> Result {
    let db = database(&root.join("store").join(JOURNAL))?;
    let conn = connect(&db)?;
    assert_eq!(
        rows(&conn, "SELECT hex(id), hex(version) FROM format")?,
        [[Value::from_text("01"), Value::from_text("01")]]
    );
    assert_eq!(
        rows(
            &conn,
            "SELECT snapshot,revision,attempt,nonce,state FROM job"
        )?,
        vec![scenario.job_row(winner, committed)]
    );
    let expected: Vec<Vec<Value>> = if committed {
        let first = match scenario {
            Scenario::Publication => PUBLISH_1_DIGEST,
            Scenario::Cancellation => CANCEL_1_DIGEST,
        };
        [(1u8, first), (2u8, PUBLISH_2_DIGEST)]
            .into_iter()
            .map(|(id, digest)| {
                vec![
                    Value::from_text(format!("{id:02X}")),
                    Value::from_text(digest),
                    Value::from_text(if id != winner {
                        "lost"
                    } else if scenario.history_winner(winner, committed).is_none() {
                        "cancelled"
                    } else if matches!(scenario, Scenario::Cancellation) {
                        "completed"
                    } else {
                        "won"
                    }),
                    if id == winner {
                        Value::from_i64(scenario.attempt(id).into())
                    } else {
                        Value::Null
                    },
                ]
            })
            .collect()
    } else {
        Vec::new()
    };
    assert_eq!(
        rows(
            &conn,
            "SELECT hex(id),hex(digest),outcome,attempt FROM committed ORDER BY id"
        )?,
        expected
    );
    verify_history(&conn, scenario.history_winner(winner, committed), true)
}

fn expect_refusal(binary: &Path, root: &Path, mode: &str) -> Result {
    let mut refused = Probe::spawn(binary, root, mode)?;
    wait_exit(&mut refused.child, "invalid root", 1)?;
    assert_eq!(
        refused.markers.recv_timeout(WAIT),
        Err(mpsc::RecvTimeoutError::Disconnected)
    );
    assert!(!root.join(COORDINATOR_SOCKET).try_exists()?);
    Ok(())
}

// Kill during schema construction, after closing the staged database, and
// on each side of the parent sync. Only the rename makes a store visible.
fn interrupt_creation(binary: &Path, at: u8) -> Result {
    let temp = private_root()?;
    let root = fs::canonicalize(temp.path())?;
    let mut owner = Probe::spawn(binary, &root, "init")?;
    for &phase in b"ICNY" {
        owner.marker(phase)?;
        if phase == at {
            owner.crash()?;
            break;
        }
        owner.proceed()?;
    }
    let staged = root.join("staging");
    let published = root.join("store");
    assert!(!root.join(COORDINATOR_SOCKET).try_exists()?);
    if matches!(at, b'I' | b'C') {
        assert!(!published.try_exists()?);
        let before = directory_bytes(&staged)?;
        assert!(before.contains_key(std::ffi::OsStr::new(JOURNAL)));
        expect_refusal(binary, &root, "recover")?;
        expect_refusal(binary, &root, "init")?;
        assert!(!published.try_exists()?);
        assert_eq!(directory_bytes(&staged)?, before);
    } else {
        assert!(!staged.try_exists()?);
        assert!(published.is_dir());
        recover(
            binary,
            &root,
            Scenario::Publication,
            1,
            Stop::Kill(BEFORE_COMMIT),
            &"0".repeat(64),
        )?;
    }
    Ok(())
}

// A structurally valid database of a different format must never be
// announced as ready. A failed recovery must preserve its version.
fn reject_future_format(binary: &Path) -> Result {
    let temp = private_root()?;
    let root = fs::canonicalize(temp.path())?;
    let mut owner = Probe::spawn(binary, &root, "init")?;
    for &phase in b"ICNY" {
        owner.marker(phase)?;
        owner.proceed()?;
    }
    wait_exit(&mut owner.child, "initializer", 0)?;
    let journal = root.join("store").join(JOURNAL);
    {
        let db = database(&journal)?;
        let conn = connect(&db)?;
        conn.execute("BEGIN CONCURRENT")?;
        conn.execute("UPDATE format SET version=x'02' WHERE id=x'01'")?;
        assert_eq!(conn.changes(), 1);
        conn.execute("COMMIT")?;
        conn.close()?;
    }
    expect_refusal(binary, &root, "recover")?;
    expect_refusal(binary, &root, "build")?;
    let db = database(&journal)?;
    let conn = connect(&db)?;
    assert_eq!(
        rows(&conn, "SELECT hex(id), hex(version) FROM format")?,
        [[Value::from_text("01"), Value::from_text("02")]]
    );
    verify_history(&conn, None, false)
}

const BUILD_INPUT: &[u8] = b"source-input";
const BUILD_EDITED: &[u8] = b"edited-input";
const BUILD_LITERAL: &[u8] = b"literal";
const BUILD_PROPOSAL: &str = r#"{"platforms":{"execution":"MacOSARM64","target":"MacOSARM64"},"instructions":[{"Source":{"path":"input"}},{"Text":{"content":"literal"}},{"Tree":{"names":["a","b"]}},{"Materialize":{"destination":"out"}}],"expected":"Receipt"}"#;
// One line holds the canonical job id and single-use ticket nonce separated by '/'.
const TICKET_REPLY: usize = 64 + 1 + 64 + 1;

fn submit_frame(base: &Path) -> Result<String> {
    let base = base.to_str().ok_or("non-UTF-8 source root")?;
    Ok(format!(
        r#"{{"Submit":{{"base":"{base}","proposal":{BUILD_PROPOSAL}}}}}"#
    ))
}

fn ticket_frame(operation: &str, id: &str, nonce: &str) -> String {
    format!(r#"{{"{operation}":{{"id":"{id}","nonce":"{nonce}"}}}}"#)
}

fn resume_frame(id: &str) -> String {
    format!(r#"{{"Resume":{{"id":"{id}"}}}}"#)
}

fn canonical_hex64(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

fn bounded_reply(stream: &mut UnixStream, limit: usize) -> Result<Vec<u8>> {
    let mut reply = Vec::new();
    let _ = stream.take((limit + 1) as u64).read_to_end(&mut reply)?;
    assert!(reply.len() <= limit, "owner reply exceeds {limit} bytes");
    Ok(reply)
}

fn read_reply(stream: &mut UnixStream, limit: usize) -> Result<String> {
    let mut reply = bounded_reply(stream, limit)?;
    assert_eq!(reply.pop(), Some(b'\n'), "reply missing newline");
    Ok(String::from_utf8(reply)?)
}

// Submit returns the recaptured job id and a fresh ticket. Read exactly one
// bounded line and reject anything but two canonical lowercase digests.
fn submit(owner: &mut Probe, root: &Path, base: &Path) -> Result<(String, String)> {
    let mut stream = request(owner, root, &submit_frame(base)?)?;
    read_ticket(&mut stream)
}

fn read_ticket(stream: &mut UnixStream) -> Result<(String, String)> {
    let reply = bounded_reply(stream, TICKET_REPLY)?;
    assert_eq!(reply.len(), TICKET_REPLY, "unexpected submit reply length");
    assert_eq!(reply[TICKET_REPLY - 1], b'\n');
    let line = std::str::from_utf8(&reply[..TICKET_REPLY - 1])?;
    let (id, nonce) = line.split_once('/').ok_or("submit reply missing '/'")?;
    assert!(canonical_hex64(id), "submit id is not lowercase hex64");
    assert!(
        canonical_hex64(nonce),
        "submit nonce is not lowercase hex64"
    );
    Ok((id.to_owned(), nonce.to_owned()))
}

fn ticket_reply(
    owner: &mut Probe,
    root: &Path,
    operation: &str,
    id: &str,
    nonce: &str,
    expected: &str,
) -> Result {
    replay(
        owner,
        root,
        &ticket_frame(operation, id, nonce),
        &format!("{expected}\n"),
    )
}

fn resume_reply(owner: &mut Probe, root: &Path, id: &str, expected: &str) -> Result {
    replay(owner, root, &resume_frame(id), &format!("{expected}\n"))
}

fn start_build_owner(binary: &Path, root: &Path) -> Result<Probe> {
    let owner = Probe::spawn(binary, root, "build")?;
    owner.marker(b'L')?;
    check_owner(root)?;
    Ok(owner)
}

fn verify_tree(path: &Path, input: &[u8]) -> Result {
    assert_eq!(
        fs::read(path.join("out/a"))?.as_slice(),
        input,
        "delivered input differs"
    );
    assert_eq!(
        fs::read(path.join("out/b"))?.as_slice(),
        BUILD_LITERAL,
        "delivered literal differs"
    );
    Ok(())
}

fn delivered_files(root: &Path, id: &str, input: &[u8]) -> Result {
    verify_tree(&root.join(format!("result-{id}")), input)
}

fn build_object(root: &Path, matches: impl Fn(&[u8]) -> bool) -> Result<PathBuf> {
    for entry in fs::read_dir(root)? {
        let entry = entry?;
        let name = entry.file_name();
        if !entry.file_type()?.is_file()
            || !name
                .to_str()
                .is_some_and(|name| name.starts_with("sha256-"))
        {
            continue;
        }
        let path = entry.path();
        if matches(&fs::read(&path)?) {
            return Ok(path);
        }
    }
    Err("missing content-addressed build object".into())
}

// Exercise ticket reissue, restart fencing, explicit delivery, resume
// reconciliation and content reuse across independent roots.
fn restart_build_owner(owner: &mut Probe, binary: &Path, root: &Path) -> Result {
    owner.crash()?;
    *owner = start_build_owner(binary, root)?;
    Ok(())
}

// Supply the original snapshot and present intent to a separate Blood
// client. Only the client exchanges the fresh ticket with the new owner.
fn start_reconnect(
    binary: &Path,
    root: &Path,
    source: &Path,
    id: &str,
    operation: &str,
    proposal: &str,
) -> Result<Peer> {
    let base = source.to_str().ok_or("non-UTF-8 source root")?;
    let mut client = Peer(
        Command::new(binary)
            .arg(root)
            .arg("reconnect")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()?,
    );
    write!(
        client.0.stdin.take().ok_or("missing client input")?,
        r#"{{"id":"{id}","base":"{base}","proposal":{proposal},"operation":"{operation}"}}"#
    )?;
    Ok(client)
}

fn expect_reconnect(mut client: Peer, expected: &str) -> Result {
    wait_exit(&mut client.0, "reconnecting client", 0)?;
    let mut output = client.0.stdout.take().ok_or("missing client response")?;
    let mut reply = String::new();
    let _ = output.read_to_string(&mut reply)?;
    assert_eq!(reply, format!("{expected}\n"));
    Ok(())
}

fn reconnect(
    binary: &Path,
    root: &Path,
    source: &Path,
    id: &str,
    operation: &str,
    expected: &str,
) -> Result {
    expect_reconnect(
        start_reconnect(binary, root, source, id, operation, BUILD_PROPOSAL)?,
        expected,
    )
}

// The client must report uncertainty before a new owner can take requests.
// Only a separate, explicit invocation may resolve the committed outcome.
fn interrupt_build(
    binary: &Path,
    root: &Path,
    source: &Path,
    id: &str,
    operation: &str,
    mode: &str,
    marker: u8,
) -> Result {
    let mut owner = Probe::spawn(binary, root, mode)?;
    owner.marker(b'L')?;
    check_owner(root)?;
    let client = start_reconnect(binary, root, source, id, operation, BUILD_PROPOSAL)?;
    owner.marker(marker)?;
    owner.crash()?;
    expect_reconnect(client, "indeterminate")
}

fn lose_build_reply(
    owner: &mut Probe,
    binary: &Path,
    root: &Path,
    source: &Path,
    id: &str,
    operation: &str,
) -> Result {
    owner.crash()?;
    interrupt_build(
        binary,
        root,
        source,
        id,
        operation,
        "interrupt",
        BEFORE_REPLY,
    )?;
    *owner = start_build_owner(binary, root)?;
    Ok(())
}

fn build_ticket_lifecycle(
    owner: &mut Probe,
    binary: &Path,
    root: &Path,
    source: &Path,
) -> Result<String> {
    let (id, first) = submit(owner, root, source)?;
    resume_reply(owner, root, &id, "pending")?;
    let (same, second) = submit(owner, root, source)?;
    assert_eq!(same, id);
    assert_ne!(second, first);
    // Capability rejection happens before a commit can become uncertain.
    let unsupported = submit_frame(source)?.replace("MacOSARM64", "LinuxARM64");
    replay(owner, root, &unsupported, "unavailable\n")?;
    ticket_reply(owner, root, "Cancel", &id, &first, "stale")?;
    ticket_reply(owner, root, "Finish", &id, &first, "stale")?;

    restart_build_owner(owner, binary, root)?;
    for operation in ["Cancel", "Finish", "Deliver"] {
        ticket_reply(owner, root, operation, &id, &second, "stale")?;
    }
    fs::write(source.join("input"), BUILD_EDITED)?;
    reconnect(binary, root, source, &id, "Cancel", "stale")?;
    resume_reply(owner, root, &id, "pending")?;
    fs::write(source.join("input"), BUILD_INPUT)?;
    // Renewal verifies the stored snapshot before issuing a fresh ticket.
    let snapshot = root.join(format!("sha256-{id}"));
    let intact = fs::read(&snapshot)?;
    fs::write(&snapshot, b"damaged")?;
    reconnect(binary, root, source, &id, "Finish", "storage")?;
    assert_eq!(fs::read(&snapshot)?, b"damaged");
    fs::write(&snapshot, intact)?;
    resume_reply(owner, root, &id, "pending")?;
    lose_build_reply(owner, binary, root, source, &id, "Finish")?;
    let committed = directory_bytes(&root.join("store"))?;
    reconnect(binary, root, source, &id, "Finish", "committed")?;
    assert_eq!(directory_bytes(&root.join("store"))?, committed);
    assert!(!root.join(format!("result-{id}")).try_exists()?);
    resume_reply(owner, root, &id, "indeterminate")?;

    let (_, unspent) = submit(owner, root, source)?;
    restart_build_owner(owner, binary, root)?;
    ticket_reply(owner, root, "Deliver", &id, &unspent, "stale")?;
    lose_build_reply(owner, binary, root, source, &id, "Deliver")?;
    let output = root.join(format!("result-{id}/out/a"));
    let delivered = fs::metadata(&output)?.modified()?;
    reconnect(binary, root, source, &id, "Deliver", "delivered")?;
    assert_eq!(fs::metadata(&output)?.modified()?, delivered);
    delivered_files(root, &id, BUILD_INPUT)?;
    resume_reply(owner, root, &id, "delivered")?;
    restart_build_owner(owner, binary, root)?;
    resume_reply(owner, root, &id, "delivered")?;
    Ok(id)
}

fn build_recovery_checks(
    owner: &mut Probe,
    binary: &Path,
    root: &Path,
    source: &Path,
    id: &str,
) -> Result {
    let literal = build_object(root, |bytes| bytes == BUILD_LITERAL)?;
    let original = fs::read(&literal)?;
    let mut corrupted = original.clone();
    corrupted[0] ^= 1;
    assert_eq!(corrupted.len(), original.len());
    assert_ne!(corrupted, original);
    fs::write(&literal, &corrupted)?;
    resume_reply(owner, root, id, "storage")?;
    reconnect(binary, root, source, id, "Finish", "storage")?;
    assert_eq!(fs::read(&literal)?, corrupted);
    fs::write(&literal, &original)?;
    resume_reply(owner, root, id, "delivered")?;

    // The delivery wrapper is separate from the committed product. Its
    // corruption is detectable even when the output is intact or missing.
    let wrapper = build_object(root, |bytes| {
        bytes.starts_with(br#"{"TreeV1":{"entries":[{"name":"out""#)
    })?;
    let manifest = fs::read(&wrapper)?;
    fs::write(&wrapper, b"broken")?;
    resume_reply(owner, root, id, "storage")?;
    reconnect(binary, root, source, id, "Deliver", "storage")?;
    delivered_files(root, id, BUILD_INPUT)?;
    let result = root.join(format!("result-{id}"));
    fs::remove_dir_all(&result)?;
    reconnect(binary, root, source, id, "Deliver", "storage")?;
    assert_eq!(fs::read(&wrapper)?, b"broken");
    fs::write(&wrapper, manifest)?;
    assert!(!result.try_exists()?);
    reconnect(binary, root, source, id, "Finish", "committed")?;
    resume_reply(owner, root, id, "indeterminate")?;
    assert!(
        !result.try_exists()?,
        "resume recreated the removed result directory"
    );
    let stage = root.join(format!("stage-{id}"));
    fs::write(&stage, b"obstruction")?;
    reconnect(binary, root, source, id, "Deliver", "storage")?;
    assert_eq!(fs::read(&stage)?, b"obstruction");
    assert!(!result.try_exists()?);
    fs::remove_file(&stage)?;
    let (same, fifth) = submit(owner, root, source)?;
    assert_eq!(same, id);
    ticket_reply(owner, root, "Deliver", id, &fifth, "delivered")?;
    ticket_reply(owner, root, "Deliver", id, &fifth, "stale")?;
    delivered_files(root, id, BUILD_INPUT)?;

    let destination = result.join("out/a");
    let wrong: &[u8] = b"wrong-destination";
    fs::write(&destination, wrong)?;
    resume_reply(owner, root, id, "indeterminate")?;
    assert_eq!(fs::read(&destination)?.as_slice(), wrong);
    let (same, sixth) = submit(owner, root, source)?;
    assert_eq!(same, id);
    ticket_reply(owner, root, "Deliver", id, &sixth, "indeterminate")?;
    assert_eq!(
        fs::read(&destination)?.as_slice(),
        wrong,
        "delivery overwrote the wrong destination"
    );
    Ok(())
}

fn build_independent_check(binary: &Path, expected: &str) -> Result {
    let source_temp = private_root()?;
    let source = fs::canonicalize(source_temp.path())?;
    fs::write(source.join("input"), BUILD_INPUT)?;
    let root_temp = private_root()?;
    let root = fs::canonicalize(root_temp.path())?;
    let mut owner = start_build_owner(binary, &root)?;
    // The same inputs alone cannot recover an admission lost to a revert.
    let store = root.join("store");
    let before_submit = directory_bytes(&store)?;
    let (lost, old) = submit(&mut owner, &root, &source)?;
    assert_eq!(lost, expected);
    owner.crash()?;
    restore_prefix(&store, &before_submit)?;
    owner = start_build_owner(binary, &root)?;
    ticket_reply(&mut owner, &root, "Finish", &lost, &old, "stale")?;
    reconnect(binary, &root, &source, expected, "Finish", "indeterminate")?;
    resume_reply(&mut owner, &root, expected, "indeterminate")?;
    let (id, ticket) = submit(&mut owner, &root, &source)?;
    assert_eq!(id, expected, "equivalent inputs changed the job id");
    // A malformed peer must not invalidate another client's live ticket.
    replay(&mut owner, &root, "", "")?;
    ticket_reply(&mut owner, &root, "Finish", &id, &ticket, "committed")?;
    let (same, ticket) = submit(&mut owner, &root, &source)?;
    assert_eq!(same, id);
    let before_delivery = directory_bytes(&store)?;
    ticket_reply(&mut owner, &root, "Deliver", &id, &ticket, "delivered")?;
    delivered_files(&root, &id, BUILD_INPUT)?;
    resume_reply(&mut owner, &root, &id, "delivered")?;
    // Leave an exact matching destination with no surviving receipt.
    let output = root.join(format!("result-{id}/out/a"));
    let prior = fs::metadata(&output)?.modified()?;
    owner.crash()?;
    restore_prefix(&store, &before_delivery)?;
    let mut restored = start_build_owner(binary, &root)?;
    resume_reply(&mut restored, &root, &id, "indeterminate")?;
    ticket_reply(&mut restored, &root, "Deliver", &id, &ticket, "stale")?;
    let (same, fresh) = submit(&mut restored, &root, &source)?;
    assert_eq!(same, id);
    ticket_reply(
        &mut restored,
        &root,
        "Deliver",
        &id,
        &fresh,
        "indeterminate",
    )?;
    delivered_files(&root, &id, BUILD_INPUT)?;
    assert_eq!(fs::metadata(&output)?.modified()?, prior);
    restored.crash()?;
    let destination = root.join(format!("result-{id}"));
    fs::remove_dir_all(&destination)?;
    let mut conflict = Probe::spawn(binary, &root, "conflict")?;
    conflict.marker(b'L')?;
    reconnect(binary, &root, &source, &id, "Deliver", "conflict")?;
    assert!(!root.join(format!("stage-{id}")).try_exists()?);
    assert!(!destination.try_exists()?);
    conflict.crash()?;
    let mut reopened = start_build_owner(binary, &root)?;
    resume_reply(&mut reopened, &root, &id, "indeterminate")?;
    assert!(!destination.try_exists()?);
    reconnect(binary, &root, &source, &id, "Deliver", "delivered")?;
    delivered_files(&root, &id, BUILD_INPUT)?;
    Ok(())
}

fn build_frame_limit(binary: &Path) -> Result {
    let source = private_root()?;
    let base = fs::canonicalize(source.path())?;
    fs::write(base.join("input"), BUILD_INPUT)?;
    let temp = private_root()?;
    let root = fs::canonicalize(temp.path())?;
    let mut owner = start_build_owner(binary, &root)?;
    let submit = submit_frame(&base)?;
    let pin = "0".repeat(64);
    let envelope = format!(
        r#"{{"id":"{pin}","base":"{}","proposal":{BUILD_PROPOSAL},"operation":"Deliver"}}"#,
        base.display()
    );
    let available = 65_535 - envelope.len();
    let frame = |padding| submit.replace("literal", &format!("literal{}", "x".repeat(padding)));
    replay(&mut owner, &root, &frame(available + 1), "invalid\n")?;
    assert!(!fs::read_dir(&root)?.any(|entry| {
        entry.is_ok_and(|file| file.file_name().as_encoded_bytes().starts_with(b"sha256-"))
    }));
    // Exercise the non-blocking client as well. The largest accepted proposal
    // must still fit the reconnect envelope and reach a terminal state.
    let (id, old) = read_ticket(&mut request(&mut owner, &root, &frame(available))?)?;
    let proposal = BUILD_PROPOSAL.replace("literal", &format!("literal{}", "x".repeat(available)));
    let client = start_reconnect(binary, &root, &base, &id, "Cancel", &proposal)?;
    expect_reconnect(client, "cancelled")?;
    ticket_reply(&mut owner, &root, "Finish", &id, &old, "stale")?;
    resume_reply(&mut owner, &root, &id, "cancelled")
}

// Read a stopped owner's files through an independent Turso connection.
// Only open a copy so recovery on the real root still starts in Blood.
fn delivery_record(root: &Path, id: &str, delivered: bool) -> Result<Value> {
    let copy = private_root()?;
    for (name, bytes) in directory_bytes(&root.join("store"))? {
        fs::write(copy.path().join(name), bytes)?;
    }
    let db = open(&copy.path().join(JOURNAL), false)?;
    let conn = connect(&db)?;
    let records = rows(
        &conn,
        "SELECT CAST(snapshot AS TEXT), state, product, receipt IS NULL, length(claim) FROM build
        WHERE typeof(product) = 'blob' AND length(product) > 0",
    )?;
    let [record] = records.as_slice() else {
        return Err("expected one acknowledged product".into());
    };
    let state = if delivered { "delivered" } else { "committed" };
    assert_eq!(record[0], Value::from_text(id.to_owned()));
    assert_eq!(record[1], Value::from_text(state));
    assert_eq!(record[3], Value::from_i64(i64::from(!delivered)));
    if delivered {
        assert_eq!(record[4], Value::Null);
    } else {
        assert_eq!(record[4], Value::from_i64(128));
    }
    Ok(record[2].clone())
}

#[derive(Clone, Copy)]
enum Redelivery {
    Invalidate,
    Partial,
    Stage,
    Rename,
}

// Start from a real receipt for a now-missing tree. After the crash, a
// matching output cannot justify reusing the receipt from the first delivery.
fn interrupted_redelivery(binary: &Path, scenario: Redelivery) -> Result {
    let (mode, marker) = match scenario {
        Redelivery::Invalidate => ("invalidate", b'X'),
        Redelivery::Partial => ("partial", b'W'),
        Redelivery::Stage => ("stage", b'Y'),
        Redelivery::Rename => ("rename", b'Z'),
    };
    let source_temp = private_root()?;
    let source = fs::canonicalize(source_temp.path())?;
    fs::write(source.join("input"), BUILD_INPUT)?;
    let root_temp = private_root()?;
    let root = fs::canonicalize(root_temp.path())?;
    let mut owner = start_build_owner(binary, &root)?;
    let (id, finish) = submit(&mut owner, &root, &source)?;
    ticket_reply(&mut owner, &root, "Finish", &id, &finish, "committed")?;
    reconnect(binary, &root, &source, &id, "Deliver", "delivered")?;
    delivered_files(&root, &id, BUILD_INPUT)?;
    let (same, old_ticket) = submit(&mut owner, &root, &source)?;
    assert_eq!(same, id);
    owner.crash()?;
    let product = delivery_record(&root, &id, true)?;

    let result = root.join(format!("result-{id}"));
    let stage = root.join(format!("stage-{id}"));
    let held = root.join("held");
    fs::rename(&result, &held)?;
    interrupt_build(binary, &root, &source, &id, "Deliver", mode, marker)?;
    assert_eq!(delivery_record(&root, &id, false)?, product);
    match scenario {
        Redelivery::Invalidate => {
            assert!(!result.try_exists()? && !stage.try_exists()?);
            // Restoring the identical directory exposes a stale receipt
            // that absence alone would hide from the recovering owner.
            fs::rename(&held, &result)?;
        }
        Redelivery::Partial => {
            assert!(!result.try_exists()?);
            assert_eq!(fs::read(stage.join("out/a"))?, BUILD_INPUT);
            assert!(!stage.join("out/b").try_exists()?);
        }
        Redelivery::Stage => {
            assert!(!result.try_exists()?);
            verify_tree(&stage, BUILD_INPUT)?;
        }
        Redelivery::Rename => {
            assert!(!stage.try_exists()?);
            verify_tree(&result, BUILD_INPUT)?;
        }
    }

    let stamp = || -> io::Result<_> {
        Ok([
            fs::metadata(result.join("out/a"))?.modified()?,
            fs::metadata(result.join("out/b"))?.modified()?,
        ])
    };
    let before = if result.try_exists()? {
        Some(stamp()?)
    } else {
        None
    };
    let mut recovered = start_build_owner(binary, &root)?;
    ticket_reply(&mut recovered, &root, "Deliver", &id, &old_ticket, "stale")?;
    resume_reply(&mut recovered, &root, &id, "indeterminate")?;
    reconnect(binary, &root, &source, &id, "Finish", "committed")?;
    if let Some(prior) = before {
        reconnect(binary, &root, &source, &id, "Deliver", "indeterminate")?;
        assert_eq!(stamp()?, prior);
    } else {
        assert!(!result.try_exists()?);
        assert_eq!(fs::read(stage.join("out/a"))?, BUILD_INPUT);
        assert_eq!(
            stage.join("out/b").try_exists()?,
            matches!(scenario, Redelivery::Stage)
        );
        reconnect(binary, &root, &source, &id, "Deliver", "delivered")?;
        resume_reply(&mut recovered, &root, &id, "delivered")?;
        assert!(!stage.try_exists()?);
    }
    delivered_files(&root, &id, BUILD_INPUT)
}

// Two byte-identical submissions arrive together while an incomplete peer
// stays open. Each complete submission must get its own ticket, and the
// incomplete peer only gets a fresh ticket after it completes its frame.
fn build_concurrent_clients(binary: &Path) -> Result {
    let source_temp = private_root()?;
    let source = fs::canonicalize(source_temp.path())?;
    fs::write(source.join("input"), BUILD_INPUT)?;
    let root_temp = private_root()?;
    let root = fs::canonicalize(root_temp.path())?;
    let first = Probe::spawn(binary, &root, "queued")?;
    let second = Probe::spawn(binary, &root, "queued")?;
    let mut owner = elect(first, second)?;
    owner.marker(b'L')?;
    check_owner(&root)?;
    owner.marker(b'Q')?;
    let frame = submit_frame(&source)?;
    let (head, tail) = frame.as_bytes().split_at(frame.len() / 2);
    let mut partial = UnixStream::connect(root.join(COORDINATOR_SOCKET))?;
    partial.set_read_timeout(Some(WAIT))?;
    partial.set_write_timeout(Some(WAIT))?;
    partial.write_all(head)?;
    let mut left = request(&mut owner, &root, &frame)?;
    let mut right = request(&mut owner, &root, &frame)?;
    owner.proceed()?;
    let (id, first_nonce) = read_ticket(&mut left)?;
    let (second_id, second_nonce) = read_ticket(&mut right)?;
    assert_eq!(second_id, id);
    assert_ne!(second_nonce, first_nonce);
    partial.write_all(tail)?;
    partial.write_all(b"\n")?;
    partial.shutdown(Shutdown::Write)?;
    let (third_id, third_nonce) = read_ticket(&mut partial)?;
    assert_eq!(third_id, id);
    assert_ne!(third_nonce, first_nonce);
    assert_ne!(third_nonce, second_nonce);
    let mut cancel = request(
        &mut owner,
        &root,
        &ticket_frame("Cancel", &id, &third_nonce),
    )?;
    let mut finish = request(
        &mut owner,
        &root,
        &ticket_frame("Finish", &id, &third_nonce),
    )?;
    let cancel_reply = read_reply(&mut cancel, 32)?;
    let finish_reply = read_reply(&mut finish, 32)?;
    let committed = match (cancel_reply.as_str(), finish_reply.as_str()) {
        ("cancelled", "stale") => false,
        ("stale", "committed") => true,
        other => return Err(format!("unexpected cancel/finish race {other:?}").into()),
    };
    owner.crash()?;
    owner = start_build_owner(binary, &root)?;
    let result = root.join(format!("result-{id}"));
    assert!(!result.try_exists()?);
    if committed {
        resume_reply(&mut owner, &root, &id, "indeterminate")?;
        reconnect(binary, &root, &source, &id, "Deliver", "delivered")?;
        delivered_files(&root, &id, BUILD_INPUT)?;
        resume_reply(&mut owner, &root, &id, "delivered")?;
    } else {
        resume_reply(&mut owner, &root, &id, "cancelled")?;
        reconnect(binary, &root, &source, &id, "Deliver", "cancelled")?;
        assert!(!result.try_exists()?);
    }
    Ok(())
}

fn build_controller(binary: &Path) -> Result {
    build_frame_limit(binary)?;
    let source_temp = private_root()?;
    let source = fs::canonicalize(source_temp.path())?;
    fs::write(source.join("input"), BUILD_INPUT)?;
    let root_temp = private_root()?;
    let root = fs::canonicalize(root_temp.path())?;
    let mut owner = start_build_owner(binary, &root)?;
    let id = build_ticket_lifecycle(&mut owner, binary, &root, &source)?;
    owner.crash()?;
    owner = Probe::spawn(binary, &root, "pressure")?;
    owner.marker(b'L')?;
    let log = root.join("store/journal.db-log");
    assert!(fs::metadata(&log)?.len() > 0);
    resume_reply(&mut owner, &root, &id, "delivered")?;
    assert_eq!(fs::metadata(&log)?.len(), 0);
    restart_build_owner(&mut owner, binary, &root)?;
    resume_reply(&mut owner, &root, &id, "delivered")?;
    build_recovery_checks(&mut owner, binary, &root, &source, &id)?;

    fs::write(source.join("input"), BUILD_EDITED)?;
    let (edited, ticket) = submit(&mut owner, &root, &source)?;
    assert_ne!(edited, id, "an edited source kept the old job id");
    restart_build_owner(&mut owner, binary, &root)?;
    ticket_reply(&mut owner, &root, "Cancel", &edited, &ticket, "stale")?;
    lose_build_reply(&mut owner, binary, &root, &source, &edited, "Cancel")?;
    reconnect(binary, &root, &source, &edited, "Cancel", "cancelled")?;
    reconnect(binary, &root, &source, &edited, "Deliver", "cancelled")?;
    resume_reply(&mut owner, &root, &edited, "cancelled")?;
    assert!(!root.join(format!("result-{edited}")).try_exists()?);
    drop(owner);

    build_independent_check(binary, &id)?;
    for scenario in [
        Redelivery::Invalidate,
        Redelivery::Partial,
        Redelivery::Stage,
        Redelivery::Rename,
    ] {
        interrupted_redelivery(binary, scenario)?;
    }
    build_concurrent_clients(binary)?;
    Ok(())
}

#[test]
#[ignore = "requires the Isomer self-build and Blood compiler"]
fn blood_owner_probe_survives_owner_loss() -> Result {
    match env::var(PROBE_ROLE) {
        Ok(role) => return serve_client(&role),
        Err(env::VarError::NotPresent) => {}
        Err(env::VarError::NotUnicode(_)) => return Err("unexpected client role".into()),
    }
    let workspace = tempfile::tempdir()?;
    let binary = probe_binary(workspace.path())?;
    build_controller(&binary).map_err(|e| format!("build controller: {e}"))?;
    for &point in b"ICNY" {
        interrupt_creation(&binary, point)
            .map_err(|e| format!("creation at {}: {e}", char::from(point)))?;
    }
    reject_future_format(&binary)?;
    for scenario in [Scenario::Publication, Scenario::Cancellation] {
        for winner in [1u8, 2] {
            for stop in PROBE_BARRIERS
                .into_iter()
                .map(Stop::Kill)
                .chain([Stop::Exit, Stop::Restore])
            {
                exercise(&binary, scenario, winner, stop).map_err(|e| {
                    format!(
                        "owner probe {} {stop:?}, winner {winner}: {e}",
                        scenario.label()
                    )
                })?;
            }
        }
    }
    Ok(())
}

fn owner_request(binary: &Path, root: &Path, request: &str) -> Result<String> {
    let output = Command::new(binary)
        .args(["owner-request"])
        .arg(root)
        .arg(request)
        .stdin(Stdio::null())
        .output()?;
    assert!(
        output.status.success(),
        "owner-request failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    Ok(String::from_utf8(output.stdout)?.trim_end().to_owned())
}

fn json_field<'a>(reply: &'a str, key: &str) -> Result<&'a str> {
    let prefix = format!("\"{key}\":");
    let start = reply
        .find(&prefix)
        .ok_or_else(|| format!("missing {key} in {reply}"))?
        + prefix.len();
    let rest = &reply[start..];
    let end = rest
        .find([',', '}'])
        .ok_or_else(|| format!("unterminated {key} in {reply}"))?;
    Ok(rest[..end].trim_matches('"'))
}

fn wait_for_owner_socket(root: &Path) -> Result {
    let socket = root.join(COORDINATOR_SOCKET);
    let start = Instant::now();
    while start.elapsed() < WAIT {
        if socket.try_exists()? {
            return Ok(());
        }
        thread::sleep(Duration::from_millis(5));
    }
    Err("coordinator socket did not appear".into())
}

#[test]
#[ignore = "requires built libisomer_turso.a and blood on PATH"]
fn production_owner_survives_owner_loss() -> Result {
    let workspace = tempfile::tempdir()?;
    let binary = production_binary(workspace.path())?;
    let temp = private_root()?;
    let root = fs::canonicalize(temp.path())?;
    let base_dir = tempfile::tempdir()?;
    let base = fs::canonicalize(base_dir.path())?;
    let base_str = base.to_str().ok_or("non-utf8 base path")?;
    let proposal = r#"{"platforms":{"execution":"MacOSARM64","target":"MacOSARM64"},"instructions":[{"Text":{"content":"owner-loss-payload"}},{"Tree":{"names":["out.txt"]}},{"Materialize":{"destination":"dist"}}],"expected":"Receipt"}"#;
    let mut owner = Command::new(&binary)
        .args(["serve-idle"])
        .arg(&root)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    wait_for_owner_socket(&root)?;
    let status = owner_request(&binary, &root, r#"{"Status":{}}"#)?;
    assert_eq!(json_field(&status, "gate_state")?, "open", "{status}");
    let first_epoch = json_field(&status, "epoch")?;
    assert!(
        canonical_hex64(first_epoch),
        "owner epoch is not lowercase hex64: {first_epoch}"
    );
    let submit_req = format!(
        r#"{{"Submit":{{"request_id":"loss-sub","base":"{base_str}","proposal":{proposal}}}}}"#
    );
    let ticket = owner_request(&binary, &root, &submit_req)?;
    let (id, nonce) = ticket
        .split_once('/')
        .ok_or_else(|| format!("expected id/nonce ticket, got {ticket}"))?;
    assert!(canonical_hex64(id) && canonical_hex64(nonce));
    assert_eq!(
        owner_request(
            &binary,
            &root,
            &format!(r#"{{"Finish":{{"request_id":"loss-fin","id":"{id}","nonce":"{nonce}"}}}}"#),
        )?,
        "committed"
    );
    owner.kill()?;
    assert_eq!(owner.wait()?.signal(), Some(9));
    let restarted = owner_request(&binary, &root, r#"{"Status":{}}"#)?;
    assert_eq!(json_field(&restarted, "gate_state")?, "open", "{restarted}");
    let next_epoch = json_field(&restarted, "epoch")?;
    assert_ne!(next_epoch, first_epoch, "restart reused the owner epoch");
    assert!(
        canonical_hex64(next_epoch),
        "restarted owner epoch is not lowercase hex64: {next_epoch}"
    );
    // Idempotent replay of the pre-crash Submit returns the exact ticket; a different proposal mismatches.
    assert_eq!(owner_request(&binary, &root, &submit_req)?, ticket);
    let altered = format!(
        r#"{{"Submit":{{"request_id":"loss-sub","base":"{base_str}","proposal":{{"platforms":{{"execution":"MacOSARM64","target":"MacOSARM64"}},"instructions":[{{"Text":{{"content":"different"}}}},{{"Tree":{{"names":["out.txt"]}}}},{{"Materialize":{{"destination":"dist"}}}}],"expected":"Receipt"}}}}}}"#
    );
    assert_eq!(owner_request(&binary, &root, &altered)?, "mismatch");
    let renewed = owner_request(
        &binary,
        &root,
        &format!(
            r#"{{"Renew":{{"request_id":"loss-ren","id":"{id}","base":"{base_str}","proposal":{proposal}}}}}"#
        ),
    )?;
    let (rid, rnonce) = renewed
        .split_once('/')
        .ok_or_else(|| format!("expected renewed id/nonce, got {renewed}"))?;
    assert_eq!(rid, id);
    assert_ne!(rnonce, nonce);
    assert_eq!(
        owner_request(
            &binary,
            &root,
            &format!(r#"{{"Deliver":{{"request_id":"loss-del","id":"{id}","nonce":"{rnonce}"}}}}"#),
        )?,
        "delivered"
    );
    assert_eq!(
        fs::read_to_string(root.join(format!("result-{id}/dist/out.txt")))?,
        "owner-loss-payload"
    );
    assert_eq!(
        owner_request(&binary, &root, &format!(r#"{{"Resume":{{"id":"{id}"}}}}"#))?,
        "delivered"
    );
    Ok(())
}

#[test]
#[ignore = "requires built libisomer_turso.a and blood on PATH"]
fn production_owner_recovers_build_lifecycle_across_sigkill() -> Result {
    let workspace = tempfile::tempdir()?;
    let binary = production_binary(workspace.path())?;
    let temp = private_root()?;
    let root = fs::canonicalize(temp.path())?;
    let base_dir = tempfile::tempdir()?;
    let base = fs::canonicalize(base_dir.path())?;
    let base_str = base.to_str().ok_or("non-utf8 base path")?;
    let proposal = r#"{"platforms":{"execution":"MacOSARM64","target":"MacOSARM64"},"instructions":[{"Text":{"content":"sigkill-payload"}},{"Tree":{"names":["out.txt"]}},{"Materialize":{"destination":"dist"}}],"expected":"Receipt"}"#;

    let mut owner = Command::new(&binary)
        .args(["serve-idle"])
        .arg(&root)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    wait_for_owner_socket(&root)?;
    let epoch1 =
        json_field(&owner_request(&binary, &root, r#"{"Status":{}}"#)?, "epoch")?.to_string();

    // Submit -> Cancel -> SIGKILL -> fresh Submit -> Finish -> SIGKILL -> Renew -> Deliver.
    let sub1 = owner_request(
        &binary,
        &root,
        &format!(
            r#"{{"Submit":{{"request_id":"sk-sub-1","base":"{base_str}","proposal":{proposal}}}}}"#
        ),
    )?;
    let (id, nonce1) = sub1.split_once('/').ok_or("expected id/nonce ticket")?;
    let cancelled = owner_request(
        &binary,
        &root,
        &format!(r#"{{"Cancel":{{"request_id":"sk-can-1","id":"{id}","nonce":"{nonce1}"}}}}"#),
    )?;
    assert_eq!(cancelled, "cancelled");

    owner.kill()?;
    assert_eq!(owner.wait()?.signal(), Some(9));

    let mut owner2 = Command::new(&binary)
        .args(["serve-idle"])
        .arg(&root)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    wait_for_owner_socket(&root)?;
    let epoch2 =
        json_field(&owner_request(&binary, &root, r#"{"Status":{}}"#)?, "epoch")?.to_string();
    assert_ne!(epoch2, epoch1);

    let sub2 = owner_request(
        &binary,
        &root,
        &format!(
            r#"{{"Submit":{{"request_id":"sk-sub-2","base":"{base_str}","proposal":{proposal}}}}}"#
        ),
    )?;
    let (id2, nonce2) = sub2.split_once('/').ok_or("expected id/nonce ticket")?;
    assert_eq!(id2, id);
    let finished = owner_request(
        &binary,
        &root,
        &format!(r#"{{"Finish":{{"request_id":"sk-fin-2","id":"{id2}","nonce":"{nonce2}"}}}}"#),
    )?;
    assert_eq!(finished, "committed");

    owner2.kill()?;
    assert_eq!(owner2.wait()?.signal(), Some(9));

    let epoch3 =
        json_field(&owner_request(&binary, &root, r#"{"Status":{}}"#)?, "epoch")?.to_string();
    assert_ne!(epoch3, epoch2);
    assert_ne!(epoch3, epoch1);

    // Verify result after second SIGKILL: Renew + Deliver succeeds and writes payload.
    let renewed = owner_request(
        &binary,
        &root,
        &format!(
            r#"{{"Renew":{{"request_id":"sk-ren-2","id":"{id2}","base":"{base_str}","proposal":{proposal}}}}}"#
        ),
    )?;
    let (id3, nonce3) = renewed.split_once('/').ok_or("expected renewed ticket")?;
    assert_eq!(id3, id);
    let delivered = owner_request(
        &binary,
        &root,
        &format!(r#"{{"Deliver":{{"request_id":"sk-del-2","id":"{id3}","nonce":"{nonce3}"}}}}"#),
    )?;
    assert_eq!(delivered, "delivered");
    let content = fs::read_to_string(root.join(format!("result-{id3}/dist/out.txt")))?;
    assert_eq!(content, "sigkill-payload");
    assert_eq!(
        owner_request(&binary, &root, &format!(r#"{{"Resume":{{"id":"{id3}"}}}}"#))?,
        "delivered"
    );
    Ok(())
}
