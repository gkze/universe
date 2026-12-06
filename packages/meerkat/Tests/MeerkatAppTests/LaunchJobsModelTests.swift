import Foundation
import MeerkatKit
import Synchronization
import Testing

@testable import MeerkatApp

/// The Launch Jobs page's state, over sample data's jobs: the rows its scope,
/// search and sort leave, the counts over them, its reads, and the selected
/// job's plist.
@MainActor
struct LaunchJobsModelTests {
    /// Third Party first, so macOS's own do not bury the rest; Meerkat's own
    /// job is third party.
    @Test func theScopeChoosesTheRows() async {
        let model = LaunchJobsModel(source: SampleData.launchJobs)
        #expect(model.rows.isEmpty && model.readAt == nil && !model.hasListing)
        await model.refresh()
        #expect(model.readAt != nil && model.hasListing)
        #expect(model.scope == .thirdParty)
        #expect(model.rows.count == 8)
        #expect(!model.rows.contains { $0.origin == .macOS })
        #expect(model.rows.contains { $0.origin == .meerkat })

        // The click commits the picker's selection; the table follows on the
        // next main-queue turn.
        model.scope = .macOS
        #expect(model.shownScope == .thirdParty && model.rows.count == 8)
        await model.pendingScope?.value
        #expect(model.shownScope == .macOS)
        #expect(model.rows.map(\.origin) == [.macOS, .macOS])
        model.scope = .all
        await model.pendingScope?.value
        #expect(model.rows.count == 10)
    }

    @Test func searchMatchesLabelsAndPrograms() async {
        let model = LaunchJobsModel(source: SampleData.launchJobs)
        await model.refresh()
        model.search = "VPND"
        #expect(model.rows.map(\.label) == ["com.example.vpnd"] && model.isSearching)
        model.search = "/usr/local/bin/com.example.sync"
        #expect(model.rows.count == 1)
        model.search = "  "
        #expect(model.rows.count == 8 && !model.isSearching)
    }

    /// The strip counts what the table shows, scope and search included.
    @Test func countsFollowTheRowsShown() async {
        let model = LaunchJobsModel(source: SampleData.launchJobs)
        await model.refresh()
        let counts = model.counts
        #expect(counts.jobs == 8 && counts.loaded == 7 && counts.running == 4)
        #expect(counts.disabled == 1)
        // cleanup's status 1 is a failure; indexer's SIGTERM is a stop, and
        // backup's idle exit the memory manager's doing.
        #expect(counts.failed == 1)
        model.search = "cleanup"
        #expect(model.counts.jobs == 1 && model.counts.failed == 1)
    }

    /// A header click sorts by the shared query's key; a scope change filters
    /// the sorted list and keeps its order.
    @Test func rowsSortByTheChosenKey() async {
        let model = LaunchJobsModel(source: SampleData.launchJobs)
        await model.refresh()
        #expect(model.rows.map(\.label) == model.rows.map(\.label).sorted())
        model.sort(by: .pid, ascending: true)
        #expect(model.rows.first?.pid == "388" && model.rows.last?.pid == "—")
        model.sort(by: .exit, ascending: true)
        #expect(model.rows.first?.exitFailed == true)
        model.sort(by: .label, ascending: false)
        #expect(model.rows.map(\.label) == model.rows.map(\.label).sorted().reversed())
        model.sort(by: .loaded, ascending: true)
        model.scope = .all
        await model.pendingScope?.value
        #expect(model.rows.count == 10 && model.rows.first?.state == .running)
        #expect(model.query.sort == .loaded && model.query.scope == .all)
    }

    /// The app's filters beyond the scope: one domain, and loaded only.
    @Test func filtersMatchTheCLIs() async {
        let model = LaunchJobsModel(source: SampleData.launchJobs)
        await model.refresh()
        model.domain = .system
        #expect(model.rows.allSatisfy { $0.id.domain == .system } && model.rows.count == 2 && model.isFiltered)
        model.domain = nil
        model.loadedOnly = true
        #expect(model.rows.count == 7 && !model.rows.contains { $0.state == .notLoaded })
        #expect(model.counts.jobs == 7)
    }

