//! Expose pinned Turso core transactions to the generated Blood MVCC service.
//! The owner holds the private root lock from open through close and supplies
//! all SQL. Only setup, parameter binding, error classification and lifetime
//! management live here.
//! An unexpected panic terminates the owner at the C boundary. A client that
//! lost its reply must reconcile before retrying.
use std::{
    ffi::CStr,
    fs,
    io::Read as _,
    mem::offset_of,
    num::NonZeroUsize,
    os::unix::fs::MetadataExt as _,
    path::Path,
    ptr,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
};
#[cfg(target_vendor = "apple")]
use turso_core::{
    Buffer, Clock, Completion, File, MemoryIO, MonotonicInstant, OpenFlags, WallClockInstant,
    io::{FileId, FileSyncType, SharedWalLockKind, SharedWalMappedRegion},
};
use turso_core::{
    ConnectOpts, Connection, Database, Dialect, IO, LimboError, OpenOptions, PlatformIO,
    SessionRole, Statement, SyncMode, Value, ast,
    mvcc::persistent_storage::logical_log::LOG_HDR_SIZE,
    storage::sqlite3_ondisk::{DatabaseHeader, Version},
};
use turso_sqlite::SqliteDialect;

/// Typed outcome of a bridge call. Blood generates constants from these names.
#[repr(u32)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum MVCCStatus {
    OK = 0,
    WriteConflict = 1,
    BusySnapshot = 2,
    Busy = 3,
    Constraint = 4,
    Invalid = 5,
    Fatal = 6,
    SchemaConflict = 7,
    Conflict = 8,
    Missing = 9,
    Locked = 10,
}

// Drop the core resource before releasing the directory lock. Every writer
// holds a share so even an early database close cannot admit another open.
struct Handle<T> {
    core: Arc<T>,
    root: Arc<fs::File>,
    poisoned: Arc<AtomicBool>,
}

impl<T> Handle<T> {
    fn is_poisoned(&self) -> bool {
        self.poisoned.load(Ordering::Acquire)
    }

    fn poison(&self) {
        self.poisoned.store(true, Ordering::Release);
    }
}

type DatabaseHandle = Handle<Database>;
type ConnectionHandle = Handle<Connection>;

/// Classify every pinned core error by type. No message text is inspected.
impl From<LimboError> for MVCCStatus {
    fn from(error: LimboError) -> Self {
        match error {
            LimboError::WriteWriteConflict => Self::WriteConflict,
            LimboError::LockingError(_) => Self::Locked,
            LimboError::BusySnapshot => Self::BusySnapshot,
            LimboError::Busy | LimboError::TableLocked => Self::Busy,
            LimboError::Constraint(_)
            | LimboError::ConstraintViolation(_)
            | LimboError::ForeignKeyConstraint(_)
            | LimboError::InvalidTextRepresentation(_)
            | LimboError::NumberOutOfRange(_)
            | LimboError::DivisionByZero
            | LimboError::Raise(..) => Self::Constraint,
            LimboError::SchemaConflict | LimboError::SchemaUpdated => Self::SchemaConflict,
            LimboError::Conflict(_)
            | LimboError::CommitDependencyAborted
            | LimboError::TxTerminated => Self::Conflict,
            LimboError::ParseError(_)
            | LimboError::LexerError(_)
            | LimboError::InvalidArgument(_)
            | LimboError::InvalidDate(_)
            | LimboError::DatetimeFieldOverflow(_)
            | LimboError::InvalidTime(_)
            | LimboError::InvalidModifier(_)
            | LimboError::InvalidFormatter(_)
            | LimboError::ConversionError(_)
            | LimboError::ParseIntError(_)
            | LimboError::ParseFloatError(_)
            | LimboError::UndefinedColumn(_)
            | LimboError::NotSupported(_)
            | LimboError::InvalidFunctionType { .. }
            | LimboError::NoActiveTransaction { .. }
            | LimboError::TransactionAlreadyActive
            | LimboError::PermissionDenied(_)
            | LimboError::DatatypeMismatch
            | LimboError::InvalidEnumLabel(_)
            | LimboError::InvalidColumnType
            | LimboError::InvalidBlobSize(_)
            | LimboError::NullValue
            | LimboError::TooBig
            | LimboError::IntegerOverflow
            | LimboError::SqlError(_)
            | LimboError::PlanningError(_)
            | LimboError::BlobHandleExpired
            | LimboError::UnsupportedEncoding(_)
            | LimboError::Dialect(_)
            | LimboError::DependentObjects(_)
            | LimboError::UndefinedObject { .. }
            | LimboError::WrongObjectType(_)
            | LimboError::ArrayShape(_)
            | LimboError::ArrayNullInput
            | LimboError::ArrayOperand(_)
            | LimboError::ArrayDimensionsUnsupported(_)
            | LimboError::ArrayTooManyDimensions { .. }
            | LimboError::MalformedArrayLiteral(_)
            | LimboError::ArraySizeTooLarge
            | LimboError::ArrayBoundTooLarge { .. }
            | LimboError::NoSuchTransactionID(_)
            | LimboError::Interrupt => Self::Invalid,
            // An unfinished statement on our own connection cannot be
            // resolved by waiting. Every statement is scoped to a call.
            LimboError::StatementsInProgress(_)
            | LimboError::Corrupt(_)
            | LimboError::NotADB
            | LimboError::InternalError(_)
            | LimboError::IoBackendUnavailable(_)
            | LimboError::CacheError(_)
            | LimboError::DatabaseFull
            | LimboError::SequenceExhausted { .. }
            | LimboError::EnvVarError(_)
            | LimboError::TxError(_)
            | LimboError::CompletionError(_)
            | LimboError::ExtensionError(_)
            | LimboError::RaiseIgnore
            | LimboError::ReadOnly
            | LimboError::Page1NotAlloc
            | LimboError::CheckpointFailed(_)
            | LimboError::OutOfMemory => Self::Fatal,
        }
    }
}

type Result<T> = std::result::Result<T, MVCCStatus>;

const BUFFER_LIMIT: usize = 65_536;

// Isomer's admission policy: request an explicit checkpoint once the logical
// log reaches this many bytes. Core automatic checkpoints stay disabled at -1.
const OWNER_CHECKPOINT_LIMIT: i64 = 4_120_000;

fn bounded(size: usize) -> bool {
    (1..=BUFFER_LIMIT).contains(&size)
}

fn slot(index: usize) -> Result<NonZeroUsize> {
    NonZeroUsize::new(index).ok_or(MVCCStatus::Fatal)
}

/// Copy one caller buffer into a bound BLOB parameter.
///
/// # Safety
/// When `size` is nonempty and at most `BUFFER_LIMIT`, `data` must be readable
/// for `size` bytes.
unsafe fn blob(data: *const u8, size: usize) -> Result<Value> {
    if data.is_null() || !bounded(size) {
        return Err(MVCCStatus::Invalid);
    }
    // SAFETY: The caller guarantees the bounded buffer is readable.
    let bytes = unsafe { std::slice::from_raw_parts(data, size) };
    Value::from_slice(bytes).map_err(|_| MVCCStatus::Fatal)
}

// Reject statements whose compilation changes connection or database state
// before core prepares or runs any statement in the caller's SQL.
fn validate_caller_sql(sql: &str, single: bool) -> Result<()> {
    let mut remaining = sql;
    let mut commands = 0usize;
    loop {
        let (cmd, end) = SqliteDialect.parse(remaining)?;
        let Some(cmd) = cmd else {
            break;
        };
        if end == 0 {
            return Err(MVCCStatus::Invalid);
        }
        let rest = remaining.get(end..).ok_or(MVCCStatus::Invalid)?;
        commands += 1;
        if single && commands > 1 {
            return Err(MVCCStatus::Invalid);
        }
        let stmt = match cmd {
            ast::Cmd::Stmt(stmt)
            | ast::Cmd::Explain(stmt)
            | ast::Cmd::ExplainQueryPlan { stmt, .. } => stmt,
        };
        if matches!(
            stmt,
            ast::Stmt::Pragma { .. }
                | ast::Stmt::Attach { .. }
                | ast::Stmt::Detach { .. }
                | ast::Stmt::Vacuum { .. }
        ) {
            return Err(MVCCStatus::Invalid);
        }
        remaining = rest;
    }
    if single && (commands != 1 || !remaining.is_empty()) {
        return Err(MVCCStatus::Invalid);
    }
    Ok(())
}

fn statement(conn: &ConnectionHandle, sql: &str, parameters: usize) -> Result<Statement> {
    validate_caller_sql(sql, true)?;
    let stmt = conn.core.prepare(sql)?;
    if stmt.tail_offset() != sql.len() || stmt.parameters_count() != parameters {
        return Err(MVCCStatus::Invalid);
    }
    // Turso counts up to the highest index. (?2, ?2) silently omits ?1.
    for index in 1..=parameters {
        if !stmt.parameters().is_indexed(slot(index)?) {
            return Err(MVCCStatus::Invalid);
        }
    }
    Ok(stmt)
}

fn poison_on_fatal<T>(conn: &ConnectionHandle, result: Result<T>) -> Result<T> {
    if matches!(result, Err(MVCCStatus::Fatal)) {
        conn.poison();
    }
    result
}

fn write(conn: &ConnectionHandle, sql: &str, key: Value, value: Value) -> Result<()> {
    if conn.is_poisoned() {
        return Err(MVCCStatus::Fatal);
    }
    poison_on_fatal(conn, write_inner(conn, sql, key, value))
}

fn write_inner(conn: &ConnectionHandle, sql: &str, key: Value, value: Value) -> Result<()> {
    let mut stmt = statement(conn, sql, 2)?;
    if stmt.get_program().is_readonly() || stmt.num_columns() != 0 {
        return Err(MVCCStatus::Invalid);
    }
    stmt.bind_at(slot(1)?, key)?;
    stmt.bind_at(slot(2)?, value)?;
    stmt.run_ignore_rows()?;
    Ok(())
}

const MAX_PARAMS: usize = 64;
const MAX_QUERY_CAPACITY: usize = 1_048_576;

fn decode_params(bytes: &[u8]) -> Result<Vec<Value>> {
    if bytes.len() < 4 {
        return Err(MVCCStatus::Invalid);
    }
    let count = usize::try_from(u32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]))
        .map_err(|_| MVCCStatus::Invalid)?;
    if count > MAX_PARAMS {
        return Err(MVCCStatus::Invalid);
    }
    let mut cursor = 4usize;
    let mut values = Vec::with_capacity(count);
    for _ in 0..count {
        let &tag = bytes.get(cursor).ok_or(MVCCStatus::Invalid)?;
        cursor += 1;
        let value = match tag {
            0 => Value::Null,
            1 => {
                let slice = bytes.get(cursor..cursor + 8).ok_or(MVCCStatus::Invalid)?;
                cursor += 8;
                let arr: [u8; 8] = slice.try_into().map_err(|_| MVCCStatus::Invalid)?;
                Value::from_i64(i64::from_be_bytes(arr))
            }
            2 | 3 => {
                let len_slice = bytes.get(cursor..cursor + 4).ok_or(MVCCStatus::Invalid)?;
                cursor += 4;
                let len_arr: [u8; 4] = len_slice.try_into().map_err(|_| MVCCStatus::Invalid)?;
                let len = usize::try_from(u32::from_be_bytes(len_arr))
                    .map_err(|_| MVCCStatus::Invalid)?;
                let payload = bytes.get(cursor..cursor + len).ok_or(MVCCStatus::Invalid)?;
                cursor += len;
                if tag == 2 {
                    let text = std::str::from_utf8(payload).map_err(|_| MVCCStatus::Invalid)?;
                    Value::from_text(text.to_owned())
                } else {
                    Value::from_blob(payload.to_vec())
                }
            }
            _ => return Err(MVCCStatus::Invalid),
        };
        values.push(value);
    }
    if cursor != bytes.len() {
        return Err(MVCCStatus::Invalid);
    }
    Ok(values)
}

fn encode_cell(out: &mut Vec<u8>, cell: &Value, capacity: usize) -> turso_core::Result<()> {
    match cell {
        Value::Null => {
            if out.len() + 1 > capacity {
                return Err(LimboError::InvalidBlobSize(capacity));
            }
            out.push(0);
        }
        Value::Numeric(turso_core::Numeric::Integer(num)) => {
            if out.len() + 9 > capacity {
                return Err(LimboError::InvalidBlobSize(capacity));
            }
            out.push(1);
            out.extend_from_slice(&num.to_be_bytes());
        }
        Value::Text(text) => {
            let bytes = text.as_str().as_bytes();
            let len =
                u32::try_from(bytes.len()).map_err(|_| LimboError::InvalidBlobSize(capacity))?;
            if out.len() + 5 + bytes.len() > capacity {
                return Err(LimboError::InvalidBlobSize(capacity));
            }
            out.push(2);
            out.extend_from_slice(&len.to_be_bytes());
            out.extend_from_slice(bytes);
        }
        Value::Blob(bytes) => {
            let len =
                u32::try_from(bytes.len()).map_err(|_| LimboError::InvalidBlobSize(capacity))?;
            if out.len() + 5 + bytes.len() > capacity {
                return Err(LimboError::InvalidBlobSize(capacity));
            }
            out.push(3);
            out.extend_from_slice(&len.to_be_bytes());
            out.extend_from_slice(bytes);
        }
        Value::Numeric(turso_core::Numeric::Float(_)) => {
            return Err(LimboError::InvalidColumnType);
        }
    }
    Ok(())
}

