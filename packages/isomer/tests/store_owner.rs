//! Exercise the pinned Turso core in one disposable owner process. Two local
//! clients drive overlapping publications before a hard kill and a fresh open.
//! The fixed interleaving belongs to this test, never to the production adapter.

#![cfg(unix)]

use std::{
    env, fs,
    io::{self, BufRead, BufReader, Read, Write},
    os::unix::{
        fs::{FileTypeExt, PermissionsExt},
        net::{UnixListener, UnixStream},
        process::ExitStatusExt,
    },
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Arc, OnceLock},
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
const COORDINATOR_SOCKET: &str = "coordinator.sock";
const RECOVERY_SOCKET: &str = "recovery.sock";
const FIXTURE_DIR: &str = "ISOMER_OWNER_FIXTURE_DIR";
const BEFORE_COMMIT: u8 = b'B';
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

// Blood 0.0.30 grants the full host only to the declared package entry and
// rejects cache directories inside the workspace checkout. Keep the Blood
// workspace in a child directory (`workspace`) while placing the compiler
// store and cache in sibling paths under `root`.
fn blood(workspace: &Path, root: &Path, store: &str) -> Command {
    let store_dir = root.join(store);
    let mut command = Command::new("blood");
    let _ = command
        .current_dir(workspace)
        .env("BLOOD_CACHE_DIR", store_dir.join("cache"))
        .env("BLOOD_NO_VERDICT_CACHE", "1")
        .env("BLOOD_OBJ_CACHE", "0")
        .arg("--db")
        .arg(&store_dir);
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
// isolated workspace.
fn production_binary(root: &Path) -> Result<PathBuf> {
    let workspace = root.join("workspace");
    fs::create_dir_all(&workspace)?;
    isolate_workspace(&workspace)?;
    let binary = root.join("owner");
    let status = blood(&workspace, root, "compiler")
        .args(["build", "isomer.main", "-o"])
        .arg(&binary)
        .status()?;
    assert!(status.success(), "production build failed: {status}");
    Ok(binary)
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

fn private_root() -> Result<tempfile::TempDir> {
    let dir = tempfile::tempdir_in("/tmp")?;
    fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o700))?;
    Ok(dir)
}

fn canonical_hex64(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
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
    let _ = fs::remove_file(root.join(COORDINATOR_SOCKET));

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

fn copy_store_files(src: &Path, dst: &Path) -> Result {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        if entry.file_type()?.is_file() {
            let _ = fs::copy(entry.path(), dst.join(entry.file_name()))?;
        }
    }
    Ok(())
}

