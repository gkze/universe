import ApplicationServices
import Foundation

/// A focused window snapshot that preserves control ancestry.
internal struct AXPaneTree {
  internal enum ReadError: Error {
    case incomplete
  }

  private static let listRoles = [kAXTableRole, kAXOutlineRole, kAXListRole]
  private static let maxDepth = 24

  internal let element: AXUIElement
  internal let role: String
  internal let children: [Self]

  internal var nodes: [Self] {
    [self] + children.flatMap(\.nodes)
  }

  private var isList: Bool {
    Self.listRoles.contains(role)
  }

  private var hasToggle: Bool {
    nodes.contains { $0.role == kAXCheckBoxRole || $0.role == "AXSwitch" }
  }

  internal init(root: AXUIElement, access: AXAccess, depth: Int) throws {
    guard depth <= Self.maxDepth,
      let currentRole = access.value(root, kAXRoleAttribute) as? String,
      currentRole != kAXSheetRole,
      depth == 0 ? currentRole == kAXWindowRole : currentRole != kAXWindowRole
    else {
      throw ReadError.incomplete
    }
    self.element = root
    self.role = currentRole
    let (status, raw) = access.read(root, kAXChildrenAttribute)
    switch status {
    case .success:
      guard let elements = raw as? [AXUIElement] else {
        throw ReadError.incomplete
      }
      children = try elements.map { try Self(root: $0, access: access, depth: depth + 1) }

    case .attributeUnsupported, .noValue:
      guard !Self.listRoles.contains(role), role != kAXRowRole, role != kAXWindowRole else {
        throw ReadError.incomplete
      }
      children = []

    default:
      throw ReadError.incomplete
    }
  }

  /// An empty list needs an associated control or an already established identity.
  internal func permissionList(previous: AXUIElement?, access: AXAccess) throws -> Self {
    let lists = nodes.filter(\.isList)
    if let previous {
      guard let match = lists.first(where: { CFEqual($0.element, previous) }) else {
        throw ReadError.incomplete
      }
      return match
    }
    let candidates = lists.filter { list in
      list.hasToggle
        || (list.nodes.allSatisfy { $0.role != kAXRowRole }
          && removeButton(for: list.element, access: access) != nil)
    }
    guard candidates.count == 1, let list = candidates.first else {
      throw ReadError.incomplete
    }
    return list
  }

  /// Only a peer control in the list's own group (possibly beside a scroll area).
  internal func removeButton(for list: AXUIElement, access: AXAccess) -> AXUIElement? {
    let buttons = nodes.filter { node in
      guard node.role == kAXButtonRole else {
        return false
      }
      let title = access.value(node.element, kAXTitleAttribute) as? String
      let description = access.value(node.element, kAXDescriptionAttribute) as? String
      return (title ?? description) == TCCRemover.removeButtonTitle
    }
    guard buttons.count == 1, let button = buttons.first else {
      return nil
    }
    for group in nodes where group.role == kAXGroupRole {
      let peers = group.children.flatMap { child in
        child.role == kAXScrollAreaRole || child.role == kAXToolbarRole ? child.children : [child]
      }
      guard peers.contains(where: { CFEqual($0.element, list) }),
        peers.contains(where: { CFEqual($0.element, button.element) }),
        group.nodes.filter(\.isList).count == 1
      else {
        continue
      }
      return button.element
    }
    return nil
  }

  /// Compare row identities independently of child traversal order.
  internal func verifiedRows(access: AXAccess, requireInventory: Bool) throws -> (
    rows: [Self], hasInventory: Bool
  ) {
    let rows = nodes.filter { $0.role == kAXRowRole }
    let (status, raw) = access.read(element, kAXRowsAttribute)
    if status == .attributeUnsupported {
      guard !requireInventory, let count = access.value(element, kAXRowCountAttribute) as? Int,
        count == rows.count
      else {
        throw ReadError.incomplete
      }
      return (rows, false)
    }
    guard status == .success, var listed = raw as? [AXUIElement], listed.count == rows.count else {
      throw ReadError.incomplete
    }
    for row in rows {
      guard let index = listed.firstIndex(where: { CFEqual($0, row.element) }) else {
        throw ReadError.incomplete
      }
      listed.remove(at: index)
    }
    return (rows, true)
  }
}
