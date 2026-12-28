import AppKit
import ApplicationServices
import Foundation

/// System Settings launcher and live Accessibility bridge.
///
/// Requires the responsible host application to hold the Accessibility
/// permission (`kTCCServiceAccessibility`). Never writes to `TCC.db` and never
/// attempts to automate the Touch ID / password security prompt.
public final class SystemSettingsProcess: TCCPaneProcess {
  private struct PendingRemoval {
    let element: AXUIElement
    let name: String
    let survivors: [String]
  }

  private enum ReadError: Error {
    case incomplete
  }

  /// Bundle identifier of macOS System Settings.
  public static let bundleID = "com.apple.systempreferences"
  /// Default maximum time in seconds to wait for System Settings to launch.
  public static let defaultLaunchTimeout: TimeInterval = 10.0
  /// Default polling interval in seconds while waiting for System Settings to
  /// launch.
  public static let defaultLaunchPollInterval: TimeInterval = 0.25
  private static let selectionSettleTimeout: TimeInterval = 0.3
  private static let selectionPollInterval: TimeInterval = 0.02

  /// Process identifier of the attached System Settings instance.
  public let pid: pid_t

  private let access: AXAccess
  private var window: AXUIElement?
  private var button: AXUIElement?
  private var snapshotNames: [String] = []
  private var pressed: PendingRemoval?
  private var requireInventory = false
  private var permissionList: AXUIElement?
  private let appElement: AXUIElement
  private let clock: TCCClock
  private var snapshotElements: [Int: AXUIElement] = [:]

  /// Wraps a live `AXUIElement` application handle for `pid`.
  ///
  /// - Parameters:
  ///   - appElement: Root AX application element.
  ///   - pid: Process identifier of System Settings.
  ///   - clock: Clock and sleep hooks for monotonic selection polling.
  public convenience init(appElement: AXUIElement, pid: pid_t, clock: TCCClock = .system) {
    self.init(appElement: appElement, pid: pid, clock: clock, access: AXAccess())
  }

  internal init(appElement: AXUIElement, pid: pid_t, clock: TCCClock, access: AXAccess) {
    self.access = access
    self.appElement = appElement
    self.pid = pid
    self.clock = clock
  }

