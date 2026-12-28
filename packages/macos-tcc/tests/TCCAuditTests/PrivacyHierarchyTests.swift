import ApplicationServices
import Foundation
import Testing

@testable import TCCAuditCore

/// Structural fixtures from System Settings 27.3, with synthetic row labels.
internal struct PrivacyHierarchyTests {
  private final class Hierarchy {
    private var nodes: [(AXUIElement, [String: Any])] = []

    var access: AXAccess {
      AXAccess(
        read: { element, key in
          guard let value = self.nodes.first(where: { CFEqual($0.0, element) })?.1[key] else {
            return (.attributeUnsupported, nil)
          }
          return (.success, value as CFTypeRef)
        },
        select: { _ in .failure },
        press: { _ in .failure },
      )
    }

    func node(
      _ role: String,
      _ children: [AXUIElement] = [],
      _ attributes: [String: Any] = [:],
    ) -> AXUIElement {
      let element = AXUIElementCreateApplication(pid_t(500 + nodes.count))
      var values = attributes
      values[kAXRoleAttribute] = role
      values[kAXChildrenAttribute] = children
      nodes.append((element, values))
      return element
    }

    func window(_ title: String, _ content: [AXUIElement]) -> AXUIElement {
      let sidebar = node(kAXOutlineRole, [node(kAXRowRole, [node(kAXCellRole)])])
      let detail = node(kAXGroupRole, [node(kAXGroupRole, [node(kAXScrollAreaRole, content)])])
      let split = node(kAXSplitGroupRole, [node(kAXGroupRole, [sidebar]), detail])
      return node(kAXWindowRole, [node(kAXGroupRole, [split])], [kAXTitleAttribute: title])
    }

    func process(_ window: AXUIElement) -> SystemSettingsProcess {
      let app = node(kAXApplicationRole, [], [kAXFocusedWindowAttribute: window])
      return SystemSettingsProcess(
        appElement: app,
        pid: 500,
        clock: VirtualClock().clock,
        access: access,
      )
    }

    func button(_ description: String) -> AXUIElement {
      node(kAXButtonRole, [], [kAXDescriptionAttribute: description])
    }

    func section(_ name: String, remove: AXUIElement) -> AXUIElement {
      let label = node(kAXStaticTextRole, [], [kAXValueAttribute: name])
      let toggle = node(kAXCheckBoxRole, [], [kAXValueAttribute: 1])
      let cell = node(kAXCellRole, [label, toggle, node(kAXStaticTextRole)])
      let row = node(kAXRowRole, [cell], [kAXSelectedAttribute: 0])
      let list = node(kAXOutlineRole, [row, node(kAXColumnRole)], [kAXRowsAttribute: [row]])
      return node(kAXGroupRole, [node(kAXScrollAreaRole, [list]), button("Add"), remove])
    }

    func heading(_ label: String) -> AXUIElement {
      node("AXHeading", [], [kAXDescriptionAttribute: label])
    }

    func navigator(_ title: String) -> AXUIElement {
      node(
        kAXButtonRole,
        [],
        [
          kAXDescriptionAttribute: title + ", 0",
          kAXIdentifierAttribute: title + "_Navigator, 1",
        ],
      )
    }

    deinit {
      // Only opaque test handles.
    }
  }

