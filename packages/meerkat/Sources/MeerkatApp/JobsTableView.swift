import AppKit
import MeerkatKit
import SwiftUI

/// The Launch Jobs table, as an AppKit `NSTableView` with fixed row heights
/// and plain text cells.
///
/// SwiftUI's `Table` hosts every cell in its own hosting view and measures
/// each row's height through it. Traces of a scope switch (2026-11-19) put
/// the floor there: about 400 ms on the main thread per switch, a third
/// tearing down the old cells, a third measuring the new rows, a third the
/// window re-measuring the page through them. This table reloads instead:
/// it builds only the rows on screen, at a known height, from cells it
/// reuses. Selection, keyboard navigation, column resizing and the context
/// menu are AppKit's own; a header click sorts by `LaunchJobQuery`, as the
/// CLI and MCP do.
struct JobsTableView: NSViewRepresentable {
    let rows: [JobRow]
    @Binding var selection: LaunchJobID?
    /// The query's sort, which a header click changes.
    let sort: LaunchJobQuery.SortKey
    let ascending: Bool
    let sortChanged: (LaunchJobQuery.SortKey, Bool) -> Void
    /// What the context menu offers to change for a job, and what choosing
    /// one does: the panel's actions, through the same model.
    let operations: (LaunchJobID) -> [LaunchJobControl.Operation]
    /// A change is running: the menu shows its operations disabled, as the
    /// panel's buttons are, since the model runs one change at a time.
    let busy: Bool
    let act: (LaunchJobID, LaunchJobControl.Operation) -> Void

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeNSView(context: Context) -> NSScrollView {
        let table = NSTableView()
        table.style = .inset
        table.usesAlternatingRowBackgroundColors = true
        table.usesAutomaticRowHeights = false
        table.rowHeight = 22
        table.allowsMultipleSelection = false
        table.allowsEmptySelection = true
        table.allowsColumnReordering = false
        // The label takes what the window gives or takes; the other columns
        // keep their widths.
        table.columnAutoresizingStyle = .firstColumnOnlyAutoresizingStyle
        for column in Column.allCases {
            let tableColumn = NSTableColumn(identifier: column.identifier)
            tableColumn.title = column.title
            tableColumn.minWidth = column.minWidth
            tableColumn.width = column.width
            if column != .label { tableColumn.maxWidth = column.width }
            tableColumn.headerCell.alignment = column.alignment
            tableColumn.sortDescriptorPrototype = NSSortDescriptor(key: column.sortKey.rawValue, ascending: true)
            table.addTableColumn(tableColumn)
        }
        table.sortDescriptors = [NSSortDescriptor(key: sort.rawValue, ascending: ascending)]
        let coordinator = context.coordinator
        table.dataSource = coordinator
        table.delegate = coordinator
        let menu = NSMenu()
        // Items say themselves whether they are enabled (`busy`).
        menu.autoenablesItems = false
        menu.delegate = coordinator
        table.menu = menu
        coordinator.table = table

        let scroll = NSScrollView()
        scroll.documentView = table
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.drawsBackground = false
        return scroll
    }

    func updateNSView(_ scroll: NSScrollView, context: Context) {
        let coordinator = context.coordinator
        coordinator.selectionChanged = { selection = $0 }
        coordinator.sortChanged = sortChanged
        coordinator.operations = operations
        coordinator.busy = busy
        coordinator.act = act
        coordinator.show(rows, selecting: selection)
    }

    /// The table's columns, in order, with what each sorts by.
    enum Column: String, CaseIterable {
        case label, kind, loaded, pid, exit, enabled, loginItem

        var identifier: NSUserInterfaceItemIdentifier { NSUserInterfaceItemIdentifier(rawValue) }

        var title: String {
            switch self {
            case .label: "Label"
            case .kind: "Kind"
            case .loaded: "Loaded"
            case .pid: "PID"
            case .exit: "Exit"
            case .enabled: "Enabled"
            case .loginItem: "Login Items"
            }
        }

