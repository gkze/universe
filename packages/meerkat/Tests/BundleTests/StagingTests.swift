import ArgumentParser
import Foundation
import Testing

@testable import bundle

internal struct StagingTests {
  // Qualify in type position so Foundation’s #bundle macro cannot shadow the module.
  private typealias BundleCommand = bundle.Bundle

  private let files = FileManager.default
  private let arguments = [
    "--app", "MeerkatApp", "--app-version", "1.2.3", "--minimum-system-version", "27.0",
    "--developer-dir", "Developer", "--cli", "meerkat", "--daemon", "meerkatd",
    "--typescript", "typescript", "--runtime-types", "deno.d.ts", "--lint-toolchain", "lint",
    "--notices", "notices", "--network-filter", "filter",
  ]

  @Test
  internal func assemblyExcludesSigningAndPublication() throws {
    let app = files.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).app")
    let assembly = arguments + ["--assemble-only"]
    let base = assembly + ["--output", app.path]
    #expect(try BundleCommand.parse(base).assembleOnly)
    #expect(throws: (any Error).self) { try BundleCommand.parse(assembly) }
    let forbidden = [
      ["--identity", "developer"], ["--notarize"], ["--archive", "app.zip"],
      ["--overwrite-archive"], ["--install"], ["--install-destination", "App.app"],
      ["--app-profile", "app"], ["--network-filter-profile", "filter"],
      ["--app-profile", "app", "--network-filter-profile", "filter"],
    ]
    for options in forbidden {
      #expect(throws: (any Error).self) { try BundleCommand.parse(base + options) }
    }
    let signed = try BundleCommand.parse(arguments + ["--identity", "developer"])
    #expect(!signed.assembleOnly)
    #expect(signed.identity == "developer")
  }

  @Test
  internal func neverReplacesOutputCreatedDuringAssembly() throws {
    let root = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    let app = root.appendingPathComponent("Meerkat.app")
    let staging = try files.makeBundleStagingDirectory(for: app)
    defer { try? files.removeItem(at: root) }
    let marker = staging.appendingPathComponent("assembled")
    try Data("new".utf8).write(to: marker)
    let command = arguments + ["--assemble-only", "--output", app.path]
    _ = try BundleCommand.parse(command)
    try files.createDirectory(at: app, withIntermediateDirectories: false)
    #expect(throws: (any Error).self) { try BundleCommand.parse(command) }
    #expect(throws: POSIXError.self) { try files.publishFreshAssembly(at: staging, to: app) }
    #expect(try files.contentsOfDirectory(atPath: app.path).isEmpty)
    try files.removeItem(at: app)
    let target = root.appendingPathComponent("missing")
    try files.createSymbolicLink(at: app, withDestinationURL: target)
    #expect(throws: (any Error).self) { try BundleCommand.parse(command) }
    #expect(throws: POSIXError.self) { try files.publishFreshAssembly(at: staging, to: app) }
    #expect(try files.destinationOfSymbolicLink(atPath: app.path) == target.path)
    try files.removeItem(at: app)
    try files.publishFreshAssembly(at: staging, to: app)
    #expect(try Data(contentsOf: app.appendingPathComponent("assembled")) == Data("new".utf8))
  }

  @Test
  internal func neverReusesAnotherAssembly() throws {
    let root = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    let app = root.appendingPathComponent("Sample.app")
    let first = try files.makeBundleStagingDirectory(for: app)
    defer { try? files.removeItem(at: root) }
    let obsolete = first.appendingPathComponent("Obsolete.bundle")
    try files.createDirectory(at: obsolete, withIntermediateDirectories: false)

    let second = try files.makeBundleStagingDirectory(for: app)
    #expect(first != second)
    #expect(try files.contentsOfDirectory(atPath: second.path).isEmpty)
    #expect(files.fileExists(atPath: obsolete.path))
  }
}