fn exec_params(conn: &ConnectionHandle, sql: &str, params_bytes: &[u8]) -> Result<()> {
    if conn.is_poisoned() {
        return Err(MVCCStatus::Fatal);
    }
    poison_on_fatal(conn, exec_params_inner(conn, sql, params_bytes))
}

fn exec_params_inner(conn: &ConnectionHandle, sql: &str, params_bytes: &[u8]) -> Result<()> {
    let params = decode_params(params_bytes)?;
    let mut stmt = statement(conn, sql, params.len())?;
    if stmt.get_program().is_readonly() || stmt.num_columns() != 0 {
        return Err(MVCCStatus::Invalid);
    }
    for (idx, value) in params.into_iter().enumerate() {
        stmt.bind_at(slot(idx + 1)?, value)?;
    }
    stmt.run_ignore_rows()?;
    Ok(())
}

fn query_rows(
    conn: &ConnectionHandle,
    sql: &str,
    params_bytes: &[u8],
    capacity: usize,
) -> Result<Vec<u8>> {
    if conn.is_poisoned() {
        return Err(MVCCStatus::Fatal);
    }
    poison_on_fatal(conn, query_rows_inner(conn, sql, params_bytes, capacity))
}

fn query_rows_inner(
    conn: &ConnectionHandle,
    sql: &str,
    params_bytes: &[u8],
    capacity: usize,
) -> Result<Vec<u8>> {
    if !(8..=MAX_QUERY_CAPACITY).contains(&capacity) {
        return Err(MVCCStatus::Invalid);
    }
    let params = decode_params(params_bytes)?;
    let mut stmt = statement(conn, sql, params.len())?;
    let col_count = stmt.num_columns();
    if !stmt.get_program().is_readonly() || col_count == 0 {
        return Err(MVCCStatus::Invalid);
    }
    let col_count_u32 = u32::try_from(col_count).map_err(|_| MVCCStatus::Invalid)?;
    for (idx, value) in params.into_iter().enumerate() {
        stmt.bind_at(slot(idx + 1)?, value)?;
    }
    let mut out = Vec::with_capacity(64);
    out.extend_from_slice(&0u32.to_be_bytes());
    out.extend_from_slice(&col_count_u32.to_be_bytes());
    let mut row_count: u32 = 0;
    stmt.run_with_row_callback(|row| {
        if row.len() != col_count {
            return Err(LimboError::InvalidColumnType);
        }
        row_count = row_count
            .checked_add(1)
            .ok_or(LimboError::InvalidBlobSize(capacity))?;
        for col in 0..col_count {
            encode_cell(&mut out, row.get_value(col), capacity)?;
        }
        Ok(())
    })?;
    out[0..4].copy_from_slice(&row_count.to_be_bytes());
    Ok(out)
}

fn read_range(
    conn: &ConnectionHandle,
    sql: &str,
    key: Value,
    minimum: usize,
    capacity: usize,
) -> Result<Option<Vec<u8>>> {
    if conn.is_poisoned() {
        return Err(MVCCStatus::Fatal);
    }
    poison_on_fatal(conn, read_range_inner(conn, sql, key, minimum, capacity))
}

fn read_range_inner(
    conn: &ConnectionHandle,
    sql: &str,
    key: Value,
    minimum: usize,
    capacity: usize,
) -> Result<Option<Vec<u8>>> {
    if !bounded(capacity) {
        return Err(MVCCStatus::Invalid);
    }
    let mut stmt = statement(conn, sql, 1)?;
    if !stmt.get_program().is_readonly() || stmt.num_columns() != 1 {
        return Err(MVCCStatus::Invalid);
    }
    stmt.bind_at(slot(1)?, key)?;
    let mut result = None;
    stmt.run_with_row_callback(|row| {
        if result.is_some() {
            return Err(LimboError::InvalidArgument(
                "read expected at most one row".to_string(),
            ));
        }
        if row.len() != 1 {
            return Err(LimboError::InvalidColumnType);
        }
        let Some(bytes) = row.get_value(0).to_blob() else {
            return Err(LimboError::InvalidColumnType);
        };
        if !(minimum..=capacity).contains(&bytes.len()) {
            return Err(LimboError::InvalidBlobSize(capacity));
        }
        result = Some(bytes.to_vec());
        Ok(())
    })?;
    Ok(result)
}

fn verify(conn: &ConnectionHandle, pragma: &str, expected: &Value) -> Result<()> {
    let rows = conn.core.pragma_query(pragma)?;
    match rows.as_slice() {
        [row] if row.as_slice() == std::slice::from_ref(expected) => Ok(()),
        _ => Err(MVCCStatus::Fatal),
    }
}

// Reject a transaction on the calling connection before core can contend on
// its own checkpoint lock. Explicit TRUNCATE reports contention as a busy row
// or a Busy error; neither is success, and the bridge never retries.
fn checkpoint(conn: &ConnectionHandle) -> Result<()> {
    if conn.is_poisoned() {
        return Err(MVCCStatus::Fatal);
    }
    if !conn.core.get_auto_commit() {
        return Err(MVCCStatus::Invalid);
    }
    let result = checkpoint_inner(conn);
    if let Err(status) = result
        && status != MVCCStatus::Busy
    {
        conn.poison();
    }
    result
}

fn checkpoint_inner(conn: &ConnectionHandle) -> Result<()> {
    let mut stmt = conn.core.prepare("PRAGMA wal_checkpoint(TRUNCATE)")?;
    if stmt.num_columns() != 3 {
        return Err(MVCCStatus::Fatal);
    }
    checkpoint_result(&stmt.run_collect_rows()?)?;
    checkpoint_files(Path::new(conn.core.db_file_path()))
}

// WAL frame counts and the MVCC logical offset describe separate files.
// A non-busy result must also account for every frame in the WAL.
const fn checkpoint_result(rows: &[Vec<Value>]) -> Result<()> {
    let [row] = rows else {
        return Err(MVCCStatus::Fatal);
    };
    let [busy, frames, copied] = row.as_slice() else {
        return Err(MVCCStatus::Fatal);
    };
    match (busy.as_int(), frames.as_int(), copied.as_int()) {
        (Some(1), _, _) => Err(MVCCStatus::Busy),
        (Some(0), Some(total), Some(done)) if total >= 0 && total == done => Ok(()),
        _ => Err(MVCCStatus::Fatal),
    }
}

// Frame accounting alone cannot show that the physical WAL and logical log
// were both truncated. Require both files to remain present and empty.
fn checkpoint_files(path: &Path) -> Result<()> {
    for suffix in ["db-wal", "db-log"] {
        let info =
            fs::symlink_metadata(path.with_extension(suffix)).map_err(|_| MVCCStatus::Fatal)?;
        if !info.is_file() || info.nlink() != 1 || info.len() != 0 {
            return Err(MVCCStatus::Fatal);
        }
    }
    Ok(())
}

fn connect(db: &DatabaseHandle) -> Result<ConnectionHandle> {
    if db.is_poisoned() {
        return Err(MVCCStatus::Fatal);
    }
    let conn = ConnectionHandle {
        core: db.core.connect(ConnectOpts::new(SessionRole::Superuser))?,
        root: Arc::clone(&db.root),
        poisoned: Arc::clone(&db.poisoned),
    };
    conn.core.execute("PRAGMA synchronous = FULL")?;
    verify(
        &conn,
        "synchronous",
        &Value::from_i64(SyncMode::Full as i64),
    )?;
    #[cfg(target_vendor = "apple")]
    {
        conn.core.execute("PRAGMA fullfsync = ON")?;
        verify(&conn, "fullfsync", &Value::from_i64(1))?;
    }
    Ok(conn)
}

// Check before a writable open. Core can convert a legacy header on open.
// Use its actual on-disk layout. Never acquire or close a second descriptor
// for this file while the owner holds the process-scoped database lock.
fn existing(path: &Path) -> Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(info) if info.is_file() && info.nlink() == 1 => Ok(true),
        Ok(_) => Err(MVCCStatus::Invalid),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(_) => Err(MVCCStatus::Fatal),
    }
}

#[cfg(target_vendor = "apple")]
struct FullFsyncIO(PlatformIO);

#[cfg(target_vendor = "apple")]
impl Clock for FullFsyncIO {
    fn current_time_monotonic(&self) -> MonotonicInstant {
        self.0.current_time_monotonic()
    }

    fn current_time_wall_clock(&self) -> WallClockInstant {
        self.0.current_time_wall_clock()
    }
}

#[cfg(target_vendor = "apple")]
impl IO for FullFsyncIO {
    fn open_file(
        &self,
        path: &str,
        flags: OpenFlags,
        direct: bool,
    ) -> turso_core::Result<Arc<dyn File>> {
        let file: Arc<dyn File> = Arc::new(FullFsyncFile(self.0.open_file(path, flags, direct)?));
        Ok(file)
    }

    fn open_shared_wal_file(&self, path: &str) -> turso_core::Result<Arc<dyn File>> {
        let file: Arc<dyn File> = Arc::new(FullFsyncFile(self.0.open_shared_wal_file(path)?));
        Ok(file)
    }

    fn remove_file(&self, path: &str) -> turso_core::Result<()> {
        self.0.remove_file(path)
    }

    fn supports_shared_wal_coordination(&self) -> bool {
        self.0.supports_shared_wal_coordination()
    }

    fn is_memory(&self) -> bool {
        self.0.is_memory()
    }

    fn step(&self) -> turso_core::Result<()> {
        self.0.step()
    }

    fn cancel(&self, completions: &[Completion]) -> turso_core::Result<()> {
        self.0.cancel(completions)
    }

    fn drain_completions(&self, completions: &[Completion]) -> turso_core::Result<()> {
        self.0.drain_completions(completions)
    }

    fn wait_for_completion(&self, completion: Completion) -> turso_core::Result<()> {
        self.0.wait_for_completion(completion)
    }

    fn generate_random_number(&self) -> i64 {
        self.0.generate_random_number()
    }

    fn fill_bytes(&self, dest: &mut [u8]) {
        self.0.fill_bytes(dest);
    }

    fn get_memory_io(&self) -> Arc<MemoryIO> {
        self.0.get_memory_io()
    }

    fn register_fixed_buffer(&self, ptr: ptr::NonNull<u8>, len: usize) -> turso_core::Result<u32> {
        self.0.register_fixed_buffer(ptr, len)
    }

    fn yield_now(&self) {
        self.0.yield_now();
    }

    fn sleep(&self, duration: std::time::Duration) {
        self.0.sleep(duration);
    }

    fn file_id(&self, path: &str) -> turso_core::Result<FileId> {
        self.0.file_id(path)
    }
}

#[cfg(target_vendor = "apple")]
struct FullFsyncFile(Arc<dyn File>);

#[cfg(target_vendor = "apple")]
impl File for FullFsyncFile {
    fn lock_file(&self, exclusive: bool) -> turso_core::Result<()> {
        self.0.lock_file(exclusive)
    }

    fn unlock_file(&self) -> turso_core::Result<()> {
        self.0.unlock_file()
    }

    fn pread(&self, pos: u64, c: Completion) -> turso_core::Result<Completion> {
        self.0.pread(pos, c)
    }

    fn pwrite(
        &self,
        pos: u64,
        buffer: Arc<Buffer>,
        c: Completion,
    ) -> turso_core::Result<Completion> {
        self.0.pwrite(pos, buffer, c)
    }

    fn sync(&self, c: Completion, sync_type: FileSyncType) -> turso_core::Result<Completion> {
        let sync_type = if sync_type == FileSyncType::Fsync {
            FileSyncType::FullFsync
        } else {
            sync_type
        };
        self.0.sync(c, sync_type)
    }

    fn pwritev(
        &self,
        pos: u64,
        buffers: Vec<Arc<Buffer>>,
        c: Completion,
    ) -> turso_core::Result<Completion> {
        self.0.pwritev(pos, buffers, c)
    }

    fn size(&self) -> turso_core::Result<u64> {
        self.0.size()
    }

    fn truncate(&self, len: u64, c: Completion) -> turso_core::Result<Completion> {
        self.0.truncate(len, c)
    }

    fn has_hole(&self, pos: usize, len: usize) -> turso_core::Result<bool> {
        self.0.has_hole(pos, len)
    }

    fn punch_hole(&self, pos: usize, len: usize) -> turso_core::Result<()> {
        self.0.punch_hole(pos, len)
    }

    fn shared_wal_lock_byte(
        &self,
        offset: u64,
        exclusive: bool,
        kind: SharedWalLockKind,
    ) -> turso_core::Result<()> {
        self.0.shared_wal_lock_byte(offset, exclusive, kind)
    }

