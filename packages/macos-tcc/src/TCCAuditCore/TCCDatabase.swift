import Foundation
import SQLite3

/// Read-only adapter for the macOS system TCC SQLite database.
///
/// The system database at `/Library/Application Support/com.apple.TCC/TCC.db`
/// is SIP-protected against writes and gated for reads by Full Disk Access;
/// this adapter opens it exclusively with `SQLITE_OPEN_READONLY`.
public enum TCCDatabase {
  /// Canonical location of the macOS system TCC database.
  public static let defaultURL = URL(
    fileURLWithPath: "/Library/Application Support/com.apple.TCC/TCC.db"
  )

  private static let readSQL =
    "SELECT service, client_type, auth_value, client FROM access ORDER BY service, client"
  private static let serviceColumnIndex: Int32 = 0
  private static let clientTypeColumnIndex: Int32 = 1
  private static let authValueColumnIndex: Int32 = 2
  private static let clientColumnIndex: Int32 = 3

  /// Reads all rows from a TCC database in read-only mode.
  ///
  /// - Parameter url: Path to the SQLite database (defaults to `defaultURL`).
  /// - Returns: A snapshot containing decoded entries and any unrecognized
  ///   rows.
  /// - Throws: `TCCDatabaseError` if the database cannot be opened or queried.
  public static func readSnapshot(at url: URL = defaultURL) throws -> TCCSnapshot {
    let database = try openReadOnly(at: url)
    defer {
      sqlite3_close(database)
    }

    var statement: OpaquePointer?
    let prepareCode = sqlite3_prepare_v2(database, readSQL, -1, &statement, nil)
    guard prepareCode == SQLITE_OK, let prepared = statement else {
      throw TCCDatabaseError.prepareFailed(
        code: prepareCode,
        message: sqliteMessage(from: database),
      )
    }
    defer {
      sqlite3_finalize(prepared)
    }

    return try collectRows(from: prepared, database: database)
  }

  /// Classifies one raw `access` row without throwing on non-conforming
  /// columns.
  ///
  /// - Parameters:
  ///   - service: Raw `service` column value.
  ///   - clientType: Raw `client_type` column value.
  ///   - authValue: Raw `auth_value` column value.
  ///   - client: Raw `client` column value.
  /// - Returns: Either `.known` or `.unrecognized`.
  public static func classifyRow(
    service: SQLiteValue,
    clientType: SQLiteValue,
    authValue: SQLiteValue,
    client: SQLiteValue,
  ) -> TCCRowClassification {
    let reason: String
    if case .text(let serviceText) = service, case .text(let clientText) = client {
      if case .integer(let rawKind) = clientType, case .integer(let rawAuth) = authValue {
        if let decoded = decodeKnownEntry(
          serviceText: serviceText,
          rawKind: rawKind,
          rawAuth: rawAuth,
          clientText: clientText,
        ) {
          return .known(decoded)
        }
        reason = "unknown service, client kind, or auth value"
      } else {
        reason = "client_type and auth_value must be integer columns"
      }
    } else {
      reason = "service and client must be text columns"
    }

    return .unrecognized(
      TCCUnrecognizedEntry(
        serviceKey: service.diagnosticString,
        clientType: clientType.diagnosticString,
        authValue: authValue.diagnosticString,
        client: client.diagnosticString,
        reason: reason,
      )
    )
  }

  private static func openReadOnly(at url: URL) throws -> OpaquePointer {
    let path = url.path
    let encodedPath = path.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? path
    let uri = "file:\(encodedPath)?mode=ro"

    var handle: OpaquePointer?
    let openCode = sqlite3_open_v2(uri, &handle, SQLITE_OPEN_READONLY | SQLITE_OPEN_URI, nil)
    guard openCode == SQLITE_OK, let database = handle else {
      let message = sqliteMessage(from: handle)
      if let handle {
        sqlite3_close(handle)
      }
      throw TCCDatabaseError.openFailed(path: path, code: openCode, message: message)
    }
    return database
  }

  private static func collectRows(
    from statement: OpaquePointer,
    database: OpaquePointer,
  ) throws -> TCCSnapshot {
    var entries: [TCCEntry] = []
    var unrecognized: [TCCUnrecognizedEntry] = []

    while true {
      let stepCode = sqlite3_step(statement)
      if stepCode == SQLITE_DONE {
        break
      }
      guard stepCode == SQLITE_ROW else {
        throw TCCDatabaseError.stepFailed(code: stepCode, message: sqliteMessage(from: database))
      }

      let classification = classifyRow(
        service: columnValue(statement, index: serviceColumnIndex),
        clientType: columnValue(statement, index: clientTypeColumnIndex),
        authValue: columnValue(statement, index: authValueColumnIndex),
        client: columnValue(statement, index: clientColumnIndex),
      )
      switch classification {
      case .known(let entry):
        entries.append(entry)

      case .unrecognized(let unknown):
        unrecognized.append(unknown)
      }
    }

    return TCCSnapshot(entries: entries, unrecognized: unrecognized)
  }

  private static func decodeKnownEntry(
    serviceText: String,
    rawKind: Int64,
    rawAuth: Int64,
    clientText: String,
  ) -> TCCEntry? {
    guard
      let decodedService = TCCService(rawValue: serviceText),
      let decodedKind = TCCClientKind(rawValue: Int(rawKind)),
      let decodedAuth = TCCAuth(rawValue: Int(rawAuth))
    else {
      return nil
    }
    return TCCEntry(
      service: decodedService,
      kind: decodedKind,
      auth: decodedAuth,
      client: clientText,
    )
  }

  private static func columnValue(_ statement: OpaquePointer, index: Int32) -> SQLiteValue {
    switch sqlite3_column_type(statement, index) {
    case SQLITE_INTEGER:
      .integer(sqlite3_column_int64(statement, index))

    case SQLITE_FLOAT:
      .real(sqlite3_column_double(statement, index))

    case SQLITE_TEXT:
      if let pointer = sqlite3_column_text(statement, index) {
        .text(String(cString: pointer))
      } else {
        .text("")
      }

    case SQLITE_BLOB:
      .blob(Int(sqlite3_column_bytes(statement, index)))

    default:
      .null
    }
  }

  private static func sqliteMessage(from database: OpaquePointer?) -> String {
    guard let database, let pointer = sqlite3_errmsg(database) else {
      return "unknown sqlite error"
    }
    return String(cString: pointer)
  }
}