fn verify_future_format_refused(binary: &Path, root: &Path) -> Result {
    let db = database(&root.join("store").join("owner.db"))?;
    let conn = connect(&db)?;
    conn.execute("BEGIN CONCURRENT")?;
    conn.execute("UPDATE format SET version = x'63' WHERE id = x'01'")?;
    conn.execute("COMMIT")?;
    drop(conn);
    drop(db);
    assert_eq!(
        owner_request(binary, root, r#"{"Status":{}}"#)?,
        "storage",
        "production owner must refuse future OWNER_FORMAT version with storage"
    );
    Ok(())
}

fn spawn_idle_owner(binary: &Path, root: &Path) -> Result<Child> {
    let child = Command::new(binary)
        .args(["serve-idle"])
        .arg(root)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    wait_for_owner_socket(root)?;
    Ok(child)
}

#[test]
#[ignore = "requires built libisomer_turso.a and blood on PATH"]
fn production_owner_rejects_future_format_and_backup_restore() -> Result {
    let workspace = tempfile::tempdir()?;
    let binary = production_binary(workspace.path())?;
    let temp = private_root()?;
    let root = fs::canonicalize(temp.path())?;
    let base_dir = tempfile::tempdir()?;
    let base = fs::canonicalize(base_dir.path())?;
    let base_str = base.to_str().ok_or("non-utf8 base path")?;
    let proposal = r#"{"platforms":{"execution":"MacOSARM64","target":"MacOSARM64"},"instructions":[{"Text":{"content":"restore-payload"}},{"Tree":{"names":["out.txt"]}},{"Materialize":{"destination":"dist"}}],"expected":"Receipt"}"#;

    let mut owner = spawn_idle_owner(&binary, &root)?;
    let ticket = owner_request(
        &binary,
        &root,
        &format!(
            r#"{{"Submit":{{"request_id":"br-sub","base":"{base_str}","proposal":{proposal}}}}}"#
        ),
    )?;
    let (id, nonce) = ticket.split_once('/').ok_or("expected id/nonce ticket")?;
    assert_eq!(
        owner_request(
            &binary,
            &root,
            &format!(r#"{{"Finish":{{"request_id":"br-fin","id":"{id}","nonce":"{nonce}"}}}}"#),
        )?,
        "committed"
    );

    // Advance through Renew BEFORE snapshotting store/ so the backup contains
    // the renewed request history, then advance through acknowledged Deliver
    // before killing and rolling store/ backward.
    let ren = owner_request(
        &binary,
        &root,
        &format!(
            r#"{{"Renew":{{"request_id":"br-ren","id":"{id}","base":"{base_str}","proposal":{proposal}}}}}"#
        ),
    )?;
    let (_, dnonce) = ren.split_once('/').ok_or("expected renewed id/nonce")?;
    let backup = root.join("store-backup");
    copy_store_files(&root.join("store"), &backup)?;
    assert_eq!(
        owner_request(
            &binary,
            &root,
            &format!(r#"{{"Deliver":{{"request_id":"br-del","id":"{id}","nonce":"{dnonce}"}}}}"#),
        )?,
        "delivered"
    );
    let result_file = root.join(format!("result-{id}/dist/out.txt"));
    let mtime_before = fs::metadata(&result_file)?.modified()?;

    owner.kill()?;
    assert_eq!(owner.wait()?.signal(), Some(9));
    let _ = fs::remove_file(root.join(COORDINATOR_SOCKET));
    fs::remove_dir_all(root.join("store"))?;
    fs::rename(&backup, root.join("store"))?;
    fs::set_permissions(root.join("store"), fs::Permissions::from_mode(0o700))?;

    // Start a fresh owner over the rolled-back pre-Deliver backup while result-$id
    // still exists on disk: the old ticket is stale; Resume and fresh Deliver both
    // return indeterminate; the surviving result file remains untouched.
    let mut owner2 = spawn_idle_owner(&binary, &root)?;
    assert_eq!(
        owner_request(
            &binary,
            &root,
            &format!(
                r#"{{"Deliver":{{"request_id":"br-del-old","id":"{id}","nonce":"{dnonce}"}}}}"#
            ),
        )?,
        "stale"
    );
    assert_eq!(
        owner_request(&binary, &root, &format!(r#"{{"Resume":{{"id":"{id}"}}}}"#))?,
        "indeterminate"
    );
    let ren2 = owner_request(
        &binary,
        &root,
        &format!(
            r#"{{"Renew":{{"request_id":"br-ren2","id":"{id}","base":"{base_str}","proposal":{proposal}}}}}"#
        ),
    )?;
    let (_, dnonce2) = ren2.split_once('/').ok_or("expected renewed id/nonce")?;
    assert_eq!(
        owner_request(
            &binary,
            &root,
            &format!(r#"{{"Deliver":{{"request_id":"br-del2","id":"{id}","nonce":"{dnonce2}"}}}}"#),
        )?,
        "indeterminate"
    );
    assert_eq!(fs::read_to_string(&result_file)?, "restore-payload");
    assert_eq!(fs::metadata(&result_file)?.modified()?, mtime_before);
    owner2.kill()?;
    assert_eq!(owner2.wait()?.signal(), Some(9));
    let _ = fs::remove_file(root.join(COORDINATOR_SOCKET));

    verify_future_format_refused(&binary, &root)
}

fn crash_binary(root: &Path) -> Result<PathBuf> {
    let package = Path::new(env!("CARGO_MANIFEST_DIR"));
    let workspace = root.join("workspace");
    fs::create_dir_all(&workspace)?;
    isolate_workspace(&workspace)?;
    let _ = fs::copy(
        package.join("tests/owner_crash_entry.blood"),
        workspace.join("isomer/src/main.blood"),
    )?;
    let binary = root.join("owner-crash");
    let status = blood(&workspace, root, "compiler")
        .args(["build", "isomer.main", "-o"])
        .arg(&binary)
        .status()?;
    assert!(status.success(), "crash entry build failed: {status}");
    Ok(binary)
}

fn spawn_and_sigkill_at_hit(binary: &Path, args: &[&str]) -> Result<Option<(String, String)>> {
    let mut child = Command::new(binary)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()?;
    let stdout = child
        .stdout
        .take()
        .ok_or("crash child stdout unavailable")?;
    let (tx, rx) = std::sync::mpsc::channel::<io::Result<String>>();
    let _reader = thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        loop {
            let mut line = String::new();
            match reader.read_line(&mut line) {
                Ok(0) => break,
                Ok(_) => {
                    if tx.send(Ok(line)).is_err() {
                        break;
                    }
                }
                Err(err) => {
                    let _ = tx.send(Err(err));
                    break;
                }
            }
        }
    });
    let deadline = Instant::now() + WAIT;
    let mut ticket = None;
    loop {
        let remaining = deadline
            .checked_duration_since(Instant::now())
            .unwrap_or_default();
        let line = match rx.recv_timeout(remaining) {
            Ok(Ok(line)) => line,
            Ok(Err(err)) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(err.into());
            }
            Err(_) => {
                let _ = child.kill();
                let status = child.wait()?;
                return Err(format!("crash child timed out or exited before HIT: {status}").into());
            }
        };
        let trimmed = line.trim_end();
        if let Some(rest) = trimmed.strip_prefix("TICKET=") {
            let (id, nonce) = rest.split_once('/').ok_or("malformed TICKET line")?;
            ticket = Some((id.to_owned(), nonce.to_owned()));
        } else if trimmed == "HIT" {
            child.kill()?;
            let status = child.wait()?;
            assert_eq!(status.signal(), Some(9), "expected SIGKILL, got {status}");
            return Ok(ticket);
        }
    }
}

fn verify_creation_sigkill(prod: &Path, crash: &Path, phase: &str) -> Result {
    let temp = private_root()?;
    let root = fs::canonicalize(temp.path())?;
    let root_str = root.to_str().ok_or("non-utf8 root")?;
    let _ = spawn_and_sigkill_at_hit(crash, &["create", root_str, phase])?;
    if matches!(phase, "SeedPreCommit" | "SeedSynced") {
        assert!(root.join("owner-staging/owner.db").try_exists()?);
        assert!(!root.join("store").try_exists()?);
        assert_eq!(
            owner_request(prod, &root, r#"{"Status":{}}"#)?,
            "storage",
            "production owner must refuse init over interrupted owner-staging ({phase})"
        );
        assert!(root.join("owner-staging/owner.db").try_exists()?);
    } else {
        assert!(root.join("store/owner.db").try_exists()?);
        assert!(!root.join("owner-staging").try_exists()?);
        let status = owner_request(prod, &root, r#"{"Status":{}}"#)?;
        assert_eq!(json_field(&status, "gate_state")?, "open", "{status}");
    }
    Ok(())
}

fn verify_redelivery_sigkill(prod: &Path, crash: &Path, phase: &str) -> Result {
    let temp = private_root()?;
    let root = fs::canonicalize(temp.path())?;
    let base_dir = tempfile::tempdir()?;
    let base = fs::canonicalize(base_dir.path())?;
    let prod_str = prod.to_str().ok_or("non-utf8 prod path")?;
    let root_str = root.to_str().ok_or("non-utf8 root")?;
    let base_str = base.to_str().ok_or("non-utf8 base")?;
    let (id, dnonce) =
        spawn_and_sigkill_at_hit(crash, &["redeliver", prod_str, root_str, base_str, phase])?
            .ok_or("redeliver child did not emit TICKET")?;
    let proposal = r#"{"platforms":{"execution":"MacOSARM64","target":"MacOSARM64"},"instructions":[{"Text":{"content":"barrier-a"}},{"Text":{"content":"barrier-b"}},{"Tree":{"names":["a.txt","b.txt"]}},{"Materialize":{"destination":"dist"}}],"expected":"Receipt"}"#;

    if phase == "Invalidate" {
        fs::rename(root.join("held"), root.join(format!("result-{id}")))?;
    } else if phase == "FileWritten" {
        assert_eq!(
            fs::read_to_string(root.join(format!("stage-{id}/dist/a.txt")))?,
            "barrier-a"
        );
        assert!(!root.join(format!("stage-{id}/dist/b.txt")).try_exists()?);
    } else if phase == "Staged" {
        assert_eq!(
            fs::read_to_string(root.join(format!("stage-{id}/dist/a.txt")))?,
            "barrier-a"
        );
        assert_eq!(
            fs::read_to_string(root.join(format!("stage-{id}/dist/b.txt")))?,
            "barrier-b"
        );
    } else if phase == "Rename" {
        assert!(!root.join(format!("stage-{id}")).try_exists()?);
        assert_eq!(
            fs::read_to_string(root.join(format!("result-{id}/dist/a.txt")))?,
            "barrier-a"
        );
    }

    let replay = owner_request(
        prod,
        &root,
        &format!(r#"{{"Deliver":{{"request_id":"del-crash","id":"{id}","nonce":"{dnonce}"}}}}"#),
    )?;
    if phase == "Complete" {
        assert_eq!(replay, "delivered");
        assert_eq!(
            owner_request(prod, &root, &format!(r#"{{"Resume":{{"id":"{id}"}}}}"#))?,
            "delivered"
        );
    } else {
        assert_eq!(replay, "indeterminate");
        assert!(!root.join(format!("stage-{id}")).try_exists()?);
        let renewed = owner_request(
            prod,
            &root,
            &format!(
                r#"{{"Renew":{{"request_id":"ren2","id":"{id}","base":"{base_str}","proposal":{proposal}}}}}"#
            ),
        )?;
        let (_, rnonce) = renewed.split_once('/').ok_or("expected renewed id/nonce")?;
        let retry = owner_request(
            prod,
            &root,
            &format!(
                r#"{{"Deliver":{{"request_id":"del-retry","id":"{id}","nonce":"{rnonce}"}}}}"#
            ),
        )?;
        if matches!(phase, "FileWritten" | "Staged") {
            assert_eq!(retry, "delivered");
            assert_eq!(
                fs::read_to_string(root.join(format!("result-{id}/dist/b.txt")))?,
                "barrier-b"
            );
        } else {
            assert_eq!(retry, "indeterminate");
        }
    }
    Ok(())
}

#[test]
#[ignore = "requires built libisomer_turso.a and blood on PATH"]
fn production_owner_real_sigkill_crash_barriers() -> Result {
    let prod_ws = tempfile::tempdir()?;
    let prod = production_binary(prod_ws.path())?;
    let crash_ws = tempfile::tempdir()?;
    let crash = crash_binary(crash_ws.path())?;
    for phase in ["SeedPreCommit", "SeedSynced", "Published", "RootSynced"] {
        verify_creation_sigkill(&prod, &crash, phase)
            .map_err(|e| format!("creation SIGKILL at {phase}: {e}"))?;
    }
    for phase in ["Invalidate", "FileWritten", "Staged", "Rename", "Complete"] {
        verify_redelivery_sigkill(&prod, &crash, phase)
            .map_err(|e| format!("redelivery SIGKILL at {phase}: {e}"))?;
    }
    Ok(())
}
