import ApplicationServices
import Foundation

internal struct AXAccess {
  internal var read: (AXUIElement, String) -> (AXError, CFTypeRef?) = { element, name in
    var value: CFTypeRef?
    let status = AXUIElementCopyAttributeValue(element, name as CFString, &value)
    return (status, value)
  }
  internal var select: (AXUIElement) -> AXError = { element in
    AXUIElementSetAttributeValue(element, kAXSelectedAttribute as CFString, kCFBooleanTrue)
  }
  internal var press: (AXUIElement) -> AXError = { element in
    AXUIElementPerformAction(element, kAXPressAction as CFString)
  }

  internal func value(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    let (status, raw) = read(element, name)
    return status == .success ? raw : nil
  }
}