    fn shared_wal_try_lock_byte(
        &self,
        offset: u64,
        exclusive: bool,
        kind: SharedWalLockKind,
    ) -> turso_core::Result<bool> {
        self.0.shared_wal_try_lock_byte(offset, exclusive, kind)
    }

    fn shared_wal_probe_exclusive_byte(
        &self,
        offset: u64,
        kind: SharedWalLockKind,
    ) -> turso_core::Result<bool> {
        self.0.shared_wal_probe_exclusive_byte(offset, kind)
    }

    fn shared_wal_probe_exclusive_while_shared_byte(
        &self,
        offset: u64,
        kind: SharedWalLockKind,
    ) -> turso_core::Result<bool> {
        self.0
            .shared_wal_probe_exclusive_while_shared_byte(offset, kind)
    }

    fn shared_wal_unlock_byte(
        &self,
        offset: u64,
        kind: SharedWalLockKind,
    ) -> turso_core::Result<()> {
        self.0.shared_wal_unlock_byte(offset, kind)
    }

    fn shared_wal_set_len(&self, len: u64) -> turso_core::Result<()> {
        self.0.shared_wal_set_len(len)
    }

    fn shared_wal_map(
        &self,
        offset: u64,
        len: usize,
    ) -> turso_core::Result<Box<dyn SharedWalMappedRegion>> {
        self.0.shared_wal_map(offset, len)
    }
}

fn platform_io() -> Result<Arc<dyn IO>> {
    #[cfg(target_vendor = "apple")]
    let io: Arc<dyn IO> = Arc::new(FullFsyncIO(PlatformIO::new()?));
    #[cfg(not(target_vendor = "apple"))]
    let io: Arc<dyn IO> = Arc::new(PlatformIO::new()?);
    Ok(io)
}

fn open(text: &str, fresh: bool) -> Result<DatabaseHandle> {
    let path = Path::new(text);
    if !path.is_absolute() || path.extension().is_none_or(|ext| ext != "db") {
        return Err(MVCCStatus::Invalid);
    }
    // The core skips its advisory lock whenever this variable is present.
    // Its name is private to the turso_core 0.9.0-pre.10 io::common module.
    if std::env::var_os("LIMBO_DISABLE_FILE_LOCK").is_some() {
        return Err(MVCCStatus::Invalid);
    }
    // A second header read can release this process's fcntl lock. Guard
    // the directory before opening any file in it, including through aliases.
    let root =
        fs::File::open(path.parent().ok_or(MVCCStatus::Invalid)?).map_err(|_| MVCCStatus::Fatal)?;
    root.try_lock().map_err(|error| match error {
        fs::TryLockError::WouldBlock => MVCCStatus::Locked,
        fs::TryLockError::Error(_) => MVCCStatus::Fatal,
    })?;
    // Recovery must never recreate an absent database or logical log.
    // A present empty log is legitimate after a completed checkpoint.
    if existing(path)? == fresh || (existing(&path.with_extension("db-wal"))? && fresh) {
        return Err(MVCCStatus::Invalid);
    }
    // A WAL can accompany an MVCC checkpoint. Revert journals and
    // multiprocess coordination files do not belong to this owner.
    for suffix in ["db-tshm", "db-shm", "db-journal"] {
        if existing(&path.with_extension(suffix))? {
            return Err(MVCCStatus::Invalid);
        }
    }
    if !fresh {
        let mut header = [0; DatabaseHeader::SIZE];
        fs::File::open(path)
            .and_then(|mut file| file.read_exact(&mut header))
            .map_err(|_| MVCCStatus::Invalid)?;
        if !header.starts_with(&DatabaseHeader::default().magic)
            || header[offset_of!(DatabaseHeader, read_version)] != Version::Mvcc as u8
            || header[offset_of!(DatabaseHeader, write_version)] != Version::Mvcc as u8
        {
            return Err(MVCCStatus::Invalid);
        }
    }
    let log = path.with_extension("db-log");
    if existing(&log)? == fresh {
        return Err(MVCCStatus::Invalid);
    }
    if !fresh {
        // The pinned reader treats both a torn header and an all-zero header
        // as absent. Refuse ambiguous bytes without silently erasing them.
        let mut file = fs::File::open(&log).map_err(|_| MVCCStatus::Fatal)?;
        if file.metadata().map_err(|_| MVCCStatus::Fatal)?.len() != 0 {
            let mut header = [0; LOG_HDR_SIZE];
            file.read_exact(&mut header)
                .map_err(|_| MVCCStatus::Invalid)?;
            if header == [0; LOG_HDR_SIZE] {
                return Err(MVCCStatus::Invalid);
            }
        }
    }
    let db = Database::open(
        platform_io()?,
        text,
        OpenOptions::new(Arc::new(SqliteDialect)),
    )?;
    let db = DatabaseHandle {
        core: db,
        root: Arc::new(root),
        poisoned: Arc::new(AtomicBool::new(false)),
    };
    let conn = connect(&db)?;
    if fresh {
        conn.core.execute("PRAGMA journal_mode = mvcc")?;
    }
    verify(&conn, "journal_mode", &Value::from_text("mvcc"))?;
    conn.core.disable_mvcc_auto_checkpoint()?;
    verify(&conn, "mvcc_checkpoint_threshold", &Value::from_i64(-1))?;
    conn.core.close()?;
    Ok(db)
}

fn publish<T>(out: Option<&mut *mut T>, acquire: impl FnOnce() -> Result<T>) -> MVCCStatus {
    let Some(out) = out else {
        return MVCCStatus::Invalid;
    };
    *out = ptr::null_mut();
    match acquire() {
        Ok(handle) => {
            *out = Box::into_raw(Box::new(handle));
            MVCCStatus::OK
        }
        Err(status) => status,
    }
}

// Keep changed calling conventions distinct even when linking against a
// previous archive. An old output pointer must never be read as a create flag.
/// Pass one only when initializing a fresh root. Zero requires an existing pair.
///
/// # Safety
/// Lend a terminated path and an exclusive output slot under the root lock.
/// Only one open is allowed per database until all its handles are released.
#[unsafe(no_mangle)]
unsafe extern "C" fn isomer_mvcc_open_v2(
    path: *const std::ffi::c_char,
    create: u32,
    database: *mut *mut DatabaseHandle,
) -> MVCCStatus {
    // SAFETY: Blood lends an exclusive word for the handle or null.
    publish(unsafe { database.as_mut() }, || {
        if path.is_null() || create > 1 {
            return Err(MVCCStatus::Invalid);
        }
        // SAFETY: The caller lends a terminated string through return.
        let text = unsafe { CStr::from_ptr(path) };
        open(text.to_str().map_err(|_| MVCCStatus::Invalid)?, create == 1)
    })
}

/// # Safety
/// Lend a live database and a disjoint, exclusive output slot, or null.
#[unsafe(no_mangle)]
unsafe extern "C" fn isomer_mvcc_connect(
    database: *const DatabaseHandle,
    connection: *mut *mut ConnectionHandle,
) -> MVCCStatus {
    // SAFETY: The owner lends disjoint handles through return.
    let db = unsafe { database.as_ref() };
    // SAFETY: Blood lends an exclusive word for the handle or null.
    publish(unsafe { connection.as_mut() }, || {
        connect(db.ok_or(MVCCStatus::Invalid)?)
    })
}

/// # Safety
/// Lend the owner's live connection and terminated SQL through return, or null.
#[unsafe(no_mangle)]
unsafe extern "C" fn isomer_mvcc_execute(
    connection: *const ConnectionHandle,
    sql: *const std::ffi::c_char,
) -> MVCCStatus {
    // SAFETY: A non-null connection is live on the owner thread.
    let Some(conn) = (unsafe { connection.as_ref() }) else {
        return MVCCStatus::Invalid;
    };
    if sql.is_null() {
        return MVCCStatus::Invalid;
    }
    // SAFETY: The caller lends a terminated string through return.
    let Ok(sql) = unsafe { CStr::from_ptr(sql) }.to_str() else {
        return MVCCStatus::Invalid;
    };
    match execute_sql(conn, sql) {
        Ok(()) => MVCCStatus::OK,
        Err(status) => status,
    }
}

// Check each statement before allowing the next one to commit. The owner
// uses batches for schema creation and publication.
fn execute_sql(conn: &ConnectionHandle, sql: &str) -> Result<()> {
    if conn.is_poisoned() {
        return Err(MVCCStatus::Fatal);
    }
    poison_on_fatal(conn, execute_sql_inner(conn, sql))
}

fn execute_sql_inner(conn: &ConnectionHandle, mut sql: &str) -> Result<()> {
    validate_caller_sql(sql, false)?;
    while let Some((mut stmt, end)) = conn.core.consume_stmt(sql)? {
        stmt.run_ignore_rows()?;
        if conn
            .core
            .db
            .get_mv_store()
            .as_ref()
            .ok_or(MVCCStatus::Fatal)?
            .checkpoint_threshold()
            >= 0
        {
            conn.core.disable_mvcc_auto_checkpoint()?;
            return Err(MVCCStatus::Invalid);
        }
        sql = &sql[end..];
    }
    Ok(())
}

/// Execute one supplied statement with two positional BLOB parameters.
///
/// # Safety
/// Lend the owner's live connection, terminated SQL and bounded key and value
/// buffers for the duration of the call, or null.
#[unsafe(no_mangle)]
unsafe extern "C" fn isomer_mvcc_write(
    connection: *const ConnectionHandle,
    sql: *const std::ffi::c_char,
    key: *const u8,
    key_size: usize,
    value: *const u8,
    value_size: usize,
) -> MVCCStatus {
    // SAFETY: A non-null connection is live on the owner thread.
    let Some(conn) = (unsafe { connection.as_ref() }) else {
        return MVCCStatus::Invalid;
    };
    if sql.is_null() {
        return MVCCStatus::Invalid;
    }
    // SAFETY: The caller lends a terminated string through return.
    let Ok(sql) = unsafe { CStr::from_ptr(sql) }.to_str() else {
        return MVCCStatus::Invalid;
    };
    // SAFETY: The caller lends bounded readable key bytes for a non-null pointer.
    let key = match unsafe { blob(key, key_size) } {
        Ok(key) => key,
        Err(status) => return status,
    };
    // SAFETY: The caller lends bounded readable value bytes for a non-null pointer.
    let value = match unsafe { blob(value, value_size) } {
        Ok(value) => value,
        Err(status) => return status,
    };
    match write(conn, sql, key, value) {
        Ok(()) => MVCCStatus::OK,
        Err(status) => status,
    }
}

/// Read one BLOB of the caller's capacity using one positional BLOB parameter.
///
/// # Safety
/// Lend the owner's live connection, terminated SQL, bounded key buffer and
/// exclusive output buffer for the duration of the call, or null.
#[unsafe(no_mangle)]
unsafe extern "C" fn isomer_mvcc_read(
    connection: *const ConnectionHandle,
    sql: *const std::ffi::c_char,
    key: *const u8,
    key_size: usize,
    output: *mut u8,
    capacity: usize,
) -> MVCCStatus {
    // SAFETY: The caller lends the same buffers. No length slot means exact size.
    unsafe { read_into(connection, sql, key, key_size, output, capacity, None) }
}

/// Read one bounded variable-length BLOB using one positional BLOB parameter.
/// Writes the byte length and zeroes `written` on every failure or missing row.
/// A failure leaves `output` unchanged; oversized rows are rejected, not cut.
///
/// # Safety
/// Lend the owner's live connection, terminated SQL, bounded key buffer,
/// disjoint exclusive `capacity`-byte output buffer and exclusive `u64` output
/// slot for the duration of the call, or null.
#[unsafe(no_mangle)]
unsafe extern "C" fn isomer_mvcc_read_bounded(
    connection: *const ConnectionHandle,
    sql: *const std::ffi::c_char,
    key: *const u8,
    key_size: usize,
    output: *mut u8,
    capacity: usize,
    written: *mut u64,
) -> MVCCStatus {
    // SAFETY: The caller lends a disjoint exclusive word through return.
    let Some(length) = (unsafe { written.as_mut() }) else {
        return MVCCStatus::Invalid;
    };
    *length = 0;
    // SAFETY: The caller lends the same buffers and output word.
    unsafe {
        read_into(
            connection,
            sql,
            key,
            key_size,
            output,
            capacity,
            Some(length),
        )
    }
}

