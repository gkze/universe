import ArgumentParser

/// Entrypoint for the `tcctool` CLI facade over `TCCAuditCore`.
@main
internal struct TCCToolMain: ParsableCommand {
  /// Root command configuration.
  internal static let configuration = CommandConfiguration(
    commandName: "tcctool",
    abstract: "Audit and clean macOS TCC privacy permissions via System Settings.",
    subcommands: [
      AuditCommand.self,
      CleanCommand.self,
      RemoveCommand.self,
    ],
  )
}
