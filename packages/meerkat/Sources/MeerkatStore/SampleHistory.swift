import Foundation
import MeerkatKit

extension SampleStore {
    public static let historyLimits = 1...1000
    public static let defaultHistoryLimit = 100

    public struct TimedSample: Encodable, Sendable {
        /// ISO 8601, UTC.
        public let captured: String
        public let metrics: [String: Double]
    }

    public func history(label: String, limit: Int) throws -> [TimedSample] {
        let formatter = ISO8601DateFormatter()
        return try recentMetrics(label: label, limit: limit).map {
            TimedSample(
                captured: formatter.string(
                    from: Date(timeIntervalSince1970: TimeInterval($0.capturedUnix))),
                metrics: $0.metrics.metrics)
        }
    }

    /// SQLite may wait behind another writer. Keep that wait off the cooperative pool.
    public static func save(
        _ sample: SystemSample, at path: String, limits: Limits, label: String, retain: Int?) async throws {
        try await withCheckedThrowingContinuation {
            (continuation: CheckedContinuation<Void, any Error>) in
            DispatchQueue.global(qos: .utility).async {
                continuation.resume(
                    with: Result {
                        try SampleStore(path: path, limits: limits).record(
                            sample, label: label, retain: retain)
                    })
            }
        }
    }
}
