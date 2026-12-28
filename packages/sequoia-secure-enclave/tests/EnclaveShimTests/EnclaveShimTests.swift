import Foundation
import Testing

@testable import EnclaveShim

/// Unit tests for `Enclave.OutputBuffer`, `Enclave.PrecomputedDigest`, and the
/// C ABI guard rails in `Enclave.swift`.
internal struct EnclaveShimTests {
  /// Canary byte placed beyond the declared capacity to catch out-of-bounds
  /// writes.
  private static let canary: UInt8 = 0xA5

  @Test
  internal func outputBufferWritesPayloadWithinCapacity() {
    let capacity = 8
    var storage = Array(repeating: Self.canary, count: capacity + 4)
    var length = -1

    let status = storage.withUnsafeMutableBufferPointer { buf -> Int32 in
      guard let base = buf.baseAddress else {
        return -1
      }
      return withUnsafeMutablePointer(to: &length) { lengthPtr in
        Enclave.OutputBuffer(start: base, capacity: capacity, length: lengthPtr).respond {
          Data([1, 2, 3, 4, 5, 6, 7, 8])
        }
      }
    }

    #expect(status == 0)
    #expect(length == capacity)
    #expect(Array(storage[0..<capacity]) == [1, 2, 3, 4, 5, 6, 7, 8])
    #expect(Array(storage[capacity...]) == Array(repeating: Self.canary, count: 4))
  }

  @Test
  internal func outputBufferRejectsNonPositiveCapacityWithoutWriting() {
    for badCapacity in [-10, -1, 0] {
      var storage = Array(repeating: Self.canary, count: 4)
      var length = 99

      let status = storage.withUnsafeMutableBufferPointer { buf -> Int32 in
        guard let base = buf.baseAddress else {
          return -1
        }
        return withUnsafeMutablePointer(to: &length) { lengthPtr in
          Enclave.OutputBuffer(start: base, capacity: badCapacity, length: lengthPtr).respond {
            Data([0xFF])
          }
        }
      }

      #expect(status == 1)
      #expect(length == 0)
      #expect(storage == Array(repeating: Self.canary, count: 4))
    }
  }

  @Test
  internal func outputBufferTruncatesOverflowErrorWithoutOverwritingCanary() {
    let capacity = 12
    var storage = Array(repeating: Self.canary, count: capacity + 8)
    var length = -1

    let status = storage.withUnsafeMutableBufferPointer { buf -> Int32 in
      guard let base = buf.baseAddress else {
        return -1
      }
      return withUnsafeMutablePointer(to: &length) { lengthPtr in
        Enclave.OutputBuffer(start: base, capacity: capacity, length: lengthPtr).respond {
          Data(repeating: 0x11, count: capacity + 1)
        }
      }
    }

    #expect(status == 1)
    #expect(length > 0 && length <= capacity)
    #expect(Array(storage[capacity...]) == Array(repeating: Self.canary, count: 8))
    let message = String(bytes: storage[0..<length], encoding: .utf8) ?? ""
    #expect(message.hasPrefix("result needs"))
  }

  @Test
  internal func precomputedDigestExposesExact32Bytes() {
    let bytes = Array(UInt8(0)..<UInt8(32))
    let digest = Enclave.PrecomputedDigest(bytes: bytes)

    #expect(Enclave.PrecomputedDigest.byteCount == 32)
    #expect(Array(digest) == bytes)
    let copied = digest.withUnsafeBytes { Array($0) }
    #expect(copied == bytes)
  }