    /// The panel offers what `LaunchJobControl` plans for the job's state,
    /// and nothing for macOS's or Meerkat's own; ending a process asks first.
    @Test func actionsFollowTheJob() async throws {
        let model = LaunchJobsModel(source: SampleData.launchJobs)
        await model.refresh()
        let jobs = try #require(model.list?.jobs)
        let running = try #require(jobs.first { $0.origin == .mine && $0.loaded.pid != nil })
        let offered = try LaunchJobsModel.operations(for: running).get()
        #expect(offered.allowed.contains(.stop) && offered.allowed.contains(.restart))
        #expect(!offered.allowed.contains(.start) && offered.loadHeld == nil)
        // A disabled job that isn't loaded says why Load isn't offered.
        let disabled = try #require(jobs.first { $0.origin == .mine && $0.override == .disabled })
        let held = try LaunchJobsModel.operations(for: disabled).get()
        #expect(held.allowed == [.enable] && held.loadHeld == .disabled(disabled.id))
        let macOS = try #require(jobs.first { $0.origin == .macOS })
        guard case .failure(.macOSs) = LaunchJobsModel.operations(for: macOS) else {
            Issue.record("macOS's job offered changes")
            return
        }
        let meerkat = try #require(jobs.first { $0.origin == .meerkat })
        guard case .failure(.meerkatsOwn) = LaunchJobsModel.operations(for: meerkat) else {
            Issue.record("Meerkat's job offered changes")
            return
        }
        model.request(.stop, on: running.id)
        // It is KeepAlive, so the confirmation offers Unload, which keeps it stopped.
        #expect(running.definition?.starts.keepAlive == .always)
        let pending = try #require(model.pendingConfirmation)
        #expect(pending.id == running.id && pending.operation == .stop && pending.instead == .unload)
        #expect(pending.insteadNote == LaunchJobControl.remedy(.stop, for: running)?.note)
        #expect(model.selection == running.id)
        model.pendingConfirmation = nil
        // Sample data's launchctl does nothing, so the job reads back as it
        // was, and the panel says launchd didn't show the change.
        await model.perform(.disable, on: running.id)
        #expect(model.changing == nil && model.changeMessage?.isError == false)
        #expect(model.changeMessage?.text.contains("didn't show the change") == true)
    }

    /// What a change says lands on its job's panel: launchctl's failure as
    /// an error, KeepAlive's note after a stop as a note. A change asked
    /// for from the context menu selects its row, so the panel shows it.
    @Test func aChangeReportsItsFailureAndItsNote() async throws {
        let sample = SampleData.launchJobs
        let failing = LaunchJobsModel(
            source: LaunchJobsSource(
                list: sample.list, text: sample.text,
                control: LaunchJobControl(
                    read: sample.list, launchctl: { _ in throw CocoaError(.fileWriteNoPermission) },
                    settle: .zero)))
        await failing.refresh()
        let jobs = try #require(failing.list?.jobs)
        let running = try #require(
            jobs.first { $0.origin == .mine && $0.loaded.pid != nil && $0.override != .disabled })
        failing.request(.stop, on: running.id)
        #expect(failing.selection == running.id && failing.pendingConfirmation?.id == running.id)
        failing.pendingConfirmation = nil
        await failing.perform(.disable, on: running.id)
        #expect(failing.changeMessage?.id == running.id && failing.changeMessage?.isError == true)

