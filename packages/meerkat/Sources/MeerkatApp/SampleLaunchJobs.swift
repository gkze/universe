#if DEBUG
    import Foundation
    import MeerkatKit

    enum SampleData {
        /// Made-up launchd jobs, one of each state the page shows, and a
        /// plist for any of them: none of this Mac's software. Changing one
        /// reaches no launchd: its launchctl does nothing, so the job reads
        /// back as it was.
        static let launchJobs = LaunchJobsSource(
            list: jobList, text: jobText,
            control: LaunchJobControl(read: jobList, launchctl: { _ in }, settle: .zero))

        private static let jobList: @Sendable () async -> LaunchJobList = {
            func job(
                _ label: String, _ domain: LaunchDomain, _ origin: LaunchJob.Origin, folder: String?,
                _ loaded: LaunchJob.Loaded, override: LaunchJob.Override = .notSet,
                loginItem: LaunchJob.LoginItem = .notApplicable, starts: LaunchDefinition.Starts = .init()
            ) -> LaunchJob? {
                guard let label = LaunchLabel(label) else { return nil }
                let definition = folder.map {
                    LaunchDefinition(
                        path: "\($0)/\(label).plist", format: .xml, program: "/usr/local/bin/\(label.rawValue)",
                        arguments: ["--serve"], starts: starts,
                        standardOut: "/Users/sample/Library/Logs/\(label.rawValue).log", disabled: false,
                        nameMismatch: false)
                }
                return LaunchJob(
                    id: LaunchJobID(domain: domain, label: label), origin: origin, definition: definition,
                    loaded: loaded, override: override, loginItem: loginItem)
            }
            let agents = "/Users/sample/Library/LaunchAgents"
            let daemons = "/Library/LaunchDaemons"
            return LaunchJobList(
                jobs: [
                    job(
                        "com.example.sync", .gui(501), .mine, folder: agents, .loaded(pid: 4211, lastExit: nil),
                        loginItem: .allowed, starts: .init(runAtLoad: true, keepAlive: .always)),
                    job(
                        "com.example.backup", .gui(501), .mine, folder: agents,
                        .loaded(pid: nil, lastExit: .idleExit), loginItem: .allowed,
                        starts: .init(interval: 3600)),
                    job(
                        "com.example.updater", .gui(501), .mine, folder: agents, .notLoaded, override: .disabled,
                        loginItem: .requiresApproval, starts: .init(onCalendar: true)),
                    job(
                        "com.example.indexer", .user(501), .mine, folder: agents,
                        .loaded(pid: nil, lastExit: .signal(15)), loginItem: .allowed,
                        starts: .init(onFileChange: true)),
                    job("com.example.helper", .gui(501), .app, folder: nil, .loaded(pid: 912, lastExit: nil)),
                    job(
                        "com.example.vpnd", .system, .daemon, folder: daemons, .loaded(pid: 388, lastExit: nil),
                        loginItem: .allowed, starts: .init(keepAlive: .conditional, onDemand: true)),
                    job(
                        "com.example.cleanup", .system, .daemon, folder: daemons,
                        .loaded(pid: nil, lastExit: .status(1)), loginItem: .notListed,
                        starts: .init(interval: 86400)),
                    job(
                        "com.gkze.meerkat.daemon", .gui(501), .meerkat, folder: nil,
                        .loaded(pid: 1355, lastExit: nil), override: .enabled),
                    job(
                        "com.apple.example.agent", .gui(501), .macOS, folder: "/System/Library/LaunchAgents",
                        .loaded(pid: 501, lastExit: nil), starts: .init(onDemand: true)),
                    job(
                        "com.apple.example.daemon", .system, .macOS, folder: "/System/Library/LaunchDaemons",
                        .loaded(pid: nil, lastExit: .status(0)), starts: .init(onDemand: true)),
                ].compactMap { $0 },
                problems: ["/Library/LaunchAgents/com.example.broken.plist: is not a property list"])
        }

        private static let jobText: @Sendable (LaunchDefinition) -> Result<String, any Error> = { definition in
            .success(
                """
                <?xml version="1.0" encoding="UTF-8"?>
                <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
                <plist version="1.0">
                <dict>
                \t<key>Label</key>
                \t<string>\(URL(filePath: definition.path).deletingPathExtension().lastPathComponent)</string>
                \t<key>ProgramArguments</key>
                \t<array>
                \t\t<string>\(definition.program ?? "")</string>
                \t\t<string>--serve</string>
                \t</array>
                \t<key>RunAtLoad</key>
                \t<true/>
                </dict>
                </plist>
                """)
        }
    }
#endif
