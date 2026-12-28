import ApplicationServices
import Foundation

/// Resolve only privacy navigation controls, never permission rows.
internal enum AXPrivacyNavigation {
  internal static let overview = "Privacy & Security"

  internal static func navigator(
    in tree: AXPaneTree, pane: TCCPane, access: AXAccess,
  ) -> AXUIElement? {
    guard pane.usesOverview,
      access.value(tree.element, kAXTitleAttribute) as? String == overview
    else {
      return nil
    }
    let matches = navigationButtons(in: tree).filter { node in
      guard let description = access.value(node.element, kAXDescriptionAttribute) as? String,
        let identifier = access.value(node.element, kAXIdentifierAttribute) as? String
      else {
        return false
      }
      return description.split(separator: ",").first == Substring(pane.label)
        && identifier.split(separator: ",").first == Substring(pane.label + "_Navigator")
    }
    return matches.count == 1 ? matches.first?.element : nil
  }

  internal static func open(
    _ pane: TCCPane, deadline: TimeInterval, interval: TimeInterval, clock: TCCClock,
  ) -> Bool {
    let access = AXAccess()
    while clock.now() < deadline {
      guard let process = SystemSettingsProcess.attach(clock: clock),
        process.paneTitle() == overview, let window = process.focusedWindow(),
        let tree = try? AXPaneTree(root: window, access: access, depth: 0),
        let target = navigator(in: tree, pane: pane, access: access),
        process.paneTitle() == overview
      else {
        clock.sleep(interval)
        continue
      }
      return access.press(target) == .success
    }
    return false
  }

  private static func navigationButtons(in node: AXPaneTree) -> [AXPaneTree] {
    switch node.role {
    case kAXWindowRole, kAXGroupRole, kAXSplitGroupRole, kAXScrollAreaRole:
      node.children.flatMap { navigationButtons(in: $0) }

    case kAXButtonRole:
      [node]

    default:
      []
    }
  }
}