  @Test
  internal func enclavePublicPointRejectsNegativeBlobLengthAndCorruptBlob() {
    let capacity = 128
    var out = Array(repeating: Self.canary, count: capacity + 4)
    var length = -1
    let blob: [UInt8] = [0x01, 0x02, 0x03]

    let negStatus = out.withUnsafeMutableBufferPointer { buf -> Int32 in
      guard let base = buf.baseAddress else {
        return -1
      }
      return blob.withUnsafeBufferPointer { blobBuf -> Int32 in
        guard let blobBase = blobBuf.baseAddress else {
          return -1
        }
        return enclavePublicPoint(blobBase, -1, base, capacity, &length)
      }
    }

    #expect(negStatus == 1)
    #expect(length > 0 && length <= capacity)
    #expect(Array(out[capacity...]) == Array(repeating: Self.canary, count: 4))
    let negMsg = String(bytes: out[0..<length], encoding: .utf8) ?? ""
    #expect(negMsg.contains("invalid key blob length: -1"))

    let badStatus = out.withUnsafeMutableBufferPointer { buf -> Int32 in
      guard let base = buf.baseAddress else {
        return -1
      }
      return blob.withUnsafeBufferPointer { blobBuf -> Int32 in
        guard let blobBase = blobBuf.baseAddress else {
          return -1
        }
        return enclavePublicPoint(blobBase, blob.count, base, capacity, &length)
      }
    }

    #expect(badStatus == 1)
    #expect(length > 0 && length <= capacity)
    #expect(Array(out[capacity...]) == Array(repeating: Self.canary, count: 4))
  }

  @Test
  internal func enclaveSignDigestRejectsWrongDigestLengthBeforeLoadingKey() {
    let capacity = 128
    let blob: [UInt8] = [0x01, 0x02, 0x03]
    let digest = Array(repeating: UInt8(0x42), count: 33)

    for badLen in [-1, 0, 20, 31, 33] {
      var out = Array(repeating: Self.canary, count: capacity + 4)
      var length = -1

      let status = out.withUnsafeMutableBufferPointer { buf -> Int32 in
        guard let base = buf.baseAddress else {
          return -1
        }
        return blob.withUnsafeBufferPointer { blobBuf -> Int32 in
          guard let blobBase = blobBuf.baseAddress else {
            return -1
          }
          return digest.withUnsafeBufferPointer { digestBuf -> Int32 in
            guard let digestBase = digestBuf.baseAddress else {
              return -1
            }
            return enclaveSignDigest(
              blobBase,
              blob.count,
              digestBase,
              badLen,
              base,
              capacity,
              &length,
            )
          }
        }
      }

      #expect(status == 1)
      #expect(length > 0 && length <= capacity)
      #expect(Array(out[capacity...]) == Array(repeating: Self.canary, count: 4))
      let msg = String(bytes: out[0..<length], encoding: .utf8) ?? ""
      #expect(msg.contains("expected a 32-byte SHA-256 digest"))
    }
  }

  @Test
  internal func enclaveSignDigestRejectsNegativeBlobLengthWithValidDigest() {
    let capacity = 128
    var out = Array(repeating: Self.canary, count: capacity + 4)
    var length = -1
    let blob: [UInt8] = [0x01, 0x02, 0x03]
    let digest = Array(repeating: UInt8(0x42), count: Enclave.PrecomputedDigest.length)

    let status = out.withUnsafeMutableBufferPointer { buf -> Int32 in
      guard let base = buf.baseAddress else {
        return -1
      }
      return blob.withUnsafeBufferPointer { blobBuf -> Int32 in
        guard let blobBase = blobBuf.baseAddress else {
          return -1
        }
        return digest.withUnsafeBufferPointer { digestBuf -> Int32 in
          guard let digestBase = digestBuf.baseAddress else {
            return -1
          }
          return enclaveSignDigest(
            blobBase,
            -1,
            digestBase,
            digest.count,
            base,
            capacity,
            &length,
          )
        }
      }
    }

    #expect(status == 1)
    #expect(length > 0 && length <= capacity)
    #expect(Array(out[capacity...]) == Array(repeating: Self.canary, count: 4))
    let msg = String(bytes: out[0..<length], encoding: .utf8) ?? ""
    #expect(msg.contains("invalid key blob length: -1"))
  }
}
