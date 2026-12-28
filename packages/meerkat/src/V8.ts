/** Cargo.lock pins the Rust crate. Pin the static archive separately. */
const version = "150.4.0";
const target = "aarch64-apple-darwin";
export const v8 = {
  version,
  target,
  checksum: "sha256:5aeffd8d5a0c1b79ac1d70af83d5b19099655fd9c645a794dc43f101f779838c",
  url: `https://github.com/denoland/rusty_v8/releases/download/v${version}/librusty_v8_simdutf_release_${target}.a.gz`,
} as const;

const isV8 = (row: unknown): row is { version?: unknown } =>
  typeof row === "object" && row !== null && "name" in row && row.name === "v8";

export const matchesV8 = (lock: unknown): boolean => {
  if (
    typeof lock !== "object" ||
    lock === null ||
    !("package" in lock) ||
    !Array.isArray(lock.package)
  ) {
    return false;
  }
  const crates: readonly unknown[] = lock.package;
  const versions = crates.filter((entry) => isV8(entry));
  return versions.length === 1 && versions[0]?.version === v8.version;
};
