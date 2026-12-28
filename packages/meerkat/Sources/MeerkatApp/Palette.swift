import AppKit
import SwiftUI

// MARK: - Palette
//
// Colour marks a resource: one system colour per metric, used on its card's
// icon, its chart, its bars and its sidebar row, so each reads as one family.
// A state's colour comes from what it means (`Status`). Everything else is
// the system's semantic label, fill and separator styles, so light, dark and
// Increase Contrast come for free.

enum Theme {
    static let cpu = Color.teal
    static let memory = Color.indigo
    static let disk = Color.orange
    static let network = Color.blue
    static let power = Color.green
    static let churn = Color.pink

    /// macOS group boxes and grouped content use a 10–12 point radius;
    /// cards are content, not windows.
    static let cardRadius: CGFloat = 12
}

/// What a state means, which decides its colour: the one map from meaning
/// to colour, for every state the app shows (rule, runtime, log level,
/// pressure, a problem's severity). Each state type says which it is, as
/// `status`; views never pick a status colour themselves.
///
/// The system green, orange and red are fill colours: as small text on a
/// light surface they reach only about 2:1 to 3.5:1 (WCAG AA asks 4.5:1), so
/// text takes `text`, and fills, chart marks and glyphs take `color`.
enum Status: CaseIterable {
    case normal, warning, critical
    /// A suggestion: worth a look, never a failure (lint findings).
    case advice
    /// Nothing to call out: quiet, secondary.
    case neutral

    var color: Color { Color(nsColor: nsColor) }

    var text: Color {
        switch self {
        case .neutral: .secondary
        case .normal, .warning, .critical, .advice: Color(nsColor: nsText)
        }
    }

    /// `color`, for AppKit views too.
    var nsColor: NSColor {
        switch self {
        case .normal: .systemGreen
        case .warning: .systemOrange
        case .critical: .systemRed
        case .advice: .systemYellow
        case .neutral: .secondaryLabelColor
        }
    }

    /// `text` for AppKit views.
    var nsText: NSColor {
        switch self {
        case .normal: .normalText
        case .warning: .warnText
        case .critical: .criticalText
        case .advice: .adviceText
        case .neutral: .secondaryLabelColor
        }
    }
}

extension NSColor {
    /// The status colours for text. In the light appearance each keeps its
    /// hue, darkened to over 5:1 against a card's fill and against a 14%
    /// tint of itself (`StatusBadge`), with Increase Contrast too. In the
    /// dark appearance the system colours already contrast, so they are
    /// used as they are.
    static let normalText = statusText(red: 0x17, green: 0x6B, blue: 0x28, dark: .systemGreen)
    static let warnText = statusText(red: 0x9A, green: 0x4A, blue: 0x00, dark: .systemOrange)
    static let criticalText = statusText(red: 0xB3, green: 0x26, blue: 0x1E, dark: .systemRed)
    static let adviceText = statusText(red: 0x7A, green: 0x5C, blue: 0x00, dark: .systemYellow)

    private static func statusText(red: Int, green: Int, blue: Int, dark: NSColor) -> NSColor {
        let light = NSColor(
            srgbRed: CGFloat(red) / 255, green: CGFloat(green) / 255, blue: CGFloat(blue) / 255, alpha: 1)
        return NSColor(name: nil) { appearance in
            let isDark =
                appearance.bestMatch(from: [
                    .aqua, .darkAqua, .accessibilityHighContrastAqua, .accessibilityHighContrastDarkAqua,
                ]).map { $0 == .darkAqua || $0 == .accessibilityHighContrastDarkAqua } ?? false
            return isDark ? dark : light
        }
    }
}
