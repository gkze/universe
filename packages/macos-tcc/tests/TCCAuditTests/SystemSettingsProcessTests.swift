import ApplicationServices
import Foundation
import Testing

@testable import TCCAuditCore

internal struct SystemSettingsProcessTests {
  private final class Fixture {
    // Distinct opaque handles only. Every AX operation is simulated.
    let app = AXUIElementCreateApplication(101)
    let list = AXUIElementCreateApplication(102)
    let original = AXUIElementCreateApplication(103)
    let replacement = AXUIElementCreateApplication(104)
    let label = AXUIElementCreateApplication(105)
    let toggle = AXUIElementCreateApplication(106)
    let button = AXUIElementCreateApplication(107)
    let window = AXUIElementCreateApplication(108)
    let group = AXUIElementCreateApplication(109)
    let other = AXUIElementCreateApplication(110)
    let survivor = AXUIElementCreateApplication(111)
    let survivorLabel = AXUIElementCreateApplication(112)
    var multipleRows = false
    var loseSurvivor = false
    var duplicateButton = false
    var outsideButton = false
    var replacedWindow = false
    var renamed = false
    var initiallyEmpty = false
    var toggleValue = 1
    var countOnly = false
    var wrongCount = false
    var staleInventory = false
    var replaced = false
    var unreadableToggle = false
    var childrenStatus = AXError.success
    var rowsStatus = AXError.success
    var selected = false
    var pressed = false

    var rows: [AXUIElement] {
      if multipleRows {
        if pressed {
          return loseSurvivor ? [] : [survivor]
        }
        return [original, survivor]
      }
      return initiallyEmpty || (pressed && !renamed)
        ? [] : [replaced && selected ? replacement : original]
    }

    var controls: [AXUIElement] {
      if outsideButton {
        return [list]
      }
      return duplicateButton ? [list, button, other] : [list, button]
    }

    func read(_ element: AXUIElement, _ name: String) -> (AXError, CFTypeRef?) {
      if CFEqual(element, list), countOnly, name == kAXRowsAttribute {
        return (.attributeUnsupported, nil)
      }
      if CFEqual(element, list), pressed {
        if name == kAXChildrenAttribute, childrenStatus != .success {
          return (childrenStatus, nil)
        }
        if name == kAXRowsAttribute, rowsStatus != .success {
          return (rowsStatus, nil)
        }
      }
      return attribute(element, name)
    }

    func attribute(_ element: AXUIElement, _ name: String) -> (AXError, CFTypeRef?) {
      let attributes: [String: Any]
      if CFEqual(element, app) {
        attributes = [
          kAXRoleAttribute: kAXApplicationRole,
          kAXFocusedWindowAttribute: replacedWindow && selected ? other : window,
        ]
      } else if CFEqual(element, window) || (replacedWindow && CFEqual(element, other)) {
        attributes = [
          kAXRoleAttribute: kAXWindowRole, kAXTitleAttribute: TCCPane.developerTool.label,
          kAXChildrenAttribute: outsideButton ? [group, button] : [group],
        ]
      } else if CFEqual(element, group) {
        attributes = [
          kAXRoleAttribute: kAXGroupRole, kAXChildrenAttribute: controls,
        ]
      } else if CFEqual(element, list) {
        attributes = [
          kAXRoleAttribute: kAXTableRole, kAXChildrenAttribute: rows,
          kAXRowCountAttribute: wrongCount ? rows.count + 1 : rows.count,
          kAXRowsAttribute: staleInventory ? [original] : Array(rows.reversed()),
        ]
      } else if CFEqual(element, survivorLabel) {
        attributes = [kAXRoleAttribute: kAXStaticTextRole, kAXValueAttribute: "other"]
      } else if CFEqual(element, label) {
        attributes = [
          kAXRoleAttribute: kAXStaticTextRole,
          kAXValueAttribute: renamed && pressed ? "changed" : "stale-bin",
        ]
      } else if CFEqual(element, toggle) {
        attributes =
          unreadableToggle
          ? [kAXRoleAttribute: kAXCheckBoxRole]
          : [kAXRoleAttribute: kAXCheckBoxRole, kAXValueAttribute: toggleValue]
      } else if CFEqual(element, button) || CFEqual(element, other) {
        attributes = [kAXRoleAttribute: kAXButtonRole, kAXTitleAttribute: "Remove"]
      } else {
        attributes = [
          kAXRoleAttribute: kAXRowRole,
          kAXChildrenAttribute: [CFEqual(element, survivor) ? survivorLabel : label, toggle],
          kAXSelectedAttribute: selected && !CFEqual(element, survivor),
        ]
      }
      guard let value = attributes[name] else {
        return (.attributeUnsupported, nil)
      }
      return (.success, value as CFTypeRef)
    }

