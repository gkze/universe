// swift-tools-version: 6.2
// Library-first macOS TCC (Transparency, Consent, and Control) privacy-list
// auditor and System Settings Accessibility remover, wrapped in the `tcctool`
// CLI.

import PackageDescription

// SwiftPM reads the manifest's top-level constant by this exact name.
// swiftlint:disable:next prefixed_toplevel_constant
internal let package = Package(
  name: "macos-tcc",
  platforms: [.macOS(.v14)],
  products: [
    .library(name: "TCCAuditCore", targets: ["TCCAuditCore"]),
    .executable(name: "tcctool", targets: ["tcctool"]),
  ],
  dependencies: [
    .package(url: "https://github.com/apple/swift-argument-parser.git", from: "1.8.2")
  ],
  targets: [
    .target(
      name: "TCCAuditCore",
      path: "src/TCCAuditCore",
      swiftSettings: [
        .swiftLanguageMode(.v6),
        .treatAllWarnings(as: .error),
      ],
    ),
    .executableTarget(
      name: "tcctool",
      dependencies: [
        "TCCAuditCore",
        .product(name: "ArgumentParser", package: "swift-argument-parser"),
      ],
      path: "src/tcctool",
      swiftSettings: [
        .swiftLanguageMode(.v6),
        .treatAllWarnings(as: .error),
      ],
    ),
    .testTarget(
      name: "TCCAuditTests",
      dependencies: ["TCCAuditCore", "tcctool"],
      path: "tests/TCCAuditTests",
      swiftSettings: [
        .swiftLanguageMode(.v6),
        .treatAllWarnings(as: .error),
      ],
    ),
  ],
)