// Both exports borrow the same buffers. Validate the entire result before
// writing either output, including the absence of a second row.
unsafe fn read_into(
    connection: *const ConnectionHandle,
    sql: *const std::ffi::c_char,
    key: *const u8,
    key_size: usize,
    output: *mut u8,
    capacity: usize,
    written: Option<&mut u64>,
) -> MVCCStatus {
    // SAFETY: A non-null connection is live on the owner thread.
    let Some(conn) = (unsafe { connection.as_ref() }) else {
        return MVCCStatus::Invalid;
    };
    if sql.is_null() || output.is_null() {
        return MVCCStatus::Invalid;
    }
    // SAFETY: The caller lends a terminated string through return.
    let Ok(sql) = unsafe { CStr::from_ptr(sql) }.to_str() else {
        return MVCCStatus::Invalid;
    };
    // SAFETY: The caller lends bounded readable key bytes for a non-null pointer.
    let key = match unsafe { blob(key, key_size) } {
        Ok(key) => key,
        Err(status) => return status,
    };
    let minimum = if written.is_some() { 1 } else { capacity };
    match read_range(conn, sql, key, minimum, capacity) {
        Ok(Some(bytes)) => {
            let Ok(length) = u64::try_from(bytes.len()) else {
                return MVCCStatus::Fatal;
            };
            // SAFETY: The output is non-null and writable for `capacity` bytes;
            // the returned bytes are nonempty and no longer than that.
            unsafe { ptr::copy_nonoverlapping(bytes.as_ptr(), output, bytes.len()) };
            if let Some(slot) = written {
                *slot = length;
            }
            MVCCStatus::OK
        }
        Ok(None) => MVCCStatus::Missing,
        Err(status) => status,
    }
}

/// Return one for inactive, zero for active and two for a missing handle.
///
/// # Safety
/// Lend a live connection through return, or null.
/// Execute a non-SELECT statement with N typed positional parameters encoded
/// as `[u32_be count] (tag: u8, payload)*` (`0=NULL`, `1=i64_be`, `2=TEXT`, `3=BLOB`).
///
/// # Safety
/// Lend the owner's live connection, terminated SQL, and readable `params` slice.
#[unsafe(no_mangle)]
unsafe extern "C" fn isomer_mvcc_exec_params(
    connection: *const ConnectionHandle,
    sql: *const std::ffi::c_char,
    params: *const u8,
    params_size: usize,
) -> MVCCStatus {
    // SAFETY: A non-null connection is live on the owner thread.
    let Some(conn) = (unsafe { connection.as_ref() }) else {
        return MVCCStatus::Invalid;
    };
    if sql.is_null() || params.is_null() || params_size == 0 || params_size > MAX_QUERY_CAPACITY {
        return MVCCStatus::Invalid;
    }
    // SAFETY: The caller lends a terminated SQL string through return.
    let Ok(sql) = unsafe { CStr::from_ptr(sql) }.to_str() else {
        return MVCCStatus::Invalid;
    };
    // SAFETY: `params` is non-null and readable for `params_size` bytes.
    let slice = unsafe { std::slice::from_raw_parts(params, params_size) };
    match exec_params(conn, sql, slice) {
        Ok(()) => MVCCStatus::OK,
        Err(status) => status,
    }
}

/// Execute a read-only multi-column SELECT with N typed positional parameters
/// and write the typed result frame `[u32_be rows][u32_be cols] cells...` into `output`.
///
/// # Safety
/// Lend the owner's live connection, terminated SQL, readable `params` slice,
/// exclusive `output` slice, and exclusive `written` slot.
#[unsafe(no_mangle)]
unsafe extern "C" fn isomer_mvcc_query(
    connection: *const ConnectionHandle,
    sql: *const std::ffi::c_char,
    params: *const u8,
    params_size: usize,
    output: *mut u8,
    capacity: usize,
    written: *mut u64,
) -> MVCCStatus {
    // SAFETY: The caller lends a disjoint exclusive word through return.
    let Some(length) = (unsafe { written.as_mut() }) else {
        return MVCCStatus::Invalid;
    };
    *length = 0;
    // SAFETY: A non-null connection is live on the owner thread.
    let Some(conn) = (unsafe { connection.as_ref() }) else {
        return MVCCStatus::Invalid;
    };
    if sql.is_null()
        || params.is_null()
        || output.is_null()
        || params_size == 0
        || params_size > MAX_QUERY_CAPACITY
    {
        return MVCCStatus::Invalid;
    }
    // SAFETY: The caller lends a terminated SQL string through return.
    let Ok(sql) = unsafe { CStr::from_ptr(sql) }.to_str() else {
        return MVCCStatus::Invalid;
    };
    // SAFETY: `params` is non-null and readable for `params_size` bytes.
    let slice = unsafe { std::slice::from_raw_parts(params, params_size) };
    match query_rows(conn, sql, slice, capacity) {
        Ok(encoded) => {
            // SAFETY: `output` is exclusive for `capacity >= encoded.len()`.
            unsafe { ptr::copy_nonoverlapping(encoded.as_ptr(), output, encoded.len()) };
            *length = encoded.len() as u64;
            MVCCStatus::OK
        }
        Err(status) => status,
    }
}

#[unsafe(no_mangle)]
unsafe extern "C" fn isomer_mvcc_autocommit(connection: *const ConnectionHandle) -> u32 {
    // SAFETY: A non-null connection is live on the owner thread.
    unsafe { connection.as_ref() }.map_or(2, |conn| u32::from(conn.core.get_auto_commit()))
}

/// Return the last change count or minus one for a missing handle.
///
/// # Safety
/// Lend a live connection through return, or null.
#[unsafe(no_mangle)]
unsafe extern "C" fn isomer_mvcc_changes(connection: *const ConnectionHandle) -> i64 {
    // SAFETY: A non-null connection is live on the owner thread.
    unsafe { connection.as_ref() }.map_or(-1, |conn| conn.core.changes())
}

/// Return the logical log offset in bytes, or minus one for a missing or
/// poisoned handle, missing MVCC store or overflowing offset.
///
/// # Safety
/// Lend a live database through return, or null.
#[unsafe(no_mangle)]
unsafe extern "C" fn isomer_mvcc_log_bytes(database: *const DatabaseHandle) -> i64 {
    // SAFETY: A non-null database is live on the owner thread.
    let Some(db) = (unsafe { database.as_ref() }) else {
        return -1;
    };
    if db.is_poisoned() {
        return -1;
    }
    db.core.get_mv_store().as_ref().map_or(-1, |store| {
        i64::try_from(store.logical_log_offset()).unwrap_or(-1)
    })
}

/// Return Isomer's positive checkpoint admission threshold in bytes while core
/// automatic checkpoints stay disabled, or minus one for a missing or poisoned
/// handle, missing MVCC store or enabled automatic checkpoints.
///
/// # Safety
/// Lend a live database through return, or null.
#[unsafe(no_mangle)]
unsafe extern "C" fn isomer_mvcc_checkpoint_threshold(database: *const DatabaseHandle) -> i64 {
    // SAFETY: A non-null database is live on the owner thread.
    let Some(db) = (unsafe { database.as_ref() }) else {
        return -1;
    };
    if db.is_poisoned() {
        return -1;
    }
    db.core.get_mv_store().as_ref().map_or(-1, |store| {
        if store.checkpoint_threshold() < 0 {
            OWNER_CHECKPOINT_LIMIT
        } else {
            -1
        }
    })
}

/// Run one explicit truncating checkpoint on an idle connection.
///
/// # Safety
/// Lend the owner's live connection through return, or null.
#[unsafe(no_mangle)]
unsafe extern "C" fn isomer_mvcc_checkpoint(connection: *const ConnectionHandle) -> MVCCStatus {
    // SAFETY: A non-null connection is live on the owner thread.
    let Some(conn) = (unsafe { connection.as_ref() }) else {
        return MVCCStatus::Invalid;
    };
    match checkpoint(conn) {
        Ok(()) => MVCCStatus::OK,
        Err(status) => status,
    }
}

/// # Safety
/// Consume a connection from `isomer_mvcc_connect` exactly once, or pass null.
#[unsafe(no_mangle)]
unsafe extern "C" fn isomer_mvcc_disconnect_v2(connection: *mut ConnectionHandle) -> MVCCStatus {
    if connection.is_null() {
        return MVCCStatus::Invalid;
    }
    // SAFETY: The caller returns exclusive ownership even when close fails.
    let handle = unsafe { Box::from_raw(connection) };
    handle
        .core
        .close()
        .map_or_else(MVCCStatus::from, |()| MVCCStatus::OK)
}

