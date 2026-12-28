import ApplicationServices
import Foundation

/// Scope the recording service to its own heading and sibling control group.
internal enum AXPermissionSection {
  internal static func resolve(in tree: AXPaneTree, access: AXAccess) throws -> AXPaneTree {
    guard let title = access.value(tree.element, kAXTitleAttribute) as? String else {
      throw AXPaneTree.ReadError.incomplete
    }
    guard title == TCCPane.screenRecording.label else {
      return tree
    }
    let sections = tree.nodes.filter { $0.role == kAXScrollAreaRole }.flatMap { area in
      area.children.indices.compactMap { index -> AXPaneTree? in
        let heading = area.children[index]
        guard heading.role == "AXHeading",
          access.value(heading.element, kAXDescriptionAttribute) as? String == title
        else {
          return nil
        }
        let groups = area.children.dropFirst(index + 1)
          .prefix { $0.role != "AXHeading" }
          .filter { $0.role == kAXGroupRole }
        return groups.count == 1 ? groups.first : nil
      }
    }
    guard sections.count == 1, let section = sections.first else {
      throw AXPaneTree.ReadError.incomplete
    }
    return section
  }

  internal static func emptyAccessibility(in tree: AXPaneTree, access: AXAccess) -> Bool {
    guard access.value(tree.element, kAXTitleAttribute) as? String == TCCPane.accessibility.label
    else {
      return false
    }
    return tree.nodes.contains { node in
      node.role == kAXStaticTextRole
        && access.value(node.element, kAXValueAttribute) as? String
          == "Accessibility apps you install will appear here."
    }
  }
}