    func remove() -> TCCRemovalOutcome {
      let clock = VirtualClock().clock
      let access = AXAccess(
        read: read,
        select: { _ in
          self.selected = true
          return .success
        },
        press: { _ in
          self.pressed = true
          return .success
        },
      )
      let process = SystemSettingsProcess(appElement: app, pid: 101, clock: clock, access: access)
      return TCCRemover.removeAndVerify(
        process: process, pane: .developerTool, name: "stale-bin", dryRun: false, clock: clock,
      )
    }

    deinit {
      // No live AX resources.
    }
  }

  @Test("AXRows order may differ, but losing unrelated rows blocks confirmation")
  internal func reorderedInventory() {
    for lost in [false, true] {
      let fixture = Fixture()
      fixture.multipleRows = true
      fixture.loseSurvivor = lost
      let outcome = fixture.remove()
      #expect(fixture.pressed)
      #expect(outcome.isHandled == !lost)
    }
  }

  @Test("A renamed original element cannot confirm removal")
  internal func renamedOriginal() {
    let fixture = Fixture()
    fixture.renamed = true
    let outcome = fixture.remove()
    #expect(outcome == .rowsUnavailable(pane: .developerTool, name: "stale-bin", pressed: true))
  }

  @Test("Competing and unrelated controls cannot authorize a press")
  internal func ambiguousControls() {
    for duplicate in [true, false] {
      let fixture = Fixture()
      fixture.duplicateButton = duplicate
      fixture.outsideButton = !duplicate
      #expect(fixture.remove() == .removeButtonMissing(pane: .developerTool, name: "stale-bin"))
      #expect(!fixture.pressed)
    }
  }

  @Test("Replacement window with identical title blocks the press")
  internal func switchedWindow() {
    let fixture = Fixture()
    fixture.replacedWindow = true
    #expect(!fixture.remove().isHandled)
    #expect(!fixture.pressed)
  }

  @Test("Only binary toggle values are readable")
  internal func mixedState() {
    for value in [-1, 2, 3] {
      let fixture = Fixture()
      fixture.toggleValue = value
      #expect(!fixture.remove().isHandled)
      #expect(!fixture.selected)
    }
  }

  @Test("An identified empty permission list has no target")
  internal func initiallyEmptyList() {
    let fixture = Fixture()
    fixture.initiallyEmpty = true
    #expect(fixture.remove() == .notFound(pane: .developerTool, name: "stale-bin"))
  }

  @Test("An explicit row count supports lists without AXRows")
  internal func countOnlyList() {
    let fixture = Fixture()
    fixture.countOnly = true
    fixture.toggleValue = 0
    #expect(fixture.remove() == .removed(pane: .developerTool, name: "stale-bin"))
  }

  @Test("A mismatched row count cannot establish completeness")
  internal func incorrectCount() {
    let fixture = Fixture()
    fixture.countOnly = true
    fixture.wrongCount = true
    #expect(!fixture.remove().isHandled)
    #expect(!fixture.selected)
  }

  @Test("Missing list children or row inventory cannot confirm the last removal")
  internal func incompleteList() {
    for status in [AXError.noValue, .attributeUnsupported] {
      for missingChildren in [true, false] {
        let fixture = Fixture()
        fixture.childrenStatus = missingChildren ? status : .success
        fixture.rowsStatus = missingChildren ? .success : status
        let outcome = fixture.remove()
        #expect(
          outcome == .rowsUnavailable(pane: .developerTool, name: "stale-bin", pressed: true))
        #expect(fixture.pressed)
      }
    }
  }

  @Test("Empty children cannot confirm removal while AXRows still contains the target")
  internal func inconsistentList() {
    let fixture = Fixture()
    fixture.staleInventory = true
    let outcome = fixture.remove()
    #expect(outcome == .rowsUnavailable(pane: .developerTool, name: "stale-bin", pressed: true))
  }

  @Test("An explicitly empty original list confirms the last removal")
  internal func confirmedEmptyList() {
    let fixture = Fixture()
    #expect(fixture.remove() == .removed(pane: .developerTool, name: "stale-bin"))
  }

  @Test("Unreadable permission state blocks selection")
  internal func unknownToggle() {
    let fixture = Fixture()
    fixture.unreadableToggle = true
    let outcome = fixture.remove()
    #expect(outcome == .rowsUnavailable(pane: .developerTool, name: "stale-bin", pressed: false))
    #expect(!fixture.selected)
    #expect(!fixture.pressed)
  }

  @Test("A different AX element at the same index with identical row data blocks the press")
  internal func replacedElement() {
    let fixture = Fixture()
    fixture.replaced = true
    #expect(fixture.remove() == .pressFailed(pane: .developerTool, name: "stale-bin"))
    #expect(fixture.selected)
    #expect(!fixture.pressed)
  }
}