  /// Opens the pane’s entry point, which may be the privacy overview.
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
  /// - Returns: Whether the navigation request was issued within `timeout`.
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
    if pane.usesOverview {
      return AXPrivacyNavigation.open(pane, deadline: deadline, interval: interval, clock: clock)
    }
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
    guard let current = focusedWindow(),
      let title = access.value(current, kAXTitleAttribute) as? String
    else {
      return ""
    }
    window = current
    return title
  }

  internal func focusedWindow() -> AXUIElement? {
    guard let raw = access.value(appElement, kAXFocusedWindowAttribute),
      CFGetTypeID(raw) == AXUIElementGetTypeID()
    else {
      return nil
    }
    let current = unsafeDowncast(raw, to: AXUIElement.self)
    if let window, !CFEqual(current, window) {
      return nil
    }
    return current
  }

  /// Walks the AX tree and returns every toggle-backed application row.
  ///
  /// Sidebar rows and window chrome lack an `AXCheckBox` / `AXSwitch`
  /// descendant and are excluded.
  ///
  /// - Returns: Toggle-backed rows visible in the privacy pane.
  /// - Throws: An error if the AX tree or a row label is unreadable.
  public func rows() throws -> [PaneRow] {
    snapshotElements = [:]
    button = nil
    guard let current = focusedWindow() else {
      throw ReadError.incomplete
    }
    let tree = try AXPaneTree(root: current, access: access, depth: 0)
    let section = try AXPermissionSection.resolve(in: tree, access: access)
    if permissionList == nil, AXPermissionSection.emptyAccessibility(in: tree, access: access) {
      return []
    }
    let list = try section.permissionList(previous: permissionList, access: access)
    let inventory = try list.verifiedRows(access: access, requireInventory: requireInventory)
    var found: [PaneRow] = []
    var elements: [AXUIElement] = []
    for node in inventory.rows {
      let element = node.element
      let parts = try extractRowParts(from: node)
      let rowID = found.count
      let selection = toggleStateValue(of: element, name: kAXSelectedAttribute)
      guard selection != .unknown else {
        throw ReadError.incomplete
      }
      elements.append(element)
      found.append(
        PaneRow(
          id: rowID,
          name: parts.name,
          toggleState: parts.toggleState,
          selected: selection == .allowed,
        )
      )
    }

    guard focusedWindow().map({ CFEqual($0, current) }) == true else {
      throw ReadError.incomplete
    }
    snapshotNames = found.map(\.name)
    if let pressed, !snapshotNames.contains(pressed.name) {
      guard !tree.nodes.contains(where: { CFEqual($0.element, pressed.element) }),
        snapshotNames.sorted() == pressed.survivors
      else {
        throw ReadError.incomplete
      }
    }
    window = current
    requireInventory = inventory.hasInventory
    permissionList = list.element
    button = section.removeButton(for: list.element, access: access)
    snapshotElements = Dictionary(uniqueKeysWithValues: zip(elements.indices, elements))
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
    let status = access.select(element)
    guard status == .success else {
      return false
    }
    let deadline = clock.now() + Self.selectionSettleTimeout
    while !boolValue(of: element, name: kAXSelectedAttribute), clock.now() < deadline {
      clock.sleep(Self.selectionPollInterval)
    }
    return boolValue(of: element, name: kAXSelectedAttribute)
  }

  /// Binds the press to the original AX element because snapshot indices can be reused.
  public func removalAction(named title: String, pane: TCCPane, row: PaneRow) -> (() -> Bool)? {
    guard title == TCCRemover.removeButtonTitle, let original = snapshotElements[row.id], let button
    else {
      return nil
    }
    return { [self] in
      guard let current = snapshotElements[row.id], CFEqual(original, current),
        let refreshed = self.button, CFEqual(button, refreshed),
        paneTitle() == pane.label, boolValue(of: original, name: kAXSelectedAttribute)
      else {
        return false
      }
      guard access.press(button) == .success else {
        return false
      }
      pressed = PendingRemoval(
        element: original,
        name: row.name,
        survivors: snapshotNames.filter { $0 != row.name }.sorted(),
      )
      return true
    }
  }

  private func extractName(_ node: AXPaneTree) -> String? {
    guard let label = node.nodes.first(where: { $0.role == kAXStaticTextRole }) else {
      return nil
    }
    return access.value(label.element, kAXValueAttribute) as? String
  }

  private func extractRowParts(from node: AXPaneTree) throws -> RowParts {
    let toggles = node.nodes.filter { $0.role == kAXCheckBoxRole || $0.role == "AXSwitch" }
    guard toggles.count == 1, let toggle = toggles.first,
      let name = extractName(node), !name.isEmpty
    else {
      throw ReadError.incomplete
    }
    let state = toggleStateValue(of: toggle.element, name: kAXValueAttribute)
    guard state != .unknown else {
      throw ReadError.incomplete
    }
    return RowParts(name: name, toggleState: state)
  }

  private func boolValue(of element: AXUIElement, name: String) -> Bool {
    toggleStateValue(of: element, name: name) == .allowed
  }

  private func toggleStateValue(of element: AXUIElement, name: String) -> PaneToggleState {
    guard let raw = access.value(element, name) else {
      return .unknown
    }
    if let flag = raw as? Bool {
      return flag ? .allowed : .denied
    }
    if let integer = raw as? Int, integer == 0 || integer == 1 {
      return integer != 0 ? .allowed : .denied
    }
    return .unknown
  }

  deinit {
    // AXUIElement references are managed by ARC.
  }
}