        /// The label column takes whatever width the window gives; every
        /// other column is as wide as its widest value ("Not Registered", a
        /// six-digit pid) plus the inset style's cell padding, and stays so. A table starts at zero width, and
        /// columns allowed to shrink would stay at their minimum once it
        /// grows, since only the label column grows.
        var minWidth: CGFloat { self == .label ? 220 : width }

        var width: CGFloat {
            switch self {
            case .label: 300
            case .kind: 88
            case .loaded: 56
            case .pid: 68
            case .exit: 56
            case .enabled: 84
            case .loginItem: 116
            }
        }

        var alignment: NSTextAlignment {
            switch self {
            case .pid, .exit: .right
            default: .natural
            }
        }

        /// What a click on this column's header sorts by.
        var sortKey: LaunchJobQuery.SortKey {
            switch self {
            case .label: .label
            case .kind: .kind
            case .loaded: .loaded
            case .pid: .pid
            case .exit: .exit
            case .enabled: .enabled
            case .loginItem: .loginItem
            }
        }
    }

    @MainActor
    final class Coordinator: NSObject, NSTableViewDataSource, NSTableViewDelegate, NSMenuDelegate {
        weak var table: NSTableView?
        var selectionChanged: (LaunchJobID?) -> Void = { _ in }
        var sortChanged: (LaunchJobQuery.SortKey, Bool) -> Void = { _, _ in }
        var operations: (LaunchJobID) -> [LaunchJobControl.Operation] = { _ in [] }
        var busy = false
        var act: (LaunchJobID, LaunchJobControl.Operation) -> Void = { _, _ in }
        private var rows: [JobRow] = []
        /// Set while the table is changed from the model, so the delegate
        /// does not report the model's own change back to it.
        private var applying = false

        /// Shows `rows`, changing as little of the table as it can, then
        /// selects `selection`'s row.
        func show(_ rows: [JobRow], selecting selection: LaunchJobID?) {
            guard let table else { return }
            applying = true
            defer { applying = false }
            if rows != self.rows {
                let old = self.rows
                self.rows = rows
                update(table, from: old, to: rows)
            }
            let row = selection.flatMap { id in rows.firstIndex { $0.id == id } }
            if let row {
                if table.selectedRow != row { table.selectRowIndexes([row], byExtendingSelection: false) }
            } else if table.selectedRow >= 0 {
                table.deselectAll(nil)
            }
        }

        /// A listing changes nearly every poll, a pid here, an app's job gone
        /// there, and a scope switch adds or removes most rows. A reload
        /// discards every cell on screen and builds new ones; a trace had
        /// that take the main thread up to a second. So the table changes
        /// only what changed. Rows that both lists hold keep their relative
        /// order whenever the sort is unchanged, as it is across a poll or a
        /// scope switch: the rows only one list holds are removed or
        /// inserted, and AppKit recycles the cells. The cells on screen are
        /// then rewritten in place. Only a reordering, a new sort, reloads.
        private func update(_ table: NSTableView, from old: [JobRow], to new: [JobRow]) {
            let oldIDs = old.map(\.id)
            let newIDs = new.map(\.id)
            if oldIDs != newIDs {
                let oldSet = Set(oldIDs)
                let newSet = Set(newIDs)
                guard oldIDs.filter(newSet.contains) == newIDs.filter(oldSet.contains) else {
                    return table.reloadData()
                }
                // Removals at their offsets in the old list, then insertions
                // at theirs in the new: the order a batch update applies them.
                table.beginUpdates()
                table.removeRows(
                    at: IndexSet(oldIDs.indices.filter { !newSet.contains(oldIDs[$0]) }), withAnimation: [])
                table.insertRows(
                    at: IndexSet(newIDs.indices.filter { !oldSet.contains(newIDs[$0]) }), withAnimation: [])
                table.endUpdates()
            }
            table.enumerateAvailableRowViews { rowView, row in
                guard new.indices.contains(row) else { return }
                for column in 0..<rowView.numberOfColumns {
                    (rowView.view(atColumn: column) as? JobCell)?.show(new[row])
                }
            }
        }