        let model = LaunchJobsModel(source: sample)
        await model.refresh()
        await model.perform(.stop, on: running.id)
        let message = try #require(model.changeMessage)
        let note = try #require(LaunchJobControl.remedy(.stop, for: running)?.note)
        #expect(!message.isError && message.text.contains(note))
    }

    /// One change at a time: a request for another job while one runs says
    /// to wait instead of vanishing; a repeat for the same job says nothing.
    @Test func aChangeWhileAnotherRunsSaysToWait() async throws {
        let gate = Gate()
        let sample = SampleData.launchJobs
        let model = LaunchJobsModel(
            source: LaunchJobsSource(
                list: sample.list, text: sample.text,
                control: LaunchJobControl(read: sample.list, launchctl: { _ in await gate.wait() }, settle: .zero)))
        await model.refresh()
        let mine = try #require(
            model.list?.jobs.filter { $0.origin == .mine && $0.loaded.isLoaded && $0.override != .disabled })
        try #require(mine.count >= 2)
        let first = Task { await model.perform(.disable, on: mine[0].id) }
        while model.changing == nil { await Task.yield() }
        await model.perform(.disable, on: mine[0].id)
        #expect(model.changeMessage == nil)
        await model.perform(.disable, on: mine[1].id)
        #expect(model.changeMessage?.id == mine[1].id && model.changeMessage?.isError == true)
        await gate.open()
        await first.value
        #expect(model.changing == nil)
    }

    /// A selected job that leaves the listing closes the panel.
    @Test func aJobThatLeavesTheListingIsDeselected() async throws {
        let sample = SampleData.launchJobs
        let gone = Mutex(false)
        let model = LaunchJobsModel(
            source: LaunchJobsSource(
                list: {
                    let jobs = await sample.list()
                    return gone.withLock { $0 } ? LaunchJobList(jobs: [], problems: jobs.problems) : jobs
                },
                text: sample.text, control: sample.control))
        await model.refresh()
        model.selection = model.rows.first?.id
        #expect(model.selection != nil)
        gone.withLock { $0 = true }
        await model.refresh()
        #expect(model.selection == nil)
    }

    /// The poll and Refresh can overlap: a read that began first and ends
    /// last must not replace the newer listing.
    @Test func aStaleReadDoesNotReplaceANewerOne() async throws {
        let gate = Gate()
        let older = LaunchJobList(jobs: [], problems: ["older"])
        let newer = LaunchJobList(jobs: [], problems: ["newer"])
        let reads = Mutex(0)
        let model = LaunchJobsModel(
            source: LaunchJobsSource(
                list: {
                    let read = reads.withLock {
                        $0 += 1
                        return $0
                    }
                    if read == 1 { await gate.wait() }
                    return read == 1 ? older : newer
                },
                text: { _ in .success("") },
                control: LaunchJobControl(read: { newer }, launchctl: { _ in })))
        let first = Task { await model.refresh() }
        while reads.withLock({ $0 }) < 1 { await Task.yield() }
        await model.refresh()
        #expect(model.list == newer)
        await gate.open()
        await first.value
        #expect(model.list == newer)
    }

    @Test func theSelectionsPlistIsRead() async throws {
        let model = LaunchJobsModel(source: SampleData.launchJobs)
        await model.refresh()
        let withPlist = try #require(model.list?.jobs.first { $0.definition != nil })
        model.selection = withPlist.id
        await model.loadPlist()
        guard case .text(let text) = model.plist else {
            Issue.record("no plist text: \(String(describing: model.plist))")
            return
        }
        #expect(text.contains("<key>Label</key>"))
        // A job without a plist has none to show, and the last one's text
        // does not stay behind.
        model.selection = model.list?.jobs.first { $0.definition == nil }?.id
        await model.loadPlist()
        #expect(model.plist == nil)
    }

    /// A read the page cancelled (the selection moved on) leaves no text.
    @Test func aCancelledPlistReadIsDropped() async throws {
        let model = LaunchJobsModel(source: SampleData.launchJobs)
        await model.refresh()
        model.selection = model.list?.jobs.first { $0.definition != nil }?.id
        let load = Task { await model.loadPlist() }
        load.cancel()
        await load.value
        #expect(model.plist == nil)
    }
}

/// Holds a read until the test lets it go.
private actor Gate {
    private var waiters: [CheckedContinuation<Void, Never>] = []
    private var isOpen = false

    func wait() async {
        if isOpen { return }
        await withCheckedContinuation { waiters.append($0) }
    }

    func open() {
        isOpen = true
        for waiter in waiters { waiter.resume() }
        waiters.removeAll()
    }
}
