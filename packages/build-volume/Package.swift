// swift-tools-version: 6.2
import PackageDescription

// SwiftPM requires this manifest binding.
// swiftlint:disable:next prefixed_toplevel_constant
internal let package = Package(
  name: "build-volume",
  platforms: [.macOS(.v14)],
  targets: [
    .executableTarget(
      name: "Markers",
      path: "src/Markers",
      swiftSettings: [.treatAllWarnings(as: .error)],
    ),
    .testTarget(
      name: "MarkerTests",
      dependencies: ["Markers"],
      path: "tests",
      swiftSettings: [.treatAllWarnings(as: .error)],
    ),
  ],
)
