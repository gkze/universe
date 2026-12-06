/// A typed representation of a single raw SQLite column value.
public enum SQLiteValue: Equatable, Sendable {
  /// SQLite raw byte blob (carries byte length).
  case blob(Int)
  /// SQLite 64-bit integer.
  case integer(Int64)
  /// SQLite `NULL`.
  case null
  /// SQLite floating-point number.
  case real(Double)
  /// SQLite UTF-8 text.
  case text(String)

  /// Display rendering used for diagnostics when a row does not conform.
  public var diagnosticString: String {
    switch self {
    case .blob(let byteCount):
      "<blob \(byteCount) bytes>"

    case .integer(let value):
      String(value)

    case .null:
      "NULL"

    case .real(let value):
      String(value)

    case .text(let value):
      value
    }
  }
}
