import AppKit
import ApplicationServices
import Foundation

/// System Settings launcher and live Accessibility bridge.
///
/// Requires the responsible host application to hold the Accessibility
/// permission (`kTCCServiceAccessibility`). Never writes to `TCC.db` and never
/// attempts to automate the Touch ID / password security prompt.
public final class SystemSettingsProcess: TCCPaneProcess {
  /// Bundle identifier of macOS System Settings.
  public static let bundleID = "com.apple.systempreferences"
  /// Default maximum time in seconds to wait for System Settings to launch.
  public static let defaultLaunchTimeout: TimeInterval = 10.0
  /// Default polling interval in seconds while waiting for System Settings to launch.
  public static let defaultLaunchPollInterval: TimeInterval = 0.25
  private static let maxWalkDepth = 14
  private static let rowPartsWalkDepth = 4
  private static let selectionSettleTimeout: TimeInterval = 0.3
  private static let selectionPollInterval: TimeInterval = 0.02

  /// Process identifier of the attached System Settings instance.
  public let pid: pid_t

  private let appElement: AXUIElement
  private let clock: TCCClock
  private var snapshotElements: [Int: AXUIElement] = [:]

  /// Wraps a live `AXUIElement` application handle for `pid`.
  ///
  /// - Parameters:
  ///   - appElement: Root AX application element.
  ///   - pid: Process identifier of System Settings.
  ///   - clock: Clock and sleep hooks for monotonic selection polling.
  public init(appElement: AXUIElement, pid: pid_t, clock: TCCClock = .system) {
    self.appElement = appElement
    self.pid = pid
    self.clock = clock
  }

  /// Opens `pane` in System Settings via `NSWorkspace` without spawning a shell.
  ///
  /// - Parameter pane: Privacy pane to open.
  /// - Returns: `true` if `NSWorkspace` accepted the deep-link URL.
  public static func openPane(_ pane: TCCPane) -> Bool {
    guard let url = pane.deepLinkURL else {
      return false
    }
    return NSWorkspace.shared.open(url)
  }

  /// Returns the PID of a running System Settings instance, or `nil`.
  ///
  /// - Returns: Running PID if System Settings is open.
  public static func runningPID() -> pid_t? {
    NSRunningApplication.runningApplications(withBundleIdentifier: bundleID)
      .first?
      .processIdentifier
  }

  /// Opens `pane` and waits until System Settings is running.
  ///
  /// - Parameters:
  ///   - pane: Privacy pane to open.
  ///   - timeout: Maximum wait time in seconds.
  ///   - interval: Polling interval in seconds.
  ///   - clock: Clock and sleep hooks for monotonic deadlines.
  /// - Returns: `true` if System Settings launched within `timeout`.
  public static func ensureRunning(
    pane: TCCPane,
    timeout: TimeInterval = defaultLaunchTimeout,
    interval: TimeInterval = defaultLaunchPollInterval,
    clock: TCCClock = .system,
  ) -> Bool {
    guard openPane(pane) else {
      return false
    }
    let deadline = clock.now() + timeout
    while clock.now() < deadline {
      if runningPID() != nil {
        return true
      }
      clock.sleep(interval)
    }
    return runningPID() != nil
  }

  /// Attaches to the currently running System Settings process via AX.
  ///
  /// - Parameter clock: Clock and sleep hooks passed to the attached process.
  /// - Returns: A live `SystemSettingsProcess`, or `nil` when not running.
  public static func attach(clock: TCCClock = .system) -> SystemSettingsProcess? {
    guard let running = runningPID() else {
      return nil
    }
    return SystemSettingsProcess(
      appElement: AXUIElementCreateApplication(running),
      pid: running,
      clock: clock,
    )
  }

  /// Returns the visible pane's `AXTitle`, or `""` when unavailable.
  ///
  /// - Returns: Window/pane title reported by AX.
  public func paneTitle() -> String {
    let windowRef =
      copyAttribute(of: appElement, name: kAXFocusedWindowAttribute)
      ?? copyAttribute(of: appElement, name: kAXMainWindowAttribute)
    if let windowRef, CFGetTypeID(windowRef) == AXUIElementGetTypeID() {
      let windowElement = unsafeDowncast(windowRef, to: AXUIElement.self)
      if let title = stringAttribute(of: windowElement, name: kAXTitleAttribute) {
        return title
      }
    }
    return ""
  }

  /// Walks the AX tree and returns every toggle-backed application row.
  ///
  /// Sidebar rows and window chrome lack an `AXCheckBox` / `AXSwitch`
  /// descendant and are excluded.
  ///
  /// - Returns: Toggle-backed rows visible in the privacy pane.
  public func rows() -> [PaneRow] {
    var found: [PaneRow] = []
    var elementsByID: [Int: AXUIElement] = [:]

    for (element, role) in walk(from: appElement, maxDepth: Self.maxWalkDepth)
    where role == kAXRowRole {
      let parts = extractRowParts(from: element)
      guard parts.hasToggle else {
        continue
      }
      let rowID = found.count
      let selected = boolValue(of: element, name: kAXSelectedAttribute)
      elementsByID[rowID] = element
      found.append(
        PaneRow(
          id: rowID,
          name: parts.name,
          toggleState: parts.toggleState,
          selected: selected,
        )
      )
    }

    snapshotElements = elementsByID
    return found
  }

