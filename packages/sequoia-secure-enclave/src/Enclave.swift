// The Secure Enclave, through CryptoKit, as C functions for ffi.rs
// beside it. CryptoKit is Swift-only, so this is the one part written in
// Swift.
//
// Each operation returning bytes writes its result into the caller's buffer and
// its length into `length`, returning 0; on failure it writes a UTF-8 error
// message instead and returns 1.

import CryptoKit
import Foundation
import LocalAuthentication
import Security

/// The pieces the C functions below share.
internal enum Enclave {
  /// Precomputed SHA-256 digest from OpenPGP.
  ///
  /// The Secure Enclave then signs exactly the bytes OpenPGP hashed.
  /// CryptoKit has no public initializer for its own digest types and
  /// accepts any type conforming to `Digest`.
  internal struct PrecomputedDigest: Digest {
    /// Byte length of the SHA-256 digest.
    internal static let length: Int = 32

    internal static var byteCount: Int { length }

    /// The digest's bytes.
    internal let bytes: [UInt8]

    internal var description: String { "PrecomputedDigest(\(bytes.count) bytes)" }

    /// Calls `body` with the digest's bytes.
    ///
    /// - Parameter body: The closure that reads the bytes.
    /// - Returns: What `body` returns.
    /// - Throws: What `body` throws.
    internal func withUnsafeBytes<Result>(
      _ body: (UnsafeRawBufferPointer) throws -> Result
    ) rethrows -> Result {
      try bytes.withUnsafeBytes(body)
    }

    /// An iterator over the digest's bytes.
    ///
    /// - Returns: The iterator.
    internal func makeIterator() -> IndexingIterator<[UInt8]> {
      bytes.makeIterator()
    }
  }

  /// A failure reported to the Rust crate as a message.
  internal enum Failure: Error, CustomStringConvertible {
    /// The key's access control couldn't be created.
    case accessControl(String)
    /// The key blob length was negative.
    case badBlobLength(Int)
    /// The digest wasn't 32 bytes.
    case badDigestLength(Int)
    /// The caller's buffer can't hold the result.
    case bufferTooSmall(needed: Int, capacity: Int)

    internal var description: String {
      switch self {
      case .accessControl(let reason):
        "cannot create the key's access control: \(reason)"

      case .badBlobLength(let length):
        "invalid key blob length: \(length)"

      case .badDigestLength(let length):
        "expected a \(PrecomputedDigest.length)-byte SHA-256 digest, got \(length) bytes"

      case .bufferTooSmall(let needed, let capacity):
        "result needs \(needed) bytes, buffer holds \(capacity)"
      }
    }
  }

  /// The caller's output buffer: `capacity` writable bytes at `start`, and
  /// where to store how many were written.
  internal struct OutputBuffer {
    /// The first byte.
    internal let start: UnsafeMutablePointer<UInt8>
    /// How many bytes the buffer holds.
    internal let capacity: Int
    /// Where the written length goes.
    internal let length: UnsafeMutablePointer<Int>

    /// Runs `body` and copies its result into the buffer.
    ///
    /// If `body` throws, or the result doesn't fit, copies the error's
    /// message (cut to fit) instead.
    ///
    /// - Parameter body: Produces the result.
    /// - Returns: 0 on success, 1 on failure.
    internal func respond(_ body: () throws -> Data) -> Int32 {
      guard capacity > 0 else {
        length.pointee = 0
        return 1
      }
      do {
        let result = try body()
        guard result.count <= capacity else {
          throw Failure.bufferTooSmall(needed: result.count, capacity: capacity)
        }
        write(result)
        return 0
      } catch {
        write(Data(String(describing: error).utf8.prefix(capacity)))
        return 1
      }
    }

    private func write(_ bytes: Data) {
      bytes.copyBytes(to: start, count: bytes.count)
      length.pointee = bytes.count
    }
  }

  /// Reads a key from its blob.
  ///
  /// - Parameters:
  ///   - blob: The blob's first byte.
  ///   - blobLength: The blob's length.
  ///   - context: Authentication for signing; `nil` where none is needed.
  /// - Returns: The key.
  /// - Throws: When the blob isn't a key of this Secure Enclave.
  internal static func loadKey(
    _ blob: UnsafePointer<UInt8>,
    _ blobLength: Int,
    context: LAContext?,
  ) throws -> SecureEnclave.P256.Signing.PrivateKey {
    guard blobLength >= 0 else {
      throw Failure.badBlobLength(blobLength)
    }
    return try SecureEnclave.P256.Signing.PrivateKey(
      dataRepresentation: Data(bytes: blob, count: blobLength),
      authenticationContext: context,
    )
  }
}

