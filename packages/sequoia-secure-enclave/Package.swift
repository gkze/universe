// swift-tools-version: 6.2
// The Swift half of sequoia-secure-enclave: src/Enclave.swift, beside the
// Rust module that calls it (src/ffi.rs). build.rs builds this package with
// swift-rs, which links the static library and the Swift runtime into the
// crate.

import Foundation
import PackageDescription

/// The Swift sources and the Rust modules share src/; SwiftPM builds the
/// former and is told to leave the rest alone.
private enum Layout {
  /// Where the Swift and Rust sources live.
  static let sourceDirectory: String = "src"

  /// Everything in `sourceDirectory` that isn't Swift.
  static let otherSources: [String] =
    ((try? FileManager.default.contentsOfDirectory(
      atPath: "\(Context.packageDirectory)/\(sourceDirectory)"
    )) ?? [])
    .filter { !$0.hasSuffix(".swift") }
}

// SwiftPM reads the manifest's top-level constant by this exact name.
// swiftlint:disable:next prefixed_toplevel_constant
internal let package = Package(
  name: "EnclaveShim",
  platforms: [.macOS(.v13)],
  products: [
    .library(name: "EnclaveShim", type: .static, targets: ["EnclaveShim"])
  ],
  targets: [
    .target(
      name: "EnclaveShim",
      path: Layout.sourceDirectory,
      exclude: Layout.otherSources,
      swiftSettings: [
        .swiftLanguageMode(.v6),
        .treatAllWarnings(as: .error),
      ],
    ),
    .testTarget(
      name: "EnclaveShimTests",
      dependencies: ["EnclaveShim"],
      path: "tests/EnclaveShimTests",
      swiftSettings: [
        .swiftLanguageMode(.v6),
        .treatAllWarnings(as: .error),
      ],
    ),
  ],
)
