/// JSON decoding wire shape for `tcctool/config.json`.
internal struct RawPolicyConfig: Decodable {
  internal enum CodingKeys: String, CodingKey, CaseIterable {
    case extraAppGlobs = "extraAppGlobs"
    case keepBundleIDs = "keepBundleIds"
    case keepPrefixes = "keepPrefixes"
  }

  internal struct AnyCodingKey: CodingKey {
    internal let stringValue: String
    internal let intValue: Int?

    internal init?(stringValue: String) {
      self.stringValue = stringValue
      self.intValue = nil
    }

    internal init?(intValue: Int) {
      self.stringValue = "\(intValue)"
      self.intValue = intValue
    }
  }

  internal let keepPrefixes: [String]
  internal let keepBundleIDs: [String]
  internal let extraAppGlobs: [String]

  internal init(from decoder: any Decoder) throws {
    let dynamicContainer = try decoder.container(keyedBy: AnyCodingKey.self)
    let allowedKeys = Set(CodingKeys.allCases.map(\.rawValue))
    let unknownKeys = dynamicContainer.allKeys
      .map(\.stringValue)
      .filter { !allowedKeys.contains($0) }
      .sorted()
    if let firstUnknown = unknownKeys.first {
      throw DecodingError.dataCorrupted(
        DecodingError.Context(
          codingPath: decoder.codingPath,
          debugDescription: "unknown configuration key '\(firstUnknown)'",
        )
      )
    }

    let container = try decoder.container(keyedBy: CodingKeys.self)
    let prefixes = try container.decodeIfPresent([String].self, forKey: .keepPrefixes) ?? []
    let bundleIDs = try container.decodeIfPresent([String].self, forKey: .keepBundleIDs) ?? []
    let globs =
      try container.decodeIfPresent([String].self, forKey: .extraAppGlobs)
      ?? BundleIndex.defaultExtraGlobs

    try Self.validateNonEmpty(prefixes, key: .keepPrefixes, codingPath: decoder.codingPath)
    try Self.validateNonEmpty(bundleIDs, key: .keepBundleIDs, codingPath: decoder.codingPath)
    try Self.validateNonEmpty(globs, key: .extraAppGlobs, codingPath: decoder.codingPath)

    keepPrefixes = prefixes
    keepBundleIDs = bundleIDs
    extraAppGlobs = globs
  }

  private static func validateNonEmpty(
    _ values: [String],
    key: CodingKeys,
    codingPath: [any CodingKey],
  ) throws {
    if values.contains(where: \.isEmpty) {
      throw DecodingError.dataCorrupted(
        DecodingError.Context(
          codingPath: codingPath + [key],
          debugDescription: "'\(key.rawValue)' must not contain empty strings",
        )
      )
    }
  }
}