  @Test("A pane change during enumeration blocks selection")
  internal func changedDuringRead() {
    let row = PaneRow(id: 0, name: "tool", toggleState: .allowed, selected: false)
    let process = FakePaneProcess(
      titles: ["Developer Tools", "System & App Protection Override"],
      rowSnapshots: [[row]],
      selectResult: true,
      hasRemoveButton: true,
      pressResult: true,
    )
    let outcome = TCCRemover.select(process: process, pane: .developerTool, name: row.name)
    #expect(
      outcome == .wrongPane(pane: .developerTool, observed: "System & App Protection Override"))
    #expect(!process.didSelect)
  }

  @Test("An incomplete initial read retries only while the pane stays correct")
  internal func retryInitialRead() {
    let row = PaneRow(id: 0, name: "stale-bin", toggleState: .allowed, selected: true)
    for title in ["Developer Tools", "Accessibility"] {
      let process = FakePaneProcess(
        titles: ["Developer Tools", title],
        rowSnapshots: [[], [row], [row], []],
        selectResult: true,
        hasRemoveButton: true,
        pressResult: true,
      )
      process.unavailableAt = [0]
      let outcome = TCCRemover.removeAndVerify(
        process: process, pane: .developerTool, name: row.name, clock: VirtualClock().clock,
      )
      if title == "Developer Tools" {
        #expect(outcome == .removed(pane: .developerTool, name: row.name))
      } else {
        #expect(outcome == .wrongPane(pane: .developerTool, observed: title))
        #expect(process.pressedButtons.isEmpty)
      }
    }
  }

  @Test("Privacy navigation requires a unique matching button outside permission rows")
  internal func navigation() throws {
    let fixture = Hierarchy()
    let links = [TCCPane.accessibility, .developerTool, .fullDiskAccess]
    let targets = links.map { fixture.navigator($0.label) }
    let unrelated = fixture.node(kAXRowRole, [fixture.navigator("Send Keystrokes")])
    let group = fixture.node(
      kAXGroupRole,
      targets + [unrelated, fixture.button("Send Keystrokes")],
    )
    let window = fixture.window("Privacy & Security", [group])
    let tree = try AXPaneTree(root: window, access: fixture.access, depth: 0)
    for (pane, target) in zip(links, targets) {
      let button = AXPrivacyNavigation.navigator(in: tree, pane: pane, access: fixture.access)
      let resolved = try #require(button)
      #expect(CFEqual(resolved, target))
    }
    #expect(
      AXPrivacyNavigation.navigator(in: tree, pane: .postEvent, access: fixture.access) == nil)
    let duplicate = fixture.window(
      "Privacy & Security",
      [group, fixture.navigator("Accessibility")],
    )
    let ambiguous = try AXPaneTree(root: duplicate, access: fixture.access, depth: 0)
    let result = AXPrivacyNavigation.navigator(
      in: ambiguous,
      pane: .accessibility,
      access: fixture.access,
    )
    #expect(result == nil)
  }

  @Test("Recording resolves the screen outline and description-only Remove under its heading")
  internal func recordingSections() throws {
    let fixture = Hierarchy()
    let title = "Screen & System Audio Recording"
    let remove = fixture.button("Remove")
    let content = [
      fixture.heading(title), fixture.node(kAXStaticTextRole),
      fixture.section("screen", remove: remove),
      fixture.heading("System Audio Recording Only"), fixture.node(kAXStaticTextRole),
      fixture.section("audio", remove: fixture.button("Remove")),
    ]
    let window = fixture.window(title, content)
    let process = fixture.process(window)
    #expect(process.paneTitle() == TCCPane.screenRecording.label)
    let rows = try process.rows()
    #expect(rows.map(\.name) == ["screen"])
    let tree = try AXPaneTree(root: window, access: fixture.access, depth: 0)
    let section = try AXPermissionSection.resolve(in: tree, access: fixture.access)
    let list = try section.permissionList(previous: nil, access: fixture.access)
    let button = try #require(section.removeButton(for: list.element, access: fixture.access))
    #expect(CFEqual(button, remove))
    let audioOnly = fixture.window(title, Array(content.suffix(3)))
    #expect(throws: (any Error).self) { try fixture.process(audioOnly).rows() }
  }

  @Test("Only the explicit Accessibility empty state establishes an empty inventory")
  internal func accessibilityEmpty() throws {
    let fixture = Hierarchy()
    let marker = fixture.node(
      kAXStaticTextRole,
      [],
      [
        kAXValueAttribute: "Accessibility apps you install will appear here."
      ],
    )
    let group = fixture.node(kAXGroupRole, [marker])
    let empty = fixture.process(fixture.window("Accessibility", [group]))
    #expect(try empty.rows().isEmpty)
    let override = fixture.process(fixture.window("System & App Protection Override", [group]))
    #expect(throws: (any Error).self) { try override.rows() }
  }
}
