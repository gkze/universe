import AppKit
import Foundation
import MeerkatDaemon

// meerkatd: the LaunchAgent. launchd starts it from Meerkat.app (see
// Contents/Library/LaunchAgents/com.gkze.meerkat.daemon.plist) and
// keeps it alive; clients reach it over XPC.

// A write to a pipe whose reader is gone (an exec effect's child, an http
// connection) must fail, not kill the daemon.
signal(SIGPIPE, SIG_IGN)

let daemon: Daemon
do {
    daemon = try Daemon(runtime: DenoRuntime.handlerRuntime)
} catch {
    FileHandle.standardError.write(Data("meerkatd: cannot start: \(error)\n".utf8))
    exit(EXIT_FAILURE)
}

// SIGTERM is how launchd stops an agent; shut sources and the runtime down
// before exiting.
signal(SIGTERM, SIG_IGN)
let termination = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
termination.setEventHandler {
    Task {
        await daemon.stop()
        exit(EXIT_SUCCESS)
    }
}
termination.resume()

// Initialize AppKit on the main thread before starting sources so WindowServer
// callbacks (CGDisplayRegisterReconfigurationCallback, screen-parameter
// notifications, effectiveAppearance KVO) have an active event loop. When
// running from Meerkat.app, Info.plist sets LSUIElement=true; outside a bundle
// (SwiftPM builds), `.prohibited` keeps the process out of the Dock.
let app = NSApplication.shared
if app.activationPolicy() == .regular, Bundle.main.bundleURL.pathExtension != "app" {
    app.setActivationPolicy(.prohibited)
}

Task {
    do {
        try await daemon.start()
    } catch {
        FileHandle.standardError.write(Data("meerkatd: \(error)\n".utf8))
        exit(EXIT_FAILURE)
    }
}

// NSApplication.run() services the main CFRunLoop (NSWorkspace,
// DistributedNotificationCenter, DispatchQueue.main) AND pumps WindowServer
// events, which CoreGraphics requires to deliver display reconfiguration
// callbacks (`CFRunLoopRun()` alone never pulls WindowServer events).
app.run()
