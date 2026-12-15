import AppKit
import ApplicationServices

struct LayoutError: Error {
    let message: String
    init(_ message: String) { self.message = message }
}

func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else { return nil }
    return value
}

func mainWindow(_ app: NSRunningApplication) throws -> AXUIElement {
    let application = AXUIElementCreateApplication(app.processIdentifier)
    for key in [kAXFocusedWindowAttribute, kAXMainWindowAttribute] {
        guard let value = attribute(application, key), CFGetTypeID(value) == AXUIElementGetTypeID() else { continue }
        let window = value as! AXUIElement
        guard attribute(window, kAXSubroleAttribute) as? String == kAXStandardWindowSubrole else { continue }
        guard attribute(window, "AXFullScreen") as? Bool != true else {
            throw LayoutError("Exit full screen, close PopAct, then request open_popact again.")
        }
        return window
    }
    throw LayoutError("No regular window is available for " + (app.localizedName ?? "the application") + ".")
}

func frame(_ window: AXUIElement) throws -> CGRect {
    var point = CGPoint.zero
    var size = CGSize.zero
    guard let p = attribute(window, kAXPositionAttribute), CFGetTypeID(p) == AXValueGetTypeID(),
          AXValueGetValue(p as! AXValue, .cgPoint, &point),
          let s = attribute(window, kAXSizeAttribute), CFGetTypeID(s) == AXValueGetTypeID(),
          AXValueGetValue(s as! AXValue, .cgSize, &size) else {
        throw LayoutError("Could not read the window bounds.")
    }
    return CGRect(origin: point, size: size)
}

func place(_ window: AXUIElement, _ rect: CGRect) throws {
    var point = rect.origin
    var size = rect.size
    let pos = AXValueCreate(.cgPoint, &point)!
    let extent = AXValueCreate(.cgSize, &size)!
    // Move to the target display first, then re-anchor after macOS constrains the size.
    guard AXUIElementSetAttributeValue(window, kAXPositionAttribute as CFString, pos) == .success,
          AXUIElementSetAttributeValue(window, kAXSizeAttribute as CFString, extent) == .success,
          AXUIElementSetAttributeValue(window, kAXPositionAttribute as CFString, pos) == .success else {
        throw LayoutError("macOS could not move or resize the window.")
    }
}

func arrange() throws {
    let args = CommandLine.arguments
    guard args.count == 2, let pid = Int32(args[1]), pid > 0,
          let studio = NSRunningApplication(processIdentifier: pid), studio.activationPolicy == .regular else {
        throw LayoutError("PopAct window unavailable.")
    }
    guard let codex = NSRunningApplication.runningApplications(withBundleIdentifier: "com.openai.codex").first else {
        throw LayoutError("Codex desktop is not running.")
    }
    let trustOptions = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
    guard AXIsProcessTrustedWithOptions(trustOptions) else {
        throw LayoutError("Allow the requesting app in System Settings > Privacy & Security > Accessibility, then close PopAct and request open_popact again.")
    }
    let left = try mainWindow(codex)
    let right = try mainWindow(studio)
    guard attribute(right, kAXTitleAttribute) as? String == "PopAct" else {
        throw LayoutError("PopAct window unavailable.")
    }
    let originalLeft = try frame(left)
    let originalRight = try frame(right)
    let screens = NSScreen.screens
    guard let primary = screens.first else { throw LayoutError("No display available.") }
    func axRect(_ r: CGRect) -> CGRect {
        CGRect(x: r.minX, y: primary.frame.maxY - r.maxY, width: r.width, height: r.height)
    }
    func overlap(_ screen: NSScreen) -> CGFloat {
        let rect = axRect(screen.frame).intersection(originalLeft)
        return rect.isNull ? 0 : rect.width * rect.height
    }
    let screen = screens.max { overlap($0) < overlap($1) } ?? primary
    let area = axRect(screen.visibleFrame).insetBy(dx: 8, dy: 8)
    let gap: CGFloat = 8
    let minStudioWidth: CGFloat = 640
    let available = area.width - gap
    let chatWidth = min(round(available * 0.30), available - minStudioWidth)
    guard chatWidth > 0, area.height >= 420 else { throw LayoutError("Display too small for both windows.") }
    do {
        try place(left, CGRect(x: area.minX, y: area.minY, width: chatWidth, height: area.height))
        // Codex can enforce a wider minimum; give PopAct the actual remaining width.
        let chat = try frame(left)
        let x = chat.maxX + gap
        guard abs(chat.minX - area.minX) <= 1, abs(chat.minY - area.minY) <= 1,
              area.maxX - x >= minStudioWidth else { throw LayoutError("Both windows do not fit side by side.") }
        let target = CGRect(x: x, y: area.minY, width: area.maxX - x, height: area.height)
        try place(right, target)
        let actual = try frame(right)
        guard abs(actual.minX - x) <= 1, abs(actual.maxX - area.maxX) <= 1,
              abs(actual.minY - chat.minY) <= 1, abs(actual.maxY - chat.maxY) <= 1 else {
            throw LayoutError("macOS could not apply the side-by-side bounds.")
        }
        AXUIElementPerformAction(left, kAXRaiseAction as CFString)
        codex.activate(options: [])
    } catch {
        try? place(left, originalLeft)
        try? place(right, originalRight)
        throw error
    }
}

do {
    try arrange()
    print("side_by_side")
} catch let error as LayoutError {
    print(error.message)
}