        func numberOfRows(in tableView: NSTableView) -> Int { rows.count }

        func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
            guard let tableColumn, let column = Column(rawValue: tableColumn.identifier.rawValue),
                rows.indices.contains(row)
            else { return nil }
            let cell =
                tableView.makeView(withIdentifier: tableColumn.identifier, owner: nil) as? JobCell
                ?? JobCell(column: column)
            cell.show(rows[row])
            return cell
        }

        func tableViewSelectionDidChange(_ notification: Notification) {
            guard !applying, let table else { return }
            let row = table.selectedRow
            selectionChanged(rows.indices.contains(row) ? rows[row].id : nil)
        }

        func tableView(_ tableView: NSTableView, sortDescriptorsDidChange oldDescriptors: [NSSortDescriptor]) {
            guard !applying, let descriptor = tableView.sortDescriptors.first,
                let key = descriptor.key.flatMap(LaunchJobQuery.SortKey.init(rawValue:))
            else { return }
            sortChanged(key, descriptor.ascending)
        }

        // MARK: The context menu

        func menuNeedsUpdate(_ menu: NSMenu) {
            menu.removeAllItems()
            guard let table, rows.indices.contains(table.clickedRow) else { return }
            let row = rows[table.clickedRow]
            menu.addItem(item("Copy Label", #selector(copy(_:)), row.label))
            if let path = row.path {
                menu.addItem(item("Copy Plist Path", #selector(copy(_:)), path))
                menu.addItem(item("Show Plist in Finder", #selector(reveal(_:)), path))
            }
            let operations = operations(row.id)
            guard !operations.isEmpty else { return }
            menu.addItem(.separator())
            for operation in operations {
                let item = NSMenuItem(
                    title: operation.menuTitle, action: #selector(change(_:)), keyEquivalent: "")
                item.target = self
                item.isEnabled = !busy
                item.representedObject = Change(id: row.id, operation: operation)
                menu.addItem(item)
            }
        }

        /// A menu item's job and operation.
        private final class Change: NSObject {
            let id: LaunchJobID
            let operation: LaunchJobControl.Operation
            init(id: LaunchJobID, operation: LaunchJobControl.Operation) {
                self.id = id
                self.operation = operation
            }
        }

        @objc private func change(_ sender: NSMenuItem) {
            guard let change = sender.representedObject as? Change else { return }
            act(change.id, change.operation)
        }

        private func item(_ title: String, _ action: Selector, _ value: String) -> NSMenuItem {
            let item = NSMenuItem(title: title, action: action, keyEquivalent: "")
            item.target = self
            item.representedObject = value
            return item
        }

        @objc private func copy(_ sender: NSMenuItem) {
            guard let text = sender.representedObject as? String else { return }
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(text, forType: .string)
        }

        @objc private func reveal(_ sender: NSMenuItem) {
            guard let path = sender.representedObject as? String else { return }
            Finder.reveal(path)
        }
    }
}

/// One cell: a text field, and for the label column, the lock that marks
/// Meerkat's own job. Reused by the table as rows scroll.
///
/// Laid out by frame, not Auto Layout, and with fonts and the lock image made
/// once: a trace of a reload had building cells with constraints take
/// about 0.4 ms each, and a reload builds about 280 of them.
private final class JobCell: NSTableCellView {
    private let column: JobsTableView.Column
    private let label = NSTextField(labelWithString: "")
    private let lock = NSImageView()

    private static let lockImage = NSImage(
        systemSymbolName: "lock.fill", accessibilityDescription: "Meerkat's own"
    )?.withSymbolConfiguration(.init(pointSize: 9, weight: .regular))
    private static let monospaced = NSFont.monospacedSystemFont(ofSize: NSFont.systemFontSize, weight: .regular)
    private static let digits = NSFont.monospacedDigitSystemFont(ofSize: NSFont.systemFontSize, weight: .regular)
    private static let regular = NSFont.systemFont(ofSize: NSFont.systemFontSize)
    private static let lockWidth: CGFloat = 14

    init(column: JobsTableView.Column) {
        self.column = column
        super.init(frame: .zero)
        identifier = column.identifier
        label.alignment = column.alignment
        label.lineBreakMode = column == .label ? .byTruncatingMiddle : .byTruncatingTail
        label.font =
            switch column {
            case .label: Self.monospaced
            case .pid, .exit: Self.digits
            default: Self.regular
            }
        addSubview(label)
        textField = label
        if column == .label {
            lock.image = Self.lockImage
            lock.contentTintColor = .secondaryLabelColor
            lock.toolTip = "Meerkat's own: change it in Settings or with meerkat agent"
            lock.isHidden = true
            addSubview(lock)
        }
    }

    /// AppKit resizes a cell with its column without calling `layout()` on
    /// a cell that has no constraints, so the frames follow here too.
    override func resizeSubviews(withOldSize oldSize: NSSize) {
        super.resizeSubviews(withOldSize: oldSize)
        placeSubviews()
    }

    override func layout() {
        super.layout()
        placeSubviews()
    }

    /// The text centered vertically across the cell, less the lock's room
    /// when it shows.
    private func placeSubviews() {
        let height = ceil(label.font?.boundingRectForFont.height ?? 16)
        let lockRoom = lock.isHidden ? 0 : Self.lockWidth
        label.frame = NSRect(
            x: 2, y: ((bounds.height - height) / 2).rounded(.down), width: max(bounds.width - 4 - lockRoom, 0),
            height: height)
        if !lock.isHidden {
            lock.frame = NSRect(
                x: bounds.width - Self.lockWidth - 2, y: 0, width: Self.lockWidth, height: bounds.height)
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    func show(_ row: JobRow) {
        let (text, color) = content(row)
        label.stringValue = text
        label.textColor = color
        switch column {
        case .label:
            label.toolTip = row.label
            let hidden = row.origin != .meerkat
            if lock.isHidden != hidden {
                lock.isHidden = hidden
                placeSubviews()
            }
        case .loaded:
            label.setAccessibilityLabel(row.state.accessibilityText)
        default:
            break
        }
    }

    private func content(_ row: JobRow) -> (String, NSColor) {
        switch column {
        case .label: (row.label, row.enabled == .disabled ? .secondaryLabelColor : .labelColor)
        case .kind: (row.kind, .secondaryLabelColor)
        case .loaded:
            switch row.state {
            case .running, .loaded: ("●", .systemBlue)
            case .notLoaded: ("○", .secondaryLabelColor)
            case .unknown: ("?", .secondaryLabelColor)
            }
        case .pid: (row.pid, row.state == .running ? .labelColor : .tertiaryLabelColor)
        case .exit: (row.lastExit, row.exitFailed ? .systemRed : .tertiaryLabelColor)
        case .enabled:
            switch row.enabled {
            case .on: ("On", .labelColor)
            case .disabled: ("Disabled", .systemOrange)
            case .unknown: ("Unknown", .secondaryLabelColor)
            }
        case .loginItem: (row.loginItemTitle.isEmpty ? "—" : row.loginItemTitle, row.loginItem.color)
        }
    }
}

extension LaunchJob.LoginItem {
    /// The Login Items column's color: approval needed stands out.
    fileprivate var color: NSColor {
        switch self {
        case .allowed: .labelColor
        case .requiresApproval: .systemOrange
        case .notRegistered, .notListed, .notApplicable: .secondaryLabelColor
        }
    }
}

extension JobRow.State {
    /// What VoiceOver reads for the Loaded column's dot.
    var accessibilityText: String {
        switch self {
        case .running: "Loaded, running"
        case .loaded: "Loaded"
        case .notLoaded: "Not loaded"
        case .unknown: "Unknown"
        }
    }
}
