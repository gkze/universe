/**
 * Static safety lists, pure formatters, and stem normalization for `org-dir`.
 */

export const RECORDS_DEFAULT = ".org-dir";
export const DEFAULT_DEPTH = 2;
export const KIBIBYTE = 1024;
export const MIN_ROOT_SEGMENTS = 2;
export const MAX_UNIQUE_ATTEMPTS = 10_000;
export const HASH_PREVIEW_LENGTH = 16;
export const TOP_EXT_LIMIT = 20;
export const NAME_COL_WIDTH = 60;
export const SIZE_COL_WIDTH = 7;
export const COUNT_COL_WIDTH = 5;
export const EXT_COL_WIDTH = 12;
export const EXT_COUNT_WIDTH = 6;
export const EXT_SIZE_WIDTH = 8;
export const OCTAL_RADIX = 8;
export const MODE_MODULO = 0o1_0000;
export const TSV_EXT_LENGTH = 4;

export const EXCLUDED_DIRS: ReadonlySet<string> = new Set([
  ".git",
  ".hg",
  ".mypy_cache",
  ".next",
  ".pytest_cache",
  ".ruff_cache",
  ".svn",
  ".Trash",
  ".turbo",
  ".venv",
  "__pycache__",
  "node_modules",
  "venv",
]);

export const EXCLUDED_SUFFIXES: readonly string[] = [
  ".app",
  ".bundle",
  ".framework",
  ".photoslibrary",
  ".sparsebundle",
  ".xcodeproj",
  ".xcworkspace",
];

const ARCHIVE_SUFFIXES: readonly string[] = [".zip", ".tar", ".tar.gz", ".tgz"];

export const REFUSED_EXACT: ReadonlySet<string> = new Set([
  "/",
  "/Applications",
  "/Applications/Utilities",
  "/Library",
  "/Network",
  "/System",
  "/Users",
  "/Users/Shared",
  "/Volumes",
  "/bin",
  "/cores",
  "/dev",
  "/etc",
  "/home",
  "/opt",
  "/private",
  "/private/tmp",
  "/private/var",
  "/root",
  "/sbin",
  "/tmp",
  "/usr",
  "/var",
]);

export const REFUSED_HOME_TOP: ReadonlySet<string> = new Set([
  "",
  ".Trash",
  ".agents",
  ".cache",
  ".cargo",
  ".claude",
  ".codex",
  ".config",
  ".fx",
  ".gitconfig",
  ".gnupg",
  ".local",
  ".nix-defexpr",
  ".nix-profile",
  ".npm",
  ".rustup",
  ".ssh",
  "Library",
  "Movies",
  "Music",
  "Pictures",
  "Public",
]);

export const OPAQUE_SUFFIXES: readonly string[] = [
  ...EXCLUDED_SUFFIXES,
  ".dmg",
  ".img",
  ".iso",
  ".pkg",
  ".pvm",
  ".qcow2",
  ".vbox",
  ".vmdk",
];

export const PROJECT_MARKERS: readonly string[] = [
  ".git",
  "Cargo.toml",
  "Gemfile",
  "build.gradle",
  "composer.json",
  "flake.nix",
  "go.mod",
  "package.json",
  "pom.xml",
  "pyproject.toml",
  "setup.py",
];

export const CLOUD_SYNC_PREFIXES: readonly (readonly string[])[] = [
  ["Library", "Mobile Documents"],
  ["Library", "CloudStorage"],
];

const SIZE_UNITS = ["B", "K", "M", "G", "T"] as const;
const STOP_TOKENS = /\b(?:copy|final|draft|v\d+|version|rev|edit|updated)\b/giu;
const DATE_TOKEN = /\b(?:19|20)\d{2}\s+\d{2}(?:\s+\d{2})?\b|\b(?:19|20)\d{6}\b/gu;

const scaleSize = (value: number, index: number): readonly [number, number] =>
  value >= KIBIBYTE && index < SIZE_UNITS.length - 1
    ? scaleSize(value / KIBIBYTE, index + 1)
    : [value, index];

/**
 * Format a byte count into a compact human-readable string.
 * @param bytes - Size in bytes.
 * @returns Formatted size string such as `512B` or `2.0K`.
 */
export const humanSize = (bytes: number): string => {
  const [value, index] = scaleSize(bytes, 0);
  const unit = SIZE_UNITS[index] ?? "T";
  return index === 0 ? `${String(Math.round(value))}B` : `${value.toFixed(1)}${unit}`;
};

/**
 * Normalize a filename stem for grouping same-name version clusters.
 * @param filename - Basename including extension.
 * @returns Lowercased normalized stem without dates, copy suffixes, or version tokens.
 */
export const normalizeStem = (filename: string): string => {
  const dot = filename.lastIndexOf(".");
  const rawStem = dot > 0 ? filename.slice(0, dot) : filename;
  return rawStem
    .toLowerCase()
    .replaceAll(/\(\d+\)/gu, " ")
    .replaceAll(/[^a-z0-9]+/gu, " ")
    .replaceAll(/\bcopy \d+\b/gu, " ")
    .replaceAll(DATE_TOKEN, " ")
    .replaceAll(STOP_TOKENS, " ")
    .trim()
    .replaceAll(/\s+/gu, " ");
};

export const isExcludedName = (name: string): boolean => {
  const lower = name.toLowerCase();
  return EXCLUDED_DIRS.has(name) || EXCLUDED_SUFFIXES.some((suffix) => lower.endsWith(suffix));
};

export const isArchivePath = (filePath: string): boolean =>
  ARCHIVE_SUFFIXES.some((suffix) => filePath.toLowerCase().endsWith(suffix));

/**
 * Check whether `child` is lexically equal to or inside `parent`.
 * @param child - Candidate path.
 * @param parent - Containing directory path.
 * @param sep - Path separator.
 * @returns True when `child` is equal to or nested under `parent`.
 */
export const isInsideResolved = (child: string, parent: string, sep: string): boolean => {
  const normParent =
    parent.endsWith(sep) && parent.length > 1 ? parent.slice(0, -sep.length) : parent;
  return child === normParent || child.startsWith(`${normParent}${sep}`);
};
