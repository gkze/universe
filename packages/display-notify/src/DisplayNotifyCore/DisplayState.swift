/// Whether at least one external (non-built-in) display is currently online.
public enum DisplayState: Equatable, Sendable, CustomStringConvertible {
  /// Only built-in displays (or no displays) are online.
  case builtin
  /// At least one non-built-in display is online.
  case external

  /// CLI representation of the display state (`builtin` or `external`).
  public var description: String {
    switch self {
    case .builtin:
      "builtin"

    case .external:
      "external"
    }
  }

  /// Classifies a set of online displays from their `CGDisplayIsBuiltin` flags.
  ///
  /// - Parameter builtinFlags: For each online display, `true` if it is built-in.
  /// - Returns: `.external` if any display is not built-in, otherwise `.builtin`.
  public static func classify(builtinFlags: [Bool]) -> Self {
    builtinFlags.contains(false) ? .external : .builtin
  }
}