/// # Safety
/// Consume the database exactly once after its connections, or pass null.
#[unsafe(no_mangle)]
unsafe extern "C" fn isomer_mvcc_close(database: *mut DatabaseHandle) {
    if !database.is_null() {
        // SAFETY: The caller returns exclusive ownership of this box.
        drop(unsafe { Box::from_raw(database) });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        error::Error,
        ffi::{CString, OsString},
        os::unix::fs::symlink,
    };
    #[cfg(not(target_vendor = "apple"))]
    use turso_core::{
        Buffer, Clock, Completion, File, MonotonicInstant, OpenFlags, WallClockInstant,
        io::FileSyncType,
    };
    use turso_core::{
        ConstraintKind, ConstraintViolation,
        mvcc::persistent_storage::logical_log::DEFAULT_LOG_CHECKPOINT_THRESHOLD,
    };

    fn open_connection(
        text: &str,
    ) -> std::result::Result<(DatabaseHandle, ConnectionHandle), Box<dyn Error>> {
        let db = open(text, true).map_err(|code| format!("{code:?}"))?;
        let conn = connect(&db).map_err(|code| format!("{code:?}"))?;
        conn.core
            .execute("CREATE TABLE evidence(id BLOB NOT NULL, digest BLOB NOT NULL)")?;
        Ok((db, conn))
    }

    fn write_blob(
        connection: &ConnectionHandle,
        sql: &CStr,
        key: &[u8],
        value: &[u8],
    ) -> MVCCStatus {
        // SAFETY: The borrowed handle, string, and slices live through return.
        unsafe {
            isomer_mvcc_write(
                connection,
                sql.as_ptr(),
                key.as_ptr(),
                key.len(),
                value.as_ptr(),
                value.len(),
            )
        }
    }

    fn read_blob(
        connection: &ConnectionHandle,
        sql: &CStr,
        key: &[u8],
        output: &mut [u8],
    ) -> MVCCStatus {
        // SAFETY: The borrowed handle, string, and slices live through return.
        unsafe {
            isomer_mvcc_read(
                connection,
                sql.as_ptr(),
                key.as_ptr(),
                key.len(),
                output.as_mut_ptr(),
                output.len(),
            )
        }
    }

    fn read_bounded_blob(
        connection: &ConnectionHandle,
        sql: &CStr,
        key: &[u8],
        output: &mut [u8],
        written: &mut u64,
    ) -> MVCCStatus {
        // SAFETY: The borrowed handle, string, slices, and output slot live through return.
        unsafe {
            isomer_mvcc_read_bounded(
                connection,
                sql.as_ptr(),
                key.as_ptr(),
                key.len(),
                output.as_mut_ptr(),
                output.len(),
                written,
            )
        }
    }

    fn log_bytes(database: &DatabaseHandle) -> i64 {
        // SAFETY: The borrowed handle lives through return.
        unsafe { isomer_mvcc_log_bytes(database) }
    }

    fn checkpoint_threshold(database: &DatabaseHandle) -> i64 {
        // SAFETY: The borrowed handle lives through return.
        unsafe { isomer_mvcc_checkpoint_threshold(database) }
    }

    fn checkpoint_status(connection: &ConnectionHandle) -> MVCCStatus {
        // SAFETY: The borrowed handle lives through return.
        unsafe { isomer_mvcc_checkpoint(connection) }
    }

    fn run_sql(connection: &ConnectionHandle, sql: &CStr) -> MVCCStatus {
        // SAFETY: The borrowed handle and terminated string live through return.
        unsafe { isomer_mvcc_execute(connection, sql.as_ptr()) }
    }

    #[test]
    fn parameterized_blobs_round_trip_and_report_missing() -> std::result::Result<(), Box<dyn Error>>
    {
        let root = tempfile::tempdir()?;
        let path = root.path().join("evidence.db");
        let text = path.to_str().ok_or("invalid path")?;
        let (_db, ref connection) = open_connection(text)?;
        let key = b"key1";
        let digest = b"digest-1";
        assert_eq!(
            write_blob(
                connection,
                c"INSERT INTO evidence(id, digest) VALUES (?, ?)",
                key,
                digest,
            ),
            MVCCStatus::OK
        );
        let mut output = [0xA5u8; 8];
        let read_sql = c"SELECT digest FROM evidence WHERE id = ?";
        assert_eq!(
            read_blob(connection, read_sql, key, &mut output),
            MVCCStatus::OK
        );
        assert_eq!(output.as_slice(), digest);
        output.fill(0xA5);
        assert_eq!(
            read_blob(connection, read_sql, b"none", &mut output),
            MVCCStatus::Missing
        );
        assert_eq!(output, [0xA5u8; 8]);

        let big_key = vec![1u8; BUFFER_LIMIT];
        let big_digest = vec![2u8; BUFFER_LIMIT];
        assert_eq!(
            write_blob(
                connection,
                c"INSERT INTO evidence(id, digest) VALUES (?, ?)",
                &big_key,
                &big_digest,
            ),
            MVCCStatus::OK
        );
        let mut big_output = vec![0u8; BUFFER_LIMIT];
        assert_eq!(
            read_blob(connection, read_sql, &big_key, &mut big_output),
            MVCCStatus::OK
        );
        assert_eq!(big_output, big_digest);
        connection.core.close()?;
        Ok(())
    }

    #[test]
    fn bounded_reads_variable_blobs_without_truncation() -> std::result::Result<(), Box<dyn Error>>
    {
        let root = tempfile::tempdir()?;
        let path = root.path().join("evidence.db");
        let text = path.to_str().ok_or("invalid path")?;
        let (_db, ref connection) = open_connection(text)?;
        let insert = c"INSERT INTO evidence(id, digest) VALUES (?, ?)";
        let select = c"SELECT digest FROM evidence WHERE id = ?";
        let key = b"key1";
        let value = b"short";
        assert_eq!(write_blob(connection, insert, key, value), MVCCStatus::OK);

        let mut output = [0xA5u8; 8];
        let mut written = u64::MAX;
        assert_eq!(
            read_bounded_blob(connection, select, key, &mut output, &mut written),
            MVCCStatus::OK
        );
        assert_eq!(written, u64::try_from(value.len())?);
        assert_eq!(&output[..value.len()], value);
        assert_eq!(&output[value.len()..], &[0xA5u8; 3]);

        let mut tight = vec![0xA5u8; value.len()];
        let mut written = u64::MAX;
        assert_eq!(
            read_bounded_blob(connection, select, key, &mut tight, &mut written),
            MVCCStatus::OK
        );
        assert_eq!(written, u64::try_from(value.len())?);
        assert_eq!(tight.as_slice(), value);

        let mut exact = [0xA5u8; 8];
        assert_eq!(
            read_blob(connection, select, key, &mut exact),
            MVCCStatus::Invalid
        );
        assert_eq!(exact, [0xA5u8; 8]);
        assert_eq!(
            read_blob(connection, select, key, &mut tight),
            MVCCStatus::OK
        );
        assert_eq!(tight.as_slice(), value);

        let mut missing_output = [0xA5u8; 8];
        let mut written = u64::MAX;
        assert_eq!(
            read_bounded_blob(
                connection,
                select,
                b"none",
                &mut missing_output,
                &mut written
            ),
            MVCCStatus::Missing
        );
        assert_eq!(written, 0);
        assert_eq!(missing_output, [0xA5u8; 8]);

        assert_eq!(write_blob(connection, insert, b"k", b"v"), MVCCStatus::OK);
        let mut one = [0xA5u8; 1];
        let mut written = u64::MAX;
        assert_eq!(
            read_bounded_blob(connection, select, b"k", &mut one, &mut written),
            MVCCStatus::OK
        );
        assert_eq!(written, 1);
        assert_eq!(one, *b"v");

        let big_key = vec![1u8; BUFFER_LIMIT];
        let big_value = vec![2u8; BUFFER_LIMIT];
        assert_eq!(
            write_blob(connection, insert, &big_key, &big_value),
            MVCCStatus::OK
        );
        let mut big_output = vec![0u8; BUFFER_LIMIT];
        let mut written = u64::MAX;
        assert_eq!(
            read_bounded_blob(connection, select, &big_key, &mut big_output, &mut written),
            MVCCStatus::OK
        );
        assert_eq!(written, u64::try_from(big_value.len())?);
        assert_eq!(big_output, big_value);
        connection.core.close()?;
        Ok(())
    }

    #[test]
    fn rejects_empty_excessive_malformed_and_duplicate_bounded_reads()
    -> std::result::Result<(), Box<dyn Error>> {
        let root = tempfile::tempdir()?;
        let path = root.path().join("evidence.db");
        let text = path.to_str().ok_or("invalid path")?;
        let (_db, ref connection) = open_connection(text)?;
        let key = b"key1";
        assert_eq!(
            write_blob(
                connection,
                c"INSERT INTO evidence(id, digest) VALUES (?, ?)",
                key,
                b"12345",
            ),
            MVCCStatus::OK
        );
        let select = c"SELECT digest FROM evidence WHERE id = ?";
        let mut output = [0xA5u8; 4];
        let mut written = u64::MAX;
        assert_eq!(
            read_bounded_blob(connection, select, key, &mut output, &mut written),
            MVCCStatus::Invalid
        );
        assert_eq!(written, 0);
        assert_eq!(output, [0xA5u8; 4]);

        for sql in [
            c"SELECT ?; SELECT ?",
            c"SELECT :key",
            c"SELECT ?, ?",
            c"SELECT 1 WHERE ? IS NOT NULL",
            c"SELECT NULL WHERE ? IS NOT NULL",
            c"SELECT zeroblob(0) WHERE ? IS NOT NULL",
            c"SELECT ? FROM (SELECT 1 UNION ALL SELECT 2)",
            c"INSERT INTO evidence(id, digest) VALUES (?, zeroblob(1)) RETURNING digest",
        ] {
            let mut output = [0xA5u8; 8];
            let mut written = u64::MAX;
            assert_eq!(
                read_bounded_blob(connection, sql, key, &mut output, &mut written),
                MVCCStatus::Invalid,
                "{sql:?}"
            );
            assert_eq!(written, 0);
            assert_eq!(output, [0xA5u8; 8]);
        }

        let mut output = [0xA5u8; 8];
        let mut written = u64::MAX;
        assert_eq!(
            read_bounded_blob(
                connection,
                c"SELECT ? WHERE 0",
                key,
                &mut output,
                &mut written,
            ),
            MVCCStatus::Missing
        );
        assert_eq!(written, 0);
        assert_eq!(output, [0xA5u8; 8]);
        assert_eq!(
            connection
                .core
                .prepare("SELECT * FROM evidence")?
                .run_collect_rows()?
                .len(),
            1
        );
        connection.core.close()?;
        Ok(())
    }

    #[test]
    fn rejects_null_and_out_of_bounds_bounded_buffers() -> std::result::Result<(), Box<dyn Error>> {
        let root = tempfile::tempdir()?;
        let path = root.path().join("evidence.db");
        let text = path.to_str().ok_or("invalid path")?;
        let (_db, ref connection) = open_connection(text)?;
        let handle: *const ConnectionHandle = connection;
        let key = vec![1u8; BUFFER_LIMIT + 1];
        let mut output = [0xA5u8; 4];
        let key_ptr = key.as_ptr();
        let out_ptr = output.as_mut_ptr();
        let select = c"SELECT digest FROM evidence WHERE id = ?".as_ptr();
        for (conn, sql, key, key_size, out, capacity) in [
            (ptr::null(), select, key_ptr, 4, out_ptr, 4),
            (handle, ptr::null(), key_ptr, 4, out_ptr, 4),
            (handle, c"\xff".as_ptr(), key_ptr, 4, out_ptr, 4),
            (handle, select, ptr::null(), 4, out_ptr, 4),
            (handle, select, key_ptr, 0, out_ptr, 4),
            (handle, select, key_ptr, BUFFER_LIMIT + 1, out_ptr, 4),
            (handle, select, key_ptr, 4, ptr::null_mut(), 4),
            (handle, select, key_ptr, 4, out_ptr, 0),
            (handle, select, key_ptr, 4, out_ptr, BUFFER_LIMIT + 1),
        ] {
            let mut written = u64::MAX;
            let slot = ptr::from_mut(&mut written);
            assert_eq!(
                // SAFETY: Invalid lengths or null pointers must be rejected before access.
                unsafe { isomer_mvcc_read_bounded(conn, sql, key, key_size, out, capacity, slot) },
                MVCCStatus::Invalid
            );
            assert_eq!(written, 0);
            assert_eq!(output, [0xA5u8; 4]);
        }
        assert_eq!(
            // SAFETY: A null output slot must be rejected before access.
            unsafe {
                isomer_mvcc_read_bounded(handle, select, key_ptr, 4, out_ptr, 4, ptr::null_mut())
            },
            MVCCStatus::Invalid
        );
        assert_eq!(output, [0xA5u8; 4]);
        connection.core.close()?;
        Ok(())
    }

    #[test]
    fn rejects_malformed_and_ambiguous_reads_and_writes() -> std::result::Result<(), Box<dyn Error>>
    {
        let root = tempfile::tempdir()?;
        let path = root.path().join("evidence.db");
        let text = path.to_str().ok_or("invalid path")?;
        let (_db, ref connection) = open_connection(text)?;
        let key = b"key1";
        for sql in [
            c"SELECT ?; SELECT ?",
            c"SELECT :key",
            c"SELECT ?, ?",
            c"SELECT ?, 1",
            c"SELECT ?, 1 WHERE 0",
            c"INSERT INTO evidence VALUES(?1,?1) RETURNING digest",
            c"SELECT ? + 1",
            c"SELECT zeroblob(2) WHERE ? IS NOT NULL",
            c"SELECT ? FROM (SELECT 1 UNION ALL SELECT 2)",
        ] {
            let mut output = [0xA5u8; 4];
            assert_eq!(
                read_blob(connection, sql, key, &mut output),
                MVCCStatus::Invalid,
                "{sql:?}"
            );
            assert_eq!(output, [0xA5u8; 4]);
        }
        let mut output = [0xA5u8; 4];
        assert_eq!(
            read_blob(connection, c"SELECT ? WHERE 0", key, &mut output),
            MVCCStatus::Missing
        );
        assert_eq!(output, [0xA5u8; 4]);
        for sql in [
            c"INSERT INTO evidence(id, digest) VALUES (?, ?); DELETE FROM evidence",
            c"INSERT INTO evidence(id, digest) VALUES (?)",
            c"INSERT INTO evidence(id, digest) VALUES (?2, ?2)",
            c"INSERT INTO evidence(id, digest) VALUES (:id, :digest)",
        ] {
            assert_eq!(
                write_blob(connection, sql, key, b"digest-1"),
                MVCCStatus::Invalid,
                "{sql:?}"
            );
        }
        assert_eq!(
            connection
                .core
                .prepare("SELECT * FROM evidence")?
                .run_collect_rows()?,
            Vec::<Vec<Value>>::new()
        );
        connection.core.close()?;
        Ok(())
    }

    #[test]
    fn rejects_null_and_out_of_bounds_buffers() -> std::result::Result<(), Box<dyn Error>> {
        let root = tempfile::tempdir()?;
        let path = root.path().join("evidence.db");
        let text = path.to_str().ok_or("invalid path")?;
        let (_db, ref connection) = open_connection(text)?;
        let handle: *const ConnectionHandle = connection;
        let key = vec![1u8; BUFFER_LIMIT + 1];
        let value = vec![2u8; BUFFER_LIMIT + 1];
        let mut output = vec![0u8; BUFFER_LIMIT + 1];
        let key_ptr = key.as_ptr();
        let value_ptr = value.as_ptr();
        let out_ptr = output.as_mut_ptr();
        let insert = c"INSERT INTO evidence(id, digest) VALUES (?, ?)".as_ptr();
        let select = c"SELECT digest FROM evidence WHERE id = ?".as_ptr();
        for (conn, sql, key, key_size, value, value_size) in [
            (ptr::null(), insert, key_ptr, 4, value_ptr, 4),
            (handle, ptr::null(), key_ptr, 4, value_ptr, 4),
            (handle, c"\xff".as_ptr(), key_ptr, 4, value_ptr, 4),
            (handle, c";".as_ptr(), key_ptr, 4, value_ptr, 4),
            (handle, insert, ptr::null(), 4, value_ptr, 4),
            (handle, insert, key_ptr, 0, value_ptr, 4),
            (handle, insert, key_ptr, BUFFER_LIMIT + 1, value_ptr, 4),
            (handle, insert, key_ptr, 4, ptr::null(), 4),
            (handle, insert, key_ptr, 4, value_ptr, 0),
            (handle, insert, key_ptr, 4, value_ptr, BUFFER_LIMIT + 1),
        ] {
            assert_eq!(
                // SAFETY: Invalid lengths or null pointers must be rejected before access.
                unsafe { isomer_mvcc_write(conn, sql, key, key_size, value, value_size) },
                MVCCStatus::Invalid
            );
        }
        for (conn, sql, key, key_size, output, capacity) in [
            (ptr::null(), select, key_ptr, 4, out_ptr, 4),
            (handle, ptr::null(), key_ptr, 4, out_ptr, 4),
            (handle, c"\xff".as_ptr(), key_ptr, 4, out_ptr, 4),
            (handle, select, ptr::null(), 4, out_ptr, 4),
            (handle, select, key_ptr, 0, out_ptr, 4),
            (handle, select, key_ptr, 4, ptr::null_mut(), 4),
            (handle, select, key_ptr, 4, out_ptr, 0),
            (handle, select, key_ptr, 4, out_ptr, BUFFER_LIMIT + 1),
        ] {
            assert_eq!(
                // SAFETY: Invalid lengths or null pointers must be rejected before access.
                unsafe { isomer_mvcc_read(conn, sql, key, key_size, output, capacity) },
                MVCCStatus::Invalid
            );
        }
        assert!(output.iter().all(|&byte| byte == 0));
        connection.core.close()?;
        Ok(())
    }

    #[test]
    fn rejects_foreign_headers_before_a_writable_open() -> std::result::Result<(), Box<dyn Error>> {
        let root = tempfile::tempdir()?;
        let path = root.path().join("legacy.db");
        let text = path.to_str().ok_or("invalid path")?;
        {
            let db = Database::open(
                Arc::new(PlatformIO::new()?),
                text,
                OpenOptions::new(Arc::new(SqliteDialect)),
            )?;
            let conn = db.connect(ConnectOpts::new(SessionRole::Superuser))?;
            conn.execute("CREATE TABLE preserve(x)")?;
            conn.close()?;
        }
        let mut bytes = fs::read(&path)?;
        for version in [Version::Wal, Version::Legacy] {
            bytes[offset_of!(DatabaseHeader, read_version)] = version as u8;
            bytes[offset_of!(DatabaseHeader, write_version)] = version as u8;
            fs::write(&path, &bytes)?;
            assert!(matches!(open(text, false), Err(MVCCStatus::Invalid)));
            assert_eq!(fs::read(&path)?, bytes);
        }
        Ok(())
    }

    #[test]
    fn rejects_orphaned_logs_and_links() -> std::result::Result<(), Box<dyn Error>> {
        let root = tempfile::tempdir()?;
        let path = root.path().join("state.db");
        let text = path.to_str().ok_or("invalid path")?;
        let log = path.with_extension("db-log");
        fs::write(&log, b"orphan")?;
        assert!(matches!(open(text, true), Err(MVCCStatus::Invalid)));
        assert!(!path.try_exists()?);
        fs::remove_file(&log)?;
        symlink("absent", &log)?;
        assert!(matches!(open(text, true), Err(MVCCStatus::Invalid)));
        fs::remove_file(&log)?;
        symlink("absent", &path)?;
        assert!(matches!(open(text, true), Err(MVCCStatus::Invalid)));
        assert!(!root.path().join("absent").try_exists()?);
        Ok(())
    }

    #[test]
    fn refuses_reopening_until_the_last_connection_drops() -> std::result::Result<(), Box<dyn Error>>
    {
        let root = tempfile::tempdir()?;
        let path = root.path().join("kept.db");
        let text = path.to_str().ok_or("invalid path")?;
        let (db, conn) = open_connection(text)?;
        let alias = root.path().join("alias");
        symlink(root.path(), &alias)?;
        let alternate = alias.join("kept.db");
        assert!(matches!(
            open(alternate.to_str().ok_or("invalid alias")?, false),
            Err(MVCCStatus::Locked)
        ));
        drop(db);
        assert!(matches!(open(text, false), Err(MVCCStatus::Locked)));
        conn.core.close()?;
        drop(conn);
        drop(open(text, false).map_err(|code| format!("{code:?}"))?);
        Ok(())
    }

    #[test]
    fn recovery_requires_the_existing_pair() -> std::result::Result<(), Box<dyn Error>> {
        let root = tempfile::tempdir()?;
        let path = root.path().join("state.db");
        let text = path.to_str().ok_or("invalid path")?;
        let log = path.with_extension("db-log");
        let coordination = path.with_extension("db-tshm");
        assert!(matches!(open(text, false), Err(MVCCStatus::Invalid)));
        assert!(!path.try_exists()?);
        fs::write(&coordination, b"orphan")?;
        assert!(matches!(open(text, true), Err(MVCCStatus::Invalid)));
        fs::remove_file(&coordination)?;
        let db = open(text, true).map_err(|code| format!("{code:?}"))?;
        let conn = connect(&db).map_err(|code| format!("{code:?}"))?;
        conn.core
            .execute("CREATE TABLE keep(id INTEGER PRIMARY KEY)")?;
        conn.core.execute("INSERT INTO keep VALUES (1)")?;
        conn.core.close()?;
        drop(conn);
        drop(db);
        assert!(matches!(open(text, true), Err(MVCCStatus::Invalid)));
        symlink("missing", &coordination)?;
        assert!(matches!(open(text, false), Err(MVCCStatus::Invalid)));
        fs::remove_file(&coordination)?;
        for suffix in ["db-tshm", "db-shm", "db-journal"] {
            let foreign = path.with_extension(suffix);
            fs::write(&foreign, b"other")?;
            assert!(matches!(open(text, false), Err(MVCCStatus::Invalid)));
            assert_eq!(fs::read(&foreign)?, b"other");
            fs::remove_file(foreign)?;
        }
        let saved = root.path().join("saved");
        fs::rename(&log, &saved)?;
        let bytes = fs::read(&path)?;
        assert!(matches!(open(text, false), Err(MVCCStatus::Invalid)));
        assert!(!log.try_exists()?);
        assert_eq!(fs::read(&path)?, bytes);
        for partial in [&[1; LOG_HDR_SIZE - 1][..], &[0; LOG_HDR_SIZE][..]] {
            fs::write(&log, partial)?;
            assert!(matches!(open(text, false), Err(MVCCStatus::Invalid)));
            assert_eq!(fs::read(&log)?, partial);
            assert_eq!(fs::read(&path)?, bytes);
            fs::remove_file(&log)?;
        }
        fs::rename(saved, log)?;
        let db = open(text, false).map_err(|code| format!("{code:?}"))?;
        let conn = connect(&db).map_err(|code| format!("{code:?}"))?;
        assert_eq!(
            conn.core
                .prepare("SELECT id FROM keep")?
                .run_collect_rows()?,
            [[Value::from_i64(1)]]
        );
        conn.core.close()?;
        Ok(())
    }

    #[test]
    fn distinguishes_contention_from_owner_failures() {
        for (cause, status) in [
            (LimboError::Busy, MVCCStatus::Busy),
            (LimboError::BusySnapshot, MVCCStatus::BusySnapshot),
            (LimboError::WriteWriteConflict, MVCCStatus::WriteConflict),
            (LimboError::SchemaConflict, MVCCStatus::SchemaConflict),
            (LimboError::CommitDependencyAborted, MVCCStatus::Conflict),
            (
                LimboError::Constraint("duplicate".into()),
                MVCCStatus::Constraint,
            ),
            (
                LimboError::ConstraintViolation(Box::new(ConstraintViolation::new(
                    ConstraintKind::Unique,
                    "duplicate".into(),
                ))),
                MVCCStatus::Constraint,
            ),
            (
                LimboError::ForeignKeyConstraint("missing".into()),
                MVCCStatus::Constraint,
            ),
            (
                LimboError::InvalidTextRepresentation("x".into()),
                MVCCStatus::Constraint,
            ),
            (
                LimboError::NumberOutOfRange("x".into()),
                MVCCStatus::Constraint,
            ),
            (LimboError::DivisionByZero, MVCCStatus::Constraint),
            (LimboError::DatatypeMismatch, MVCCStatus::Invalid),
            (
                LimboError::UndefinedColumn("missing".into()),
                MVCCStatus::Invalid,
            ),
            (
                LimboError::NoActiveTransaction { op: "commit" },
                MVCCStatus::Invalid,
            ),
            (LimboError::TransactionAlreadyActive, MVCCStatus::Invalid),
            (LimboError::LockingError("held".into()), MVCCStatus::Locked),
            (
                LimboError::StatementsInProgress("commit"),
                MVCCStatus::Fatal,
            ),
            (LimboError::NotADB, MVCCStatus::Fatal),
        ] {
            assert_eq!(MVCCStatus::from(cause), status);
        }
        for kind in [
            ConstraintKind::PrimaryKey,
            ConstraintKind::Unique,
            ConstraintKind::ForeignKey,
            ConstraintKind::NotNull,
            ConstraintKind::Check,
            ConstraintKind::Trigger,
            ConstraintKind::Datatype,
            ConstraintKind::Other,
        ] {
            let violation = ConstraintViolation::new(kind, "rejected".into());
            assert_eq!(
                MVCCStatus::from(LimboError::ConstraintViolation(Box::new(violation))),
                MVCCStatus::Constraint
            );
        }
    }

    #[test]
    fn classifies_database_constraint_failures() -> std::result::Result<(), Box<dyn Error>> {
        let root = tempfile::tempdir()?;
        let path = root.path().join("constraints.db");
        let text = path.to_str().ok_or("invalid path")?;
        let (_db, ref connection) = open_connection(text)?;
        assert_eq!(
            run_sql(
                connection,
                c"INSERT INTO evidence(id, digest) VALUES (NULL, x'01')"
            ),
            MVCCStatus::Constraint
        );
        assert_eq!(
            run_sql(
                connection,
                c"CREATE TABLE strict(id INTEGER PRIMARY KEY, digest BLOB CHECK(length(digest) = 1))"
            ),
            MVCCStatus::OK
        );
        assert_eq!(
            run_sql(connection, c"INSERT INTO strict VALUES (1, x'01')"),
            MVCCStatus::OK
        );
        assert_eq!(
            run_sql(connection, c"INSERT INTO strict VALUES (1, x'02')"),
            MVCCStatus::Constraint
        );
        assert_eq!(
            run_sql(connection, c"INSERT INTO strict VALUES (2, x'0102')"),
            MVCCStatus::Constraint
        );
        connection.core.close()?;
        Ok(())
    }

    #[test]
    fn invalid_arguments_never_publish_handles() {
        let mut out = ptr::dangling_mut();
        for path in [ptr::null(), c"relative.db".as_ptr(), c"\xff".as_ptr()] {
            // SAFETY: Valid terminated input or null, with a private output.
            let status = unsafe { isomer_mvcc_open_v2(path, 1, &raw mut out) };
            assert_eq!(status, MVCCStatus::Invalid);
            assert!(out.is_null());
        }
        // SAFETY: A null handle yields the designated failure sentinel.
        assert_eq!(unsafe { isomer_mvcc_autocommit(ptr::null()) }, 2);
        // SAFETY: A null handle yields the designated failure sentinel.
        assert_eq!(unsafe { isomer_mvcc_changes(ptr::null()) }, -1);
    }

    #[test]
    fn checkpoint_requires_complete_wal_accounting() {
        let row = |values: [i64; 3]| values.map(Value::from_i64).to_vec();
        assert_eq!(checkpoint_result(&[row([0, 0, 0])]), Ok(()));
        assert_eq!(checkpoint_result(&[row([0, 3, 3])]), Ok(()));
        assert_eq!(checkpoint_result(&[row([1, 3, 2])]), Err(MVCCStatus::Busy));
        for invalid in [
            vec![],
            vec![vec![]],
            vec![row([0, 0, 0]), row([0, 0, 0])],
            vec![row([0, -1, -1])],
            vec![row([0, 3, 2])],
            vec![row([0, 2, 3])],
            vec![row([2, 0, 0])],
            vec![vec![Value::from_i64(0), Value::Null, Value::Null]],
        ] {
            assert_eq!(checkpoint_result(&invalid), Err(MVCCStatus::Fatal));
        }
    }

    #[test]
    fn checkpoint_requires_present_empty_wal_and_log() -> std::result::Result<(), Box<dyn Error>> {
        let root = tempfile::tempdir()?;
        let path = root.path().join("evidence.db");
        assert_eq!(checkpoint_files(&path), Err(MVCCStatus::Fatal));
        fs::write(path.with_extension("db-wal"), b"")?;
        assert_eq!(checkpoint_files(&path), Err(MVCCStatus::Fatal));
        fs::write(path.with_extension("db-log"), b"")?;
        assert_eq!(checkpoint_files(&path), Ok(()));
        fs::write(path.with_extension("db-wal"), b"frame")?;
        assert_eq!(checkpoint_files(&path), Err(MVCCStatus::Fatal));
        fs::write(path.with_extension("db-wal"), b"")?;
        fs::write(path.with_extension("db-log"), b"header")?;
        assert_eq!(checkpoint_files(&path), Err(MVCCStatus::Fatal));
        fs::remove_file(path.with_extension("db-log"))?;
        symlink(path.with_extension("db-wal"), path.with_extension("db-log"))?;
        assert_eq!(checkpoint_files(&path), Err(MVCCStatus::Fatal));
        Ok(())
    }

    #[test]
    fn checkpoint_reclaims_log_and_rejects_invalid_calls() -> std::result::Result<(), Box<dyn Error>>
    {
        let root = tempfile::tempdir()?;
        let path = root.path().join("evidence.db");
        let text = path.to_str().ok_or("invalid path")?;
        let (db, ref writer) = open_connection(text)?;
        // SAFETY: A null handle yields the designated failure sentinel.
        assert_eq!(unsafe { isomer_mvcc_log_bytes(ptr::null()) }, -1);
        // SAFETY: A null handle yields the designated failure sentinel.
        assert_eq!(unsafe { isomer_mvcc_checkpoint_threshold(ptr::null()) }, -1);
        assert_eq!(
            // SAFETY: A null connection yields the designated failure status.
            unsafe { isomer_mvcc_checkpoint(ptr::null()) },
            MVCCStatus::Invalid
        );

        let threshold = checkpoint_threshold(&db);
        assert_eq!(threshold, OWNER_CHECKPOINT_LIMIT);
        assert_eq!(OWNER_CHECKPOINT_LIMIT, DEFAULT_LOG_CHECKPOINT_THRESHOLD);
        assert_eq!(
            run_sql(
                writer,
                c"PRAGMA mvcc_checkpoint_threshold = 1; BEGIN CONCURRENT"
            ),
            MVCCStatus::Invalid
        );
        assert!(writer.core.get_auto_commit());
        writer
            .core
            .execute("PRAGMA mvcc_checkpoint_threshold = 1")?;
        assert_eq!(checkpoint_threshold(&db), -1);
        writer.core.disable_mvcc_auto_checkpoint()?;
        assert_eq!(checkpoint_threshold(&db), threshold);
        for enabled in [0, 1, threshold, -1] {
            let sql = CString::new(format!("PRAGMA mvcc_checkpoint_threshold = {enabled}"))?;
            assert_eq!(run_sql(writer, &sql), MVCCStatus::Invalid);
            assert_eq!(checkpoint_threshold(&db), threshold);
            assert_eq!(
                writer.core.pragma_query("mvcc_checkpoint_threshold")?,
                [[Value::from_i64(-1)]]
            );
        }

        let insert = c"INSERT INTO evidence(id, digest) VALUES (?, ?)";
        assert_eq!(write_blob(writer, insert, b"base", b"base"), MVCCStatus::OK);
        let committed = log_bytes(&db);
        assert!(committed > 0);

        writer.core.execute("BEGIN")?;
        assert_eq!(
            write_blob(writer, insert, b"active", b"active"),
            MVCCStatus::OK
        );
        assert_eq!(checkpoint_status(writer), MVCCStatus::Invalid);
        writer.core.execute("ROLLBACK")?;

        let holder = connect(&db).map_err(|code| format!("{code:?}"))?;
        holder.core.execute("BEGIN")?;
        assert_eq!(
            write_blob(&holder, insert, b"held", b"held"),
            MVCCStatus::OK
        );
        assert_eq!(checkpoint_status(writer), MVCCStatus::Busy);
        assert_eq!(log_bytes(&db), committed);
        holder.core.execute("COMMIT")?;
        assert_eq!(checkpoint_status(writer), MVCCStatus::OK);
        assert_eq!(log_bytes(&db), 0);
        assert_eq!(fs::metadata(path.with_extension("db-log"))?.len(), 0);
        assert_eq!(fs::metadata(path.with_extension("db-wal"))?.len(), 0);
        holder.core.close()?;
        writer.core.close()?;
        Ok(())
    }

    #[test]
    fn rejects_forbidden_caller_sql_before_prepare() -> std::result::Result<(), Box<dyn Error>> {
        let root = tempfile::tempdir()?;
        let path = root.path().join("evidence.db");
        let text = path.to_str().ok_or("invalid path")?;
        let (db, ref connection) = open_connection(text)?;
        let forbidden = [
            "PRAGMA mvcc_checkpoint_threshold = 0",
            "PRAGMA mvcc_checkpoint_threshold = 1",
            "PRAGMA mvcc_checkpoint_threshold = -1",
            "PRAGMA synchronous = OFF",
            "PRAGMA fullfsync = OFF",
            "PRAGMA journal_mode = wal",
            "ATTACH DATABASE ':memory:' AS other",
            "DETACH DATABASE other",
            "VACUUM",
            "EXPLAIN PRAGMA synchronous = OFF",
            "EXPLAIN QUERY PLAN PRAGMA synchronous = OFF",
        ];
        let synchronous = connection.core.pragma_query("synchronous")?;
        let fullfsync = connection.core.pragma_query("fullfsync")?;
        let core_threshold = connection.core.pragma_query("mvcc_checkpoint_threshold")?;
        assert_eq!(synchronous, [[Value::from_i64(SyncMode::Full as i64)]]);
        assert_eq!(core_threshold, [[Value::from_i64(-1)]]);
        assert_eq!(checkpoint_threshold(&db), OWNER_CHECKPOINT_LIMIT);
        for sql in forbidden {
            assert!(SqliteDialect.parse(sql)?.0.is_some(), "{sql}");
            assert_eq!(
                validate_caller_sql(sql, true),
                Err(MVCCStatus::Invalid),
                "{sql}"
            );
            assert_eq!(
                validate_caller_sql(sql, false),
                Err(MVCCStatus::Invalid),
                "{sql}"
            );
            let sql_c = CString::new(sql)?;
            assert_eq!(run_sql(connection, &sql_c), MVCCStatus::Invalid, "{sql}");
            assert_eq!(
                write_blob(connection, &sql_c, b"key", b"value"),
                MVCCStatus::Invalid,
                "{sql}"
            );
            let mut output = [0xA5u8; 8];
            assert_eq!(
                read_blob(connection, &sql_c, b"key", &mut output),
                MVCCStatus::Invalid,
                "{sql}"
            );
            assert_eq!(output, [0xA5u8; 8], "{sql}");
            let mut written = u64::MAX;
            assert_eq!(
                read_bounded_blob(connection, &sql_c, b"key", &mut output, &mut written),
                MVCCStatus::Invalid,
                "{sql}"
            );
            assert_eq!(written, 0, "{sql}");
            assert_eq!(output, [0xA5u8; 8], "{sql}");
            assert_eq!(connection.core.pragma_query("synchronous")?, synchronous);
            assert_eq!(connection.core.pragma_query("fullfsync")?, fullfsync);
            assert_eq!(
                connection.core.pragma_query("mvcc_checkpoint_threshold")?,
                core_threshold
            );
            assert_eq!(checkpoint_threshold(&db), OWNER_CHECKPOINT_LIMIT);
        }
        assert_eq!(
            run_sql(
                connection,
                c"INSERT INTO evidence(id, digest) VALUES (x'01', x'02'); PRAGMA synchronous = OFF"
            ),
            MVCCStatus::Invalid
        );
        assert_eq!(
            connection
                .core
                .prepare("SELECT * FROM evidence")?
                .run_collect_rows()?,
            Vec::<Vec<Value>>::new()
        );
        connection.core.close()?;
        Ok(())
    }

    #[test]
    fn poisoned_handles_fail_closed() -> std::result::Result<(), Box<dyn Error>> {
        let root = tempfile::tempdir()?;
        let path = root.path().join("evidence.db");
        let text = path.to_str().ok_or("invalid path")?;
        let (db, writer) = open_connection(text)?;
        let holder = connect(&db).map_err(|code| format!("{code:?}"))?;
        assert_eq!(checkpoint_status(&writer), MVCCStatus::OK);
        let wal = path.with_extension("db-wal");
        fs::remove_file(&wal)?;
        fs::create_dir(&wal)?;
        assert_eq!(checkpoint_status(&writer), MVCCStatus::Fatal);
        assert!(db.is_poisoned() && writer.is_poisoned() && holder.is_poisoned());
        assert_eq!(log_bytes(&db), -1);
        assert_eq!(checkpoint_threshold(&db), -1);
        assert!(matches!(connect(&db), Err(MVCCStatus::Fatal)));
        let insert = c"INSERT INTO evidence(id, digest) VALUES (?, ?)";
        let select = c"SELECT digest FROM evidence WHERE id = ?";
        for connection in [&writer, &holder] {
            assert_eq!(run_sql(connection, c"SELECT 1"), MVCCStatus::Fatal);
            assert_eq!(
                write_blob(connection, insert, b"key", b"value"),
                MVCCStatus::Fatal
            );
            let mut output = [0xA5u8; 8];
            assert_eq!(
                read_blob(connection, select, b"key", &mut output),
                MVCCStatus::Fatal
            );
            assert_eq!(output, [0xA5u8; 8]);
            let mut written = u64::MAX;
            assert_eq!(
                read_bounded_blob(connection, select, b"key", &mut output, &mut written),
                MVCCStatus::Fatal
            );
            assert_eq!(written, 0);
            assert_eq!(output, [0xA5u8; 8]);
            assert_eq!(checkpoint_status(connection), MVCCStatus::Fatal);
        }
        Ok(())
    }

    #[cfg(target_vendor = "apple")]
    struct SyncRecorder {
        syncs: std::sync::Mutex<Vec<FileSyncType>>,
    }

    #[cfg(target_vendor = "apple")]
    impl File for SyncRecorder {
        fn lock_file(&self, _exclusive: bool) -> turso_core::Result<()> {
            Ok(())
        }

        fn unlock_file(&self) -> turso_core::Result<()> {
            Ok(())
        }

        fn pread(&self, _pos: u64, _c: Completion) -> turso_core::Result<Completion> {
            Err(LimboError::InternalError("sync recorder".to_string()))
        }

        fn pwrite(
            &self,
            _pos: u64,
            _buffer: Arc<Buffer>,
            _c: Completion,
        ) -> turso_core::Result<Completion> {
            Err(LimboError::InternalError("sync recorder".to_string()))
        }

        fn sync(&self, c: Completion, sync_type: FileSyncType) -> turso_core::Result<Completion> {
            self.syncs
                .lock()
                .map_err(|_| LimboError::InternalError("sync recorder".to_string()))?
                .push(sync_type);
            c.complete(0);
            Ok(c)
        }

        fn size(&self) -> turso_core::Result<u64> {
            Ok(0)
        }

        fn truncate(&self, _len: u64, _c: Completion) -> turso_core::Result<Completion> {
            Err(LimboError::InternalError("sync recorder".to_string()))
        }
    }

    #[cfg(target_vendor = "apple")]
    #[test]
    fn fullfsync_file_promotes_fsync() -> std::result::Result<(), Box<dyn Error>> {
        let recorder = Arc::new(SyncRecorder {
            syncs: std::sync::Mutex::new(Vec::new()),
        });
        let cloned = Arc::clone(&recorder);
        let file: Arc<dyn File> = cloned;
        let full = FullFsyncFile(file);
        drop(full.sync(Completion::new_write(|_| {}), FileSyncType::Fsync)?);
        drop(full.sync(Completion::new_write(|_| {}), FileSyncType::FullFsync)?);
        let syncs = recorder
            .syncs
            .lock()
            .map_err(|_| std::io::Error::other("sync recorder lock poisoned"))?;
        let expected = [FileSyncType::FullFsync, FileSyncType::FullFsync];
        assert_eq!(syncs.as_slice(), expected.as_slice());
        Ok(())
    }

    fn fixture_bytes(path: &Path) -> std::io::Result<Vec<(OsString, Vec<u8>)>> {
        let mut files = Vec::new();
        for entry in fs::read_dir(path)? {
            let entry = entry?;
            if entry.file_type()?.is_file() {
                files.push((entry.file_name(), fs::read(entry.path())?));
            }
        }
        files.sort();
        Ok(files)
    }

    fn verify_fixture_history(
        connection: &ConnectionHandle,
        winner: Option<(i64, u8)>,
        post: bool,
    ) -> std::result::Result<(), Box<dyn Error>> {
        let mut claims = vec![vec![
            Value::from_text("dist"),
            winner.map_or(Value::Null, |(attempt, _)| Value::from_i64(attempt)),
        ]];
        let mut products = Vec::new();
        let mut observations = Vec::new();
        if let Some((attempt, label)) = winner {
            let id = Value::from_i64(attempt);
            products.push(vec![id.clone(), Value::from_text(format!("value-{label}"))]);
            for (ordinal, name) in [(0, "input"), (1, "child")] {
                observations.push(vec![
                    id.clone(),
                    Value::from_i64(ordinal),
                    Value::from_text(format!("{name}-{label}")),
                ]);
            }
        }
        if post {
            let id = Value::from_i64(3);
            claims.push(vec![Value::from_text("post"), id.clone()]);
            products.push(vec![id.clone(), Value::from_text("value-post")]);
            observations.push(vec![id, Value::from_i64(0), Value::from_text("input-post")]);
        }
        assert_eq!(
            connection
                .core
                .prepare("SELECT destination,holder FROM claim ORDER BY destination")?
                .run_collect_rows()?,
            claims
        );
        assert_eq!(
            connection
                .core
                .prepare("SELECT attempt,value FROM product ORDER BY attempt")?
                .run_collect_rows()?,
            products
        );
        assert_eq!(
            connection
                .core
                .prepare("SELECT attempt,ordinal,answer FROM observation ORDER BY attempt,ordinal")?
                .run_collect_rows()?,
            observations
        );
        Ok(())
    }

    #[test]
    #[ignore = "requires ISOMER_OWNER_FIXTURE_DIR containing sync-winner-1 and sync-winner-2"]
    #[allow(
        clippy::print_stdout,
        reason = "the ignored fixture test reports its evidence directory and winner"
    )]
    fn bridge_reopens_saved_sync_fixtures() -> std::result::Result<(), Box<dyn Error>> {
        let directory = std::path::PathBuf::from(std::env::var("ISOMER_OWNER_FIXTURE_DIR")?);
        for winner in [1u8, 2] {
            let source = directory.join(format!("sync-winner-{winner}"));
            let original = fixture_bytes(&source)?;
            let root = tempfile::tempdir()?;
            for (name, bytes) in &original {
                fs::write(root.path().join(name), bytes)?;
            }
            let path = root.path().join("journal.db");
            let text = path.to_str().ok_or("invalid fixture path")?;
            let db = open(text, false).map_err(|code| format!("{code:?}"))?;
            let conn = connect(&db).map_err(|code| format!("{code:?}"))?;
            verify_fixture_history(&conn, Some((i64::from(winner), winner)), false)?;
            assert_eq!(run_sql(&conn, c"BEGIN CONCURRENT"), MVCCStatus::OK);
            assert_eq!(
                run_sql(
                    &conn,
                    c"INSERT INTO claim VALUES('post', 3); INSERT INTO product VALUES(3, 'value-post'); INSERT INTO observation VALUES(3, 0, 'input-post')"
                ),
                MVCCStatus::OK
            );
            assert_eq!(run_sql(&conn, c"COMMIT"), MVCCStatus::OK);
            let committed = log_bytes(&db);
            assert!(committed > 0, "fresh write must enter the log");
            assert_eq!(checkpoint_status(&conn), MVCCStatus::OK);
            assert_eq!(log_bytes(&db), 0);
            conn.core.close()?;
            drop(conn);
            drop(db);

            let reopened = open(text, false).map_err(|code| format!("{code:?}"))?;
            let verified = connect(&reopened).map_err(|code| format!("{code:?}"))?;
            verify_fixture_history(&verified, Some((i64::from(winner), winner)), true)?;
            assert_eq!(
                fixture_bytes(&source)?,
                original,
                "fixture evidence changed"
            );
            let directory_display = directory.display();
            println!("recovered sync-winner-{winner} from {directory_display}");
            verified.core.close()?;
            drop(verified);
            drop(reopened);
        }
        Ok(())
    }

    struct CommitFailFile {
        inner: Arc<dyn File>,
        fail_write: Arc<AtomicBool>,
        fail_sync: Arc<AtomicBool>,
    }

    impl File for CommitFailFile {
        fn lock_file(&self, exclusive: bool) -> turso_core::Result<()> {
            self.inner.lock_file(exclusive)
        }
        fn unlock_file(&self) -> turso_core::Result<()> {
            self.inner.unlock_file()
        }
        fn pread(&self, pos: u64, c: Completion) -> turso_core::Result<Completion> {
            self.inner.pread(pos, c)
        }
        fn pwrite(
            &self,
            pos: u64,
            buffer: Arc<Buffer>,
            c: Completion,
        ) -> turso_core::Result<Completion> {
            if self.fail_write.load(Ordering::Acquire) {
                return Err(turso_core::io_error(
                    std::io::ErrorKind::Other.into(),
                    "injected log write",
                ));
            }
            self.inner.pwrite(pos, buffer, c)
        }
        fn pwritev(
            &self,
            pos: u64,
            buffers: Vec<Arc<Buffer>>,
            c: Completion,
        ) -> turso_core::Result<Completion> {
            if self.fail_write.load(Ordering::Acquire) {
                return Err(turso_core::io_error(
                    std::io::ErrorKind::Other.into(),
                    "injected log writev",
                ));
            }
            self.inner.pwritev(pos, buffers, c)
        }
        fn sync(&self, c: Completion, sync_type: FileSyncType) -> turso_core::Result<Completion> {
            if self.fail_sync.load(Ordering::Acquire) {
                return Err(turso_core::io_error(
                    std::io::ErrorKind::Other.into(),
                    "injected log sync",
                ));
            }
            self.inner.sync(c, sync_type)
        }
        fn truncate(&self, len: u64, c: Completion) -> turso_core::Result<Completion> {
            self.inner.truncate(len, c)
        }
        fn size(&self) -> turso_core::Result<u64> {
            self.inner.size()
        }
    }

    struct CommitFailIO {
        platform: PlatformIO,
        fail_write: Arc<AtomicBool>,
        fail_sync: Arc<AtomicBool>,
    }

    impl Clock for CommitFailIO {
        fn current_time_monotonic(&self) -> MonotonicInstant {
            self.platform.current_time_monotonic()
        }
        fn current_time_wall_clock(&self) -> WallClockInstant {
            self.platform.current_time_wall_clock()
        }
    }

    impl IO for CommitFailIO {
        fn open_file(
            &self,
            path: &str,
            flags: OpenFlags,
            direct: bool,
        ) -> turso_core::Result<Arc<dyn File>> {
            let inner = self.platform.open_file(path, flags, direct)?;
            if Path::new(path)
                .extension()
                .is_some_and(|ext| ext == "db-log")
            {
                return Ok(Arc::new(CommitFailFile {
                    inner,
                    fail_write: Arc::clone(&self.fail_write),
                    fail_sync: Arc::clone(&self.fail_sync),
                }));
            }
            Ok(inner)
        }
        fn remove_file(&self, path: &str) -> turso_core::Result<()> {
            self.platform.remove_file(path)
        }
    }

    #[test]
    fn commit_io_failure_poisons_handle_and_reopen_recovers()
    -> std::result::Result<(), Box<dyn Error>> {
        for inject_sync in [false, true] {
            let root = tempfile::tempdir()?;
            let path = root.path().join("commit-fail.db");
            let text = path.to_str().ok_or("invalid path")?;
            let fail_write = Arc::new(AtomicBool::new(false));
            let fail_sync = Arc::new(AtomicBool::new(false));
            let io = Arc::new(CommitFailIO {
                platform: PlatformIO::new()?,
                fail_write: Arc::clone(&fail_write),
                fail_sync: Arc::clone(&fail_sync),
            });
            let core = Database::open(io, text, OpenOptions::new(Arc::new(SqliteDialect)))?;
            let lock = fs::File::open(root.path())?;
            let db = DatabaseHandle {
                core,
                root: Arc::new(lock),
                poisoned: Arc::new(AtomicBool::new(false)),
            };
            let conn = connect(&db).map_err(|code| format!("{code:?}"))?;
            conn.core.execute("PRAGMA journal_mode = mvcc")?;
            conn.core.disable_mvcc_auto_checkpoint()?;
            assert_eq!(
                run_sql(
                    &conn,
                    c"CREATE TABLE keep(id BLOB PRIMARY KEY, val BLOB NOT NULL)"
                ),
                MVCCStatus::OK
            );
            assert_eq!(
                write_blob(
                    &conn,
                    c"INSERT INTO keep(id, val) VALUES (?, ?)",
                    b"base",
                    b"ok"
                ),
                MVCCStatus::OK
            );
            assert_eq!(run_sql(&conn, c"BEGIN CONCURRENT"), MVCCStatus::OK);
            assert_eq!(
                write_blob(
                    &conn,
                    c"INSERT INTO keep(id, val) VALUES (?, ?)",
                    b"fail",
                    b"bad"
                ),
                MVCCStatus::OK
            );
            if inject_sync {
                fail_sync.store(true, Ordering::Release);
            } else {
                fail_write.store(true, Ordering::Release);
            }
            assert_eq!(run_sql(&conn, c"COMMIT"), MVCCStatus::Fatal);
            assert!(db.is_poisoned());
            assert_eq!(log_bytes(&db), -1);
            assert_eq!(checkpoint_threshold(&db), -1);
            assert_eq!(run_sql(&conn, c"SELECT 1"), MVCCStatus::Fatal);
            assert!(matches!(connect(&db), Err(MVCCStatus::Fatal)));
            fail_write.store(false, Ordering::Release);
            fail_sync.store(false, Ordering::Release);
            drop(conn);
            drop(db);

            let reopened = open(text, false).map_err(|code| format!("{code:?}"))?;
            let verified = connect(&reopened).map_err(|code| format!("{code:?}"))?;
            let mut out = [0u8; 2];
            assert_eq!(
                read_blob(
                    &verified,
                    c"SELECT val FROM keep WHERE id = ?",
                    b"base",
                    &mut out
                ),
                MVCCStatus::OK
            );
            assert_eq!(&out, b"ok");
            let mut failed = [0u8; 3];
            let failed_status = read_blob(
                &verified,
                c"SELECT val FROM keep WHERE id = ?",
                b"fail",
                &mut failed,
            );
            if inject_sync {
                // The log frame reached the OS page cache before sync failed, so
                // reopening the process still observes the unacknowledged row.
                assert_eq!(failed_status, MVCCStatus::OK);
                assert_eq!(&failed, b"bad");
            } else {
                assert_eq!(failed_status, MVCCStatus::Missing);
            }
            verified.core.close()?;
        }
        Ok(())
    }

    #[test]
    fn workspace_turso_lockfile_versions_match_core() -> std::result::Result<(), Box<dyn Error>> {
        let lock = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../Cargo.lock");
        let text = fs::read_to_string(&lock)?;
        let mut versions = Vec::new();
        let mut current: Option<String> = None;
        for line in text.lines() {
            if line == "[[package]]" {
                current = None;
            } else if let Some(name) = line
                .strip_prefix("name = \"")
                .and_then(|rest| rest.strip_suffix('"'))
            {
                current = name.starts_with("turso_").then(|| name.to_string());
            } else if let (Some(name), Some(version)) = (
                current.as_ref(),
                line.strip_prefix("version = \"")
                    .and_then(|rest| rest.strip_suffix('"')),
            ) {
                versions.push((name.clone(), version.to_string()));
                current = None;
            }
        }
        assert!(
            versions.len() >= 6,
            "expected at least 6 turso_* packages in Cargo.lock, found {}",
            versions.len()
        );
        let core_version = versions
            .iter()
            .find(|(name, _)| name == "turso_core")
            .map(|(_, version)| version.as_str())
            .ok_or("missing turso_core in Cargo.lock")?;
        for (name, version) in &versions {
            assert_eq!(
                version, core_version,
                "{name} version {version} diverged from turso_core {core_version}"
            );
        }
        Ok(())
    }

    fn push_param_text(buf: &mut Vec<u8>, text: &str) -> std::result::Result<(), Box<dyn Error>> {
        buf.push(2);
        buf.extend_from_slice(&u32::try_from(text.len())?.to_be_bytes());
        buf.extend_from_slice(text.as_bytes());
        Ok(())
    }

    fn push_param_int(buf: &mut Vec<u8>, value: i64) {
        buf.push(1);
        buf.extend_from_slice(&value.to_be_bytes());
    }

    #[test]
    fn exec_params_and_query_rows_handle_typed_columns_and_check_constraints()
    -> std::result::Result<(), Box<dyn Error>> {
        let root = tempfile::tempdir()?;
        let path = root.path().join("typed-sql.db");
        let text = path.to_str().ok_or("invalid path")?;
        let db = open(text, true).map_err(|code| format!("{code:?}"))?;
        let conn = connect(&db).map_err(|code| format!("{code:?}"))?;
        assert_eq!(
            run_sql(
                &conn,
                c"CREATE TABLE item(id TEXT PRIMARY KEY, qty INTEGER NOT NULL CHECK(qty >= 0), label TEXT, raw BLOB)"
            ),
            MVCCStatus::OK
        );

        let mut p1 = 4u32.to_be_bytes().to_vec();
        push_param_text(&mut p1, "alpha")?;
        push_param_int(&mut p1, 42);
        p1.push(0); // NULL
        p1.push(3); // BLOB
        p1.extend_from_slice(&2u32.to_be_bytes());
        p1.extend_from_slice(&[0xDE, 0xAD]);
        exec_params(
            &conn,
            "INSERT INTO item(id, qty, label, raw) VALUES(?1, ?2, ?3, ?4)",
            &p1,
        )
        .map_err(|code| format!("{code:?}"))?;

        let mut bad = 2u32.to_be_bytes().to_vec();
        push_param_text(&mut bad, "beta")?;
        push_param_int(&mut bad, -1);
        assert!(
            exec_params(&conn, "INSERT INTO item(id, qty) VALUES(?1, ?2)", &bad).is_err(),
            "negative qty must violate CHECK constraint"
        );

        let mut q = 1u32.to_be_bytes().to_vec();
        push_param_text(&mut q, "alpha")?;
        let encoded = query_rows(
            &conn,
            "SELECT id, qty, label, raw FROM item WHERE id = ?1",
            &q,
            4096,
        )
        .map_err(|code| format!("{code:?}"))?;
        assert_eq!(u32::from_be_bytes(encoded[0..4].try_into()?), 1);
        assert_eq!(u32::from_be_bytes(encoded[4..8].try_into()?), 4);
        let mut expected = vec![0, 0, 0, 1, 0, 0, 0, 4];
        push_param_text(&mut expected, "alpha")?;
        push_param_int(&mut expected, 42);
        expected.push(0);
        expected.push(3);
        expected.extend_from_slice(&2u32.to_be_bytes());
        expected.extend_from_slice(&[0xDE, 0xAD]);
        assert_eq!(encoded, expected);

        assert_eq!(
            query_rows(
                &conn,
                "SELECT id, qty, label, raw FROM item WHERE id = ?1",
                &q,
                16,
            ),
            Err(MVCCStatus::Invalid)
        );
        conn.core.close()?;
        Ok(())
    }
}
