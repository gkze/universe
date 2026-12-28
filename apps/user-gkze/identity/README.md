# identity-gkze

The `gkze` OpenPGP identity: an offline primary key with per-device signing and
authentication subkeys across three YubiKeys and the Mac Secure Enclave, plus a
single shared decryption subkey across all three YubiKeys. The certificate
itself is not committed (it contains email addresses); check any copy against
the fingerprints below.

## Key inventory

| Key                                   | Algorithm  | Device(s)                                           | Fingerprint                                          | Expires    |
| ------------------------------------- | ---------- | --------------------------------------------------- | ---------------------------------------------------- | ---------- |
| Primary (certification, offline)      | Ed25519    | Offline backups (`KEY-1..3`)                        | `F6FA F2EB E3BE F11A 8071  B271 426C BD5C 1F84 F442` | never      |
| Signing subkey (primary/spare)        | Ed25519    | 5C Nano (`38751311`), 5C NFC (`33855990`)           | `90A8 A748 D322 87FE 0F6B  9B32 3CD2 B9B6 A13A B319` | 2028-11-21 |
| Encryption subkey (shared)            | Curve25519 | All 3 YubiKeys (`38751311`, `33855990`, `38837282`) | `9069 A2D6 C548 034C 7B3C  6AFE 3D52 538D 625E 6D02` | 2028-11-21 |
| Authentication subkey (primary/spare) | Ed25519    | 5C Nano (`38751311`), 5C NFC (`33855990`)           | `DA73 618E 4C3C 00EC BB87  F3A9 00D3 F968 0843 A913` | 2028-11-21 |
| Signing subkey (backup/dock)          | Ed25519    | 5 NFC (`38837282`)                                  | `3500 F2B5 6F5D E189 6C64  24C4 FD17 B1B3 C18A 3DD5` | 2028-12-02 |
| Authentication subkey (backup/dock)   | Ed25519    | 5 NFC (`38837282`)                                  | `FE1A D696 0C6E 78A7 9C96  C0E5 6D1D E89C 2279 67AE` | 2028-12-02 |
| Signing subkey (Secure Enclave)       | NIST P-256 | Mac Secure Enclave (`zeus`)                         | `0B79 A530 0B68 6D11 4C4C  132C 2D3B EEC4 5CEE 8D64` | 2028-12-02 |
| Signing/Auth subkey (Secure Enclave)  | NIST P-256 | Mac Secure Enclave (`zeus`)                         | `B81D 0DFA D136 1475 0AD2  9209 FE70 7F86 79C8 DCC3` | 2028-12-02 |

Generated 2026-11-22 (5C Nano `38751311` + 5C NFC `33855990`); 5 NFC `38837282`
and Mac Secure Enclave subkeys bound 2026-12-02.

## Key hierarchy and hardware layout

```mermaid
flowchart TD
    Root["Offline Root Key (Ed25519, Certify only) - F6FAF2EB...1F84F442 (KEY-1..3)"]

    subgraph YK1["Spare: YubiKey 5C NFC (0006:33855990, george-spare)"]
        YK1_S["SIG: 90A8...B319 (Ed25519, Cached)"]
        YK1_D["DEC: 9069...6D02 (Curve25519, Cached)"]
        YK1_A["AUT: DA73...A913 (Ed25519, Cached)"]
    end

    subgraph YK2["Backup: YubiKey 5 NFC (0006:38837282, george-backup)"]
        YK2_S["SIG: 3500...3DD5 (Ed25519, Cached)"]
        YK2_D["DEC: 9069...6D02 (Curve25519, Cached)"]
        YK2_A["AUT: FE1A...67AE (Ed25519, Cached)"]
    end

    subgraph YK3["Primary: YubiKey 5C Nano (0006:38751311, george-primary)"]
        YK3_S["SIG: 90A8...B319 (Ed25519, Cached)"]
        YK3_D["DEC: 9069...6D02 (Curve25519, Cached)"]
        YK3_A["AUT: DA73...A913 (Ed25519, Cached)"]
    end

    subgraph SE["Mac Secure Enclave (Touch ID)"]
        SE_S["SIG: 0B79...8D64 (NIST P-256)"]
        SE_A["SIG+AUT: B81D...DCC3 (NIST P-256)"]
    end

    Root --> YK1
    Root --> YK2
    Root --> YK3
    Root --> SE
```

## Hardware preference order

The [card order](../files/openpgp-card/card-order) selects the 5C Nano,
then the 5C NFC, then the USB-A 5 NFC. Both USB-C cards hold the same
authentication key. When both are present the Nano handles requests for it.

For SSH, the [agent configuration](../mise.toml) places the Touch ID key
after the shared identity and before the USB-A backup. For commit signing,
`oct-git` tries all matching cards before calling `sq`. See the
[agent flow](../../../packages/openpgp-card/README.md#runtime-selection-flow).

## Documents

- [POLICY.md](POLICY.md): what the identity is and the rules for using it
- [CEREMONY.md](CEREMONY.md): the one-time generation runbook
- [OPERATIONS.md](OPERATIONS.md): routine and emergency procedures
- [SECURE-ENCLAVE.md](SECURE-ENCLAVE.md): Mac Secure Enclave subkey setup and usage