  /// Selects `row` via `AXSelected` and confirms selection stuck.
  ///
  /// - Parameter row: Row returned by the most recent `rows()` call.
  /// - Returns: `true` if `AXSelected` succeeded and read back as `true`.
  public func select(row: PaneRow) -> Bool {
    guard let element = snapshotElements[row.id] else {
      return false
    }
    let status = AXUIElementSetAttributeValue(
      element,
      kAXSelectedAttribute as CFString,
      kCFBooleanTrue,
    )
    guard status == .success else {
      return false
    }
    let deadline = clock.now() + Self.selectionSettleTimeout
    while !boolValue(of: element, name: kAXSelectedAttribute), clock.now() < deadline {
      clock.sleep(Self.selectionPollInterval)
    }
    return boolValue(of: element, name: kAXSelectedAttribute)
  }

  /// Checks whether an `AXButton` with `title` currently exists in the AX tree.
  ///
  /// - Parameter title: Exact button `AXTitle` (for example `"Remove"`).
  /// - Returns: `true` if a matching button is present.
  public func hasButton(named title: String) -> Bool {
    buttonElement(named: title) != nil
  }

  /// Performs `AXPress` on the `AXButton` with `title`.
  ///
  /// - Parameter title: Exact button `AXTitle` (for example `"Remove"`).
  /// - Returns: `true` when AX confirms the press action succeeded.
  public func pressButton(named title: String) -> Bool {
    guard let button = buttonElement(named: title) else {
      return false
    }
    return AXUIElementPerformAction(button, kAXPressAction as CFString) == .success
  }

  private func buttonElement(named title: String) -> AXUIElement? {
    for (element, role) in walk(from: appElement, maxDepth: Self.maxWalkDepth)
    where role == kAXButtonRole {
      if stringAttribute(of: element, name: kAXTitleAttribute) == title {
        return element
      }
    }
    return nil
  }

  private func extractRowParts(from rowElement: AXUIElement) -> RowParts {
    var name = ""
    var toggleState: PaneToggleState = .unknown
    var hasToggle = false

    for (current, role) in walk(from: rowElement, maxDepth: Self.rowPartsWalkDepth) {
      if role == kAXStaticTextRole, name.isEmpty {
        // Row labels live in AXValue; AXDescription returns the generic role string.
        name = stringAttribute(of: current, name: kAXValueAttribute) ?? ""
      }
      if role == kAXCheckBoxRole || role == "AXSwitch" {
        hasToggle = true
        toggleState = toggleStateValue(of: current, name: kAXValueAttribute)
      }
    }
    return RowParts(name: name, toggleState: toggleState, hasToggle: hasToggle)
  }

  private func walk(from root: AXUIElement, maxDepth: Int) -> [(AXUIElement, String)] {
    var visited: [(AXUIElement, String)] = []
    var stack: [(AXUIElement, Int)] = [(root, 0)]

    while let (current, depth) = stack.popLast() {
      let role = stringAttribute(of: current, name: kAXRoleAttribute) ?? ""
      visited.append((current, role))
      if depth < maxDepth {
        let children = childElements(of: current)
        if !children.isEmpty {
          for child in children.reversed() {
            stack.append((child, depth + 1))
          }
        }
      }
    }
    return visited
  }

  private func copyAttribute(of element: AXUIElement, name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    let status = AXUIElementCopyAttributeValue(element, name as CFString, &value)
    guard status == .success else {
      return nil
    }
    return value
  }

  private func childElements(of element: AXUIElement) -> [AXUIElement] {
    guard
      let raw = copyAttribute(of: element, name: kAXChildrenAttribute),
      let array = raw as? [AXUIElement]
    else {
      return []
    }
    return array
  }

  private func stringAttribute(of element: AXUIElement, name: String) -> String? {
    copyAttribute(of: element, name: name) as? String
  }

  private func boolValue(of element: AXUIElement, name: String) -> Bool {
    toggleStateValue(of: element, name: name) == .allowed
  }

  private func toggleStateValue(of element: AXUIElement, name: String) -> PaneToggleState {
    guard let raw = copyAttribute(of: element, name: name) else {
      return .unknown
    }
    if let flag = raw as? Bool {
      return flag ? .allowed : .denied
    }
    if let integer = raw as? Int {
      return integer != 0 ? .allowed : .denied
    }
    return .unknown
  }

  deinit {
    // AXUIElement references are managed by ARC.
  }
}
