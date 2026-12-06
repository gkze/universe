// swift-tools-version: 6.2
// Event-driven macOS external display watcher (like dark-notify, for displays).
// Emits `external` or `builtin` on startup and on every CoreGraphics display
// reconfiguration, or runs a command with the state appended.

import PackageDescription

// SwiftPM reads the manifest's top-level constant by this exact name.
// swiftlint:disable:next prefixed_toplevel_constant
internal let package = Package(
  name: "display-notify",
  platforms: [.macOS(.v14)],
  products: [
    .executable(name: "display-notify", targets: ["display-notify"])
  ],
  dependencies: [
    .package(url: "https://github.com/apple/swift-argument-parser.git", from: "1.8.2")
  ],
  targets: [
    .target(
      name: "DisplayNotifyCore",
      path: "src/DisplayNotifyCore",
      swiftSettings: [
        .swiftLanguageMode(.v6),
        .treatAllWarnings(as: .error),
      ],
    ),
    .executableTarget(
      name: "display-notify",
      dependencies: [
        "DisplayNotifyCore",
        .product(name: "ArgumentParser", package: "swift-argument-parser"),
      ],
      path: "src/display-notify",
      swiftSettings: [
        .swiftLanguageMode(.v6),
        .treatAllWarnings(as: .error),
      ],
    ),
    .testTarget(
      name: "DisplayNotifyTests",
      dependencies: ["DisplayNotifyCore", "display-notify"],
      path: "tests/DisplayNotifyTests",
      swiftSettings: [
        .swiftLanguageMode(.v6),
        .treatAllWarnings(as: .error),
      ],
    ),
  ],
)