/// Creates a P-256 signing key in the Secure Enclave.
///
/// The key is usable only after Touch ID with any enrolled finger (no
/// password fallback). The result is CryptoKit's data representation: an
/// opaque blob only this Mac's Secure Enclave can use.
///
/// - Parameters:
///   - out: The output buffer's first byte.
///   - capacity: The output buffer's size.
///   - length: Where the written length goes.
/// - Returns: 0 on success, 1 on failure.
@_cdecl("enclave_generate")
public func enclaveGenerate(
  _ out: UnsafeMutablePointer<UInt8>,
  _ capacity: Int,
  _ length: UnsafeMutablePointer<Int>,
) -> Int32 {
  Enclave.OutputBuffer(start: out, capacity: capacity, length: length).respond {
    var error: Unmanaged<CFError>?
    guard
      let access = SecAccessControlCreateWithFlags(
        nil,
        kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
        [.privateKeyUsage, .biometryAny],
        &error,
      )
    else {
      throw Enclave.Failure.accessControl(
        error.map { String(describing: $0.takeRetainedValue()) } ?? "unknown error"
      )
    }
    return try SecureEnclave.P256.Signing.PrivateKey(accessControl: access).dataRepresentation
  }
}

/// Validates an uncompressed point without creating a Secure Enclave key.
///
/// - Parameter point: The first of 65 readable X9.63 bytes.
/// - Returns: 1 if CryptoKit accepts the point on P-256, otherwise 0.
@_cdecl("enclave_validate_point")
public func enclaveValidatePoint(_ point: UnsafePointer<UInt8>) -> Int32 {
  let uncompressedPointLength = 65
  let bytes = Data(bytes: point, count: uncompressedPointLength)
  return (try? P256.Signing.PublicKey(x963Representation: bytes)) == nil ? 0 : 1
}

/// The key's public point, uncompressed (0x04 || x || y, 65 bytes).
///
/// - Parameters:
///   - blob: The key blob's first byte.
///   - blobLength: The key blob's length.
///   - out: The output buffer's first byte.
///   - capacity: The output buffer's size.
///   - length: Where the written length goes.
/// - Returns: 0 on success, 1 on failure.
@_cdecl("enclave_public_point")
public func enclavePublicPoint(
  _ blob: UnsafePointer<UInt8>,
  _ blobLength: Int,
  _ out: UnsafeMutablePointer<UInt8>,
  _ capacity: Int,
  _ length: UnsafeMutablePointer<Int>,
) -> Int32 {
  Enclave.OutputBuffer(start: out, capacity: capacity, length: length).respond {
    try Enclave.loadKey(blob, blobLength, context: nil).publicKey.x963Representation
  }
}

/// Signs the SHA-256 digest after Touch ID.
///
/// The result is the raw signature, r || s (64 bytes).
///
/// - Parameters:
///   - blob: The key blob's first byte.
///   - blobLength: The key blob's length.
///   - digest: The digest's first byte.
///   - digestLength: The digest's length (32).
///   - out: The output buffer's first byte.
///   - capacity: The output buffer's size.
///   - length: Where the written length goes.
/// - Returns: 0 on success, 1 on failure.
@_cdecl("enclave_sign_digest")
public func enclaveSignDigest(
  _ blob: UnsafePointer<UInt8>,
  _ blobLength: Int,
  _ digest: UnsafePointer<UInt8>,
  _ digestLength: Int,
  _ out: UnsafeMutablePointer<UInt8>,
  _ capacity: Int,
  _ length: UnsafeMutablePointer<Int>,
) -> Int32 {
  Enclave.OutputBuffer(start: out, capacity: capacity, length: length).respond {
    guard digestLength == Enclave.PrecomputedDigest.length else {
      throw Enclave.Failure.badDigestLength(digestLength)
    }
    let context = LAContext()
    // Shown in the Touch ID prompt.
    context.localizedReason = "sign with your OpenPGP Secure Enclave key"
    let key = try Enclave.loadKey(blob, blobLength, context: context)
    let bytes = Array(UnsafeBufferPointer(start: digest, count: digestLength))
    return try key.signature(for: Enclave.PrecomputedDigest(bytes: bytes)).rawRepresentation
  }
}
