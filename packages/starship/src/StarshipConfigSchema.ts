/* oxlint-disable eslint/id-length, eslint/max-lines, eslint/no-magic-numbers, eslint/no-use-before-define, unicorn/max-nested-calls -- Generated from https://universe.local/config-schema.json by @universe/schema-codegen. Do not edit by hand. */
/**
 * Generated from https://universe.local/config-schema.json by @universe/schema-codegen.
 * Do not edit by hand.
 */
import { Schema } from "effect";

export const AwsConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  region_aliases: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  profile_aliases: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  expiration_symbol: Schema.optionalKey(Schema.String),
  force_display: Schema.optionalKey(Schema.Boolean),
});
export const AzureConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  subscription_aliases: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
});
export const BatteryConfig = Schema.Struct({
  full_symbol: Schema.optionalKey(Schema.String),
  charging_symbol: Schema.optionalKey(Schema.String),
  discharging_symbol: Schema.optionalKey(Schema.String),
  unknown_symbol: Schema.optionalKey(Schema.String),
  empty_symbol: Schema.optionalKey(Schema.String),
  paused_symbol: Schema.optionalKey(Schema.String),
  display: Schema.optionalKey(Schema.Array(Schema.suspend(() => BatteryDisplayConfig))),
  disabled: Schema.optionalKey(Schema.Boolean),
  format: Schema.optionalKey(Schema.String),
});
export const BatteryDisplayConfig = Schema.Struct({
  threshold: Schema.optionalKey(Schema.Number.pipe(Schema.check(Schema.isInt()))),
  style: Schema.optionalKey(Schema.String),
  charging_symbol: Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])),
  discharging_symbol: Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])),
});
export const BufConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const BunConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const CMakeConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const CcConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
  commands: Schema.optionalKey(Schema.Array(Schema.Array(Schema.String))),
});
export const CharacterConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  success_symbol: Schema.optionalKey(Schema.String),
  error_symbol: Schema.optionalKey(Schema.String),
  vimcmd_symbol: Schema.optionalKey(Schema.String),
  vimcmd_visual_symbol: Schema.optionalKey(Schema.String),
  vimcmd_replace_symbol: Schema.optionalKey(Schema.String),
  vimcmd_replace_one_symbol: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const ClaudeContextConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  gauge_width: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(0),
        Schema.isLessThanOrEqualTo(255),
      ),
    ),
  ),
  gauge_full_symbol: Schema.optionalKey(Schema.String),
  gauge_partial_symbol: Schema.optionalKey(Schema.String),
  gauge_empty_symbol: Schema.optionalKey(Schema.String),
  display: Schema.optionalKey(Schema.Array(Schema.suspend(() => ClaudeDisplayConfig))),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const ClaudeCostConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  display: Schema.optionalKey(Schema.Array(Schema.suspend(() => ClaudeDisplayConfig))),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const ClaudeDisplayConfig = Schema.Struct({
  threshold: Schema.optionalKey(Schema.Number),
  style: Schema.optionalKey(Schema.String),
  hidden: Schema.optionalKey(Schema.Boolean),
});
export const ClaudeModelConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  model_aliases: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const CmdDurationConfig = Schema.Struct({
  min_time: Schema.optionalKey(Schema.Number.pipe(Schema.check(Schema.isInt()))),
  format: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  show_milliseconds: Schema.optionalKey(Schema.Boolean),
  disabled: Schema.optionalKey(Schema.Boolean),
  show_notifications: Schema.optionalKey(Schema.Boolean),
  min_time_to_notify: Schema.optionalKey(Schema.Number.pipe(Schema.check(Schema.isInt()))),
  notification_timeout: Schema.optionalKey(
    Schema.Union([
      Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
      Schema.Null,
    ]),
  ),
});
export const CobolConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const CondaConfig = Schema.Struct({
  truncation_length: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  ignore_base: Schema.optionalKey(Schema.Boolean),
  detect_env_vars: Schema.optionalKey(Schema.Array(Schema.String)),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const ContainerConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const CrystalConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const CustomConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  command: Schema.optionalKey(Schema.String),
  when: Schema.optionalKey(Schema.suspend(() => Either2)),
  require_repo: Schema.optionalKey(Schema.Boolean),
  shell: Schema.optionalKey(Schema.suspend(() => VecOrString)),
  description: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
  os: Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])),
  use_stdin: Schema.optionalKey(Schema.Union([Schema.Boolean, Schema.Null])),
  ignore_timeout: Schema.optionalKey(Schema.Boolean),
  unsafe_no_escape: Schema.optionalKey(Schema.Boolean),
});
export const DamlConfig = Schema.Struct({
  symbol: Schema.optionalKey(Schema.String),
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const DartConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const DenoConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const DirectoryConfig = Schema.Struct({
  truncation_length: Schema.optionalKey(Schema.Number.pipe(Schema.check(Schema.isInt()))),
  truncate_to_repo: Schema.optionalKey(Schema.Boolean),
  substitutions: Schema.optionalKey(Schema.suspend(() => Either)),
  fish_style_pwd_dir_length: Schema.optionalKey(Schema.Number.pipe(Schema.check(Schema.isInt()))),
  use_logical_path: Schema.optionalKey(Schema.Boolean),
  format: Schema.optionalKey(Schema.String),
  repo_root_format: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  repo_root_style: Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])),
  before_repo_root_style: Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])),
  disabled: Schema.optionalKey(Schema.Boolean),
  read_only: Schema.optionalKey(Schema.String),
  read_only_style: Schema.optionalKey(Schema.String),
  truncation_symbol: Schema.optionalKey(Schema.String),
  home_symbol: Schema.optionalKey(Schema.String),
  use_os_path_sep: Schema.optionalKey(Schema.Boolean),
});
export const DirenvConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_env_vars: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
  allowed_msg: Schema.optionalKey(Schema.String),
  not_allowed_msg: Schema.optionalKey(Schema.String),
  denied_msg: Schema.optionalKey(Schema.String),
  loaded_msg: Schema.optionalKey(Schema.String),
  unloaded_msg: Schema.optionalKey(Schema.String),
});
export const DockerContextConfig = Schema.Struct({
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  format: Schema.optionalKey(Schema.String),
  only_with_files: Schema.optionalKey(Schema.Boolean),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const DotnetConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  heuristic: Schema.optionalKey(Schema.Boolean),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const Either = Schema.Union([
  Schema.Array(Schema.suspend(() => SubstitutionConfig)),
  Schema.Record(Schema.String, Schema.String),
]);
export const Either2 = Schema.Union([Schema.Boolean, Schema.String]);
export const ElixirConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const ElmConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const EnvVarConfig = Schema.Struct({
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  variable: Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])),
  default: Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])),
  format: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  description: Schema.optionalKey(Schema.String),
});
export const ErlangConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const FennelConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const FillConfig = Schema.Struct({
  style: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const FortranConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
  commands: Schema.optionalKey(Schema.Array(Schema.Array(Schema.String))),
});
export const FossilBranchConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  truncation_length: Schema.optionalKey(Schema.Number.pipe(Schema.check(Schema.isInt()))),
  truncation_symbol: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const FossilMetricsConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  added_style: Schema.optionalKey(Schema.String),
  deleted_style: Schema.optionalKey(Schema.String),
  only_nonzero_diffs: Schema.optionalKey(Schema.Boolean),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const GcloudConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  region_aliases: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  project_aliases: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  detect_env_vars: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const GitBranchConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  truncation_length: Schema.optionalKey(Schema.Number.pipe(Schema.check(Schema.isInt()))),
  truncation_symbol: Schema.optionalKey(Schema.String),
  only_attached: Schema.optionalKey(Schema.Boolean),
  always_show_remote: Schema.optionalKey(Schema.Boolean),
  ignore_branches: Schema.optionalKey(Schema.Array(Schema.String)),
  ignore_remotes: Schema.optionalKey(Schema.Array(Schema.String)),
  ignore_bare_repo: Schema.optionalKey(Schema.Boolean),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const GitCommitConfig = Schema.Struct({
  commit_hash_length: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  format: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  only_detached: Schema.optionalKey(Schema.Boolean),
  disabled: Schema.optionalKey(Schema.Boolean),
  tag_symbol: Schema.optionalKey(Schema.String),
  tag_disabled: Schema.optionalKey(Schema.Boolean),
  tag_max_candidates: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
});
export const GitMetricsConfig = Schema.Struct({
  added_style: Schema.optionalKey(Schema.String),
  deleted_style: Schema.optionalKey(Schema.String),
  only_nonzero_diffs: Schema.optionalKey(Schema.Boolean),
  format: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  ignore_submodules: Schema.optionalKey(Schema.Boolean),
});
export const GitStateConfig = Schema.Struct({
  rebase: Schema.optionalKey(Schema.String),
  merge: Schema.optionalKey(Schema.String),
  revert: Schema.optionalKey(Schema.String),
  cherry_pick: Schema.optionalKey(Schema.String),
  bisect: Schema.optionalKey(Schema.String),
  am: Schema.optionalKey(Schema.String),
  am_or_rebase: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  format: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const GitStatusConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  stashed: Schema.optionalKey(Schema.String),
  ahead: Schema.optionalKey(Schema.String),
  behind: Schema.optionalKey(Schema.String),
  up_to_date: Schema.optionalKey(Schema.String),
  diverged: Schema.optionalKey(Schema.String),
  conflicted: Schema.optionalKey(Schema.String),
  deleted: Schema.optionalKey(Schema.String),
  renamed: Schema.optionalKey(Schema.String),
  modified: Schema.optionalKey(Schema.String),
  staged: Schema.optionalKey(Schema.String),
  untracked: Schema.optionalKey(Schema.String),
  typechanged: Schema.optionalKey(Schema.String),
  worktree_added: Schema.optionalKey(Schema.String),
  worktree_deleted: Schema.optionalKey(Schema.String),
  worktree_modified: Schema.optionalKey(Schema.String),
  worktree_typechanged: Schema.optionalKey(Schema.String),
  index_added: Schema.optionalKey(Schema.String),
  index_deleted: Schema.optionalKey(Schema.String),
  index_modified: Schema.optionalKey(Schema.String),
  index_typechanged: Schema.optionalKey(Schema.String),
  ignore_submodules: Schema.optionalKey(Schema.Boolean),
  disabled: Schema.optionalKey(Schema.Boolean),
  use_git_executable: Schema.optionalKey(Schema.Boolean),
  windows_starship: Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])),
});
export const GleamConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const GoConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  not_capable_style: Schema.optionalKey(Schema.String),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const GradleConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  recursive: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const GuixShellConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const HaskellConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const HaxeConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const HelmConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const HgBranchConfig = Schema.Struct({
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  format: Schema.optionalKey(Schema.String),
  truncation_length: Schema.optionalKey(Schema.Number.pipe(Schema.check(Schema.isInt()))),
  truncation_symbol: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const HgStateConfig = Schema.Struct({
  merge: Schema.optionalKey(Schema.String),
  rebase: Schema.optionalKey(Schema.String),
  update: Schema.optionalKey(Schema.String),
  bisect: Schema.optionalKey(Schema.String),
  shelve: Schema.optionalKey(Schema.String),
  graft: Schema.optionalKey(Schema.String),
  transplant: Schema.optionalKey(Schema.String),
  histedit: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  format: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const HostnameConfig = Schema.Struct({
  ssh_only: Schema.optionalKey(Schema.Boolean),
  ssh_symbol: Schema.optionalKey(Schema.String),
  trim_at: Schema.optionalKey(Schema.String),
  detect_env_vars: Schema.optionalKey(Schema.Array(Schema.String)),
  format: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  aliases: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
});
export const JJBookmarkConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  truncation_length: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(0),
        Schema.isLessThanOrEqualTo(65_535),
      ),
    ),
  ),
  truncation_symbol: Schema.optionalKey(Schema.String),
  diverged_symbol: Schema.optionalKey(Schema.String),
  ignore_names: Schema.optionalKey(Schema.Array(Schema.String)),
  ignore_remotes: Schema.optionalKey(Schema.Array(Schema.String)),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const JJChangeConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  prefix_style: Schema.optionalKey(Schema.String),
  suffix_style: Schema.optionalKey(Schema.String),
  change_offset_style: Schema.optionalKey(Schema.String),
  change_hash_length: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(0),
        Schema.isLessThanOrEqualTo(255),
      ),
    ),
  ),
  commit_hash_length: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(0),
        Schema.isLessThanOrEqualTo(255),
      ),
    ),
  ),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const JJMetricsConfig = Schema.Struct({
  added_style: Schema.optionalKey(Schema.String),
  deleted_style: Schema.optionalKey(Schema.String),
  only_nonzero_diffs: Schema.optionalKey(Schema.Boolean),
  format: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const JJStatusConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  conflicted: Schema.optionalKey(Schema.String),
  description_empty: Schema.optionalKey(Schema.String),
  description_present: Schema.optionalKey(Schema.String),
  hidden: Schema.optionalKey(Schema.String),
  immutable: Schema.optionalKey(Schema.String),
  added: Schema.optionalKey(Schema.String),
  copied: Schema.optionalKey(Schema.String),
  deleted: Schema.optionalKey(Schema.String),
  modified: Schema.optionalKey(Schema.String),
  renamed: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const JavaConfig = Schema.Struct({
  disabled: Schema.optionalKey(Schema.Boolean),
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const JobsConfig = Schema.Struct({
  threshold: Schema.optionalKey(Schema.Number.pipe(Schema.check(Schema.isInt()))),
  symbol_threshold: Schema.optionalKey(Schema.Number.pipe(Schema.check(Schema.isInt()))),
  number_threshold: Schema.optionalKey(Schema.Number.pipe(Schema.check(Schema.isInt()))),
  format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const JuliaConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const KotlinConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  kotlin_binary: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const KubernetesConfig = Schema.Struct({
  symbol: Schema.optionalKey(Schema.String),
  format: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  context_aliases: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  user_aliases: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_env_vars: Schema.optionalKey(Schema.Array(Schema.String)),
  contexts: Schema.optionalKey(Schema.Array(Schema.suspend(() => KubernetesContextConfig))),
});
export const KubernetesContextConfig = Schema.Struct({
  context_pattern: Schema.optionalKey(Schema.String),
  user_pattern: Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])),
  symbol: Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])),
  style: Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])),
  context_alias: Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])),
  user_alias: Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])),
});
export const LineBreakConfig = Schema.Struct({ disabled: Schema.optionalKey(Schema.Boolean) });
export const LocalipConfig = Schema.Struct({
  ssh_only: Schema.optionalKey(Schema.Boolean),
  format: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const LuaConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  lua_binary: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const MavenConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  recursive: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const MemoryConfig = Schema.Struct({
  threshold: Schema.optionalKey(Schema.Number.pipe(Schema.check(Schema.isInt()))),
  format: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const MesonConfig = Schema.Struct({
  truncation_length: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  truncation_symbol: Schema.optionalKey(Schema.String),
  format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const MiseConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
  healthy_symbol: Schema.optionalKey(Schema.String),
  unhealthy_symbol: Schema.optionalKey(Schema.String),
});
export const MojoConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const NatsConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const NetnsConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const NimConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const NixShellConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  impure_msg: Schema.optionalKey(Schema.String),
  pure_msg: Schema.optionalKey(Schema.String),
  unknown_msg: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  heuristic: Schema.optionalKey(Schema.Boolean),
});
export const NodejsConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  not_capable_style: Schema.optionalKey(Schema.String),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const OCamlConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  global_switch_indicator: Schema.optionalKey(Schema.String),
  local_switch_indicator: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const OSConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  symbols: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const OdinConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  show_commit: Schema.optionalKey(Schema.Boolean),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const OpaConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const OspConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const PackageConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  display_private: Schema.optionalKey(Schema.Boolean),
  disabled: Schema.optionalKey(Schema.Boolean),
  version_format: Schema.optionalKey(Schema.String),
});
export const PerlConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const PhpConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const PijulConfig = Schema.Struct({
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  format: Schema.optionalKey(Schema.String),
  truncation_length: Schema.optionalKey(Schema.Number.pipe(Schema.check(Schema.isInt()))),
  truncation_symbol: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const PixiConfig = Schema.Struct({
  pixi_binary: Schema.optionalKey(Schema.suspend(() => VecOrString)),
  show_default_environment: Schema.optionalKey(Schema.Boolean),
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const PulumiConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  search_upwards: Schema.optionalKey(Schema.Boolean),
});
export const PureScriptConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const PythonConfig = Schema.Struct({
  pyenv_version_name: Schema.optionalKey(Schema.Boolean),
  pyenv_prefix: Schema.optionalKey(Schema.String),
  python_binary: Schema.optionalKey(Schema.suspend(() => VecOrVecOrString)),
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_env_vars: Schema.optionalKey(Schema.Array(Schema.String)),
  generic_venv_names: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const QuartoConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const RLangConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const RakuConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const RedConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const RubyConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_variables: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const RustConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const ScalaConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  style: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const ScalewayConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  organization_aliases: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  project_aliases: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  region_aliases: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  zone_aliases: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  api_url_aliases: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  force_display: Schema.optionalKey(Schema.Boolean),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const ShLvlConfig = Schema.Struct({
  threshold: Schema.optionalKey(Schema.Number.pipe(Schema.check(Schema.isInt()))),
  format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  repeat: Schema.optionalKey(Schema.Boolean),
  repeat_offset: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const ShellConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  bash_indicator: Schema.optionalKey(Schema.String),
  fish_indicator: Schema.optionalKey(Schema.String),
  zsh_indicator: Schema.optionalKey(Schema.String),
  powershell_indicator: Schema.optionalKey(Schema.String),
  pwsh_indicator: Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])),
  ion_indicator: Schema.optionalKey(Schema.String),
  elvish_indicator: Schema.optionalKey(Schema.String),
  tcsh_indicator: Schema.optionalKey(Schema.String),
  nu_indicator: Schema.optionalKey(Schema.String),
  xonsh_indicator: Schema.optionalKey(Schema.String),
  cmd_indicator: Schema.optionalKey(Schema.String),
  unknown_indicator: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const SingularityConfig = Schema.Struct({
  symbol: Schema.optionalKey(Schema.String),
  format: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const SolidityConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  style: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  compiler: Schema.optionalKey(Schema.suspend(() => VecOrString)),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const SpackConfig = Schema.Struct({
  truncation_length: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const StatusConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  success_symbol: Schema.optionalKey(Schema.String),
  not_executable_symbol: Schema.optionalKey(Schema.String),
  not_found_symbol: Schema.optionalKey(Schema.String),
  sigint_symbol: Schema.optionalKey(Schema.String),
  signal_symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  success_style: Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])),
  failure_style: Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])),
  map_symbol: Schema.optionalKey(Schema.Boolean),
  recognize_signal_code: Schema.optionalKey(Schema.Boolean),
  pipestatus: Schema.optionalKey(Schema.Boolean),
  pipestatus_separator: Schema.optionalKey(Schema.String),
  pipestatus_format: Schema.optionalKey(Schema.String),
  pipestatus_segment_format: Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const SubstitutionConfig = Schema.Struct({
  from: Schema.String,
  to: Schema.String,
  regex: Schema.optionalKey(Schema.Boolean),
});
export const SudoConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  allow_windows: Schema.optionalKey(Schema.Boolean),
  disabled: Schema.optionalKey(Schema.Boolean),
  use_legacy_check: Schema.optionalKey(Schema.Boolean),
});
export const SwiftConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const TerraformConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
  commands: Schema.optionalKey(Schema.Array(Schema.Array(Schema.String))),
});
export const TimeConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  use_12hr: Schema.optionalKey(Schema.Boolean),
  time_format: Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])),
  disabled: Schema.optionalKey(Schema.Boolean),
  utc_time_offset: Schema.optionalKey(Schema.String),
  time_range: Schema.optionalKey(Schema.String),
});
export const TypstConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const UsernameConfig = Schema.Struct({
  detect_env_vars: Schema.optionalKey(Schema.Array(Schema.String)),
  format: Schema.optionalKey(Schema.String),
  style_root: Schema.optionalKey(Schema.String),
  style_user: Schema.optionalKey(Schema.String),
  show_always: Schema.optionalKey(Schema.Boolean),
  disabled: Schema.optionalKey(Schema.Boolean),
  aliases: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
});
export const VConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const VagrantConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const VcsConfig = Schema.Struct({
  order: Schema.optionalKey(Schema.Array(Schema.String)),
  disabled: Schema.optionalKey(Schema.Boolean),
  fossil_modules: Schema.optionalKey(Schema.String),
  git_modules: Schema.optionalKey(Schema.String),
  hg_modules: Schema.optionalKey(Schema.String),
  jj_modules: Schema.optionalKey(Schema.String),
  pijul_modules: Schema.optionalKey(Schema.String),
});
export const VcshConfig = Schema.Struct({
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  format: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
});
export const VecOrVecOrString = Schema.Union([
  Schema.suspend(() => VecOrString),
  Schema.Array(Schema.suspend(() => VecOrString)),
]);
export const VecOrString = Schema.Union([Schema.String, Schema.Array(Schema.String)]);
export const XMakeConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const ZigConfig = Schema.Struct({
  format: Schema.optionalKey(Schema.String),
  version_format: Schema.optionalKey(Schema.String),
  symbol: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  detect_extensions: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_files: Schema.optionalKey(Schema.Array(Schema.String)),
  detect_folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const StarshipConfigSchema = Schema.Struct({
  $schema: Schema.optionalKey(Schema.String),
  format: Schema.optionalKey(Schema.String),
  right_format: Schema.optionalKey(Schema.String),
  continuation_prompt: Schema.optionalKey(Schema.String),
  scan_timeout: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  command_timeout: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  add_newline: Schema.optionalKey(Schema.Boolean),
  follow_symlinks: Schema.optionalKey(Schema.Boolean),
  palette: Schema.optionalKey(Schema.Union([Schema.String, Schema.Null])),
  palettes: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.String)),
  ),
  profiles: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  aws: Schema.optionalKey(AwsConfig),
  azure: Schema.optionalKey(AzureConfig),
  battery: Schema.optionalKey(BatteryConfig),
  buf: Schema.optionalKey(BufConfig),
  bun: Schema.optionalKey(BunConfig),
  c: Schema.optionalKey(CcConfig),
  character: Schema.optionalKey(CharacterConfig),
  claude_context: Schema.optionalKey(ClaudeContextConfig),
  claude_cost: Schema.optionalKey(ClaudeCostConfig),
  claude_model: Schema.optionalKey(ClaudeModelConfig),
  cmake: Schema.optionalKey(CMakeConfig),
  cmd_duration: Schema.optionalKey(CmdDurationConfig),
  cobol: Schema.optionalKey(CobolConfig),
  conda: Schema.optionalKey(CondaConfig),
  container: Schema.optionalKey(ContainerConfig),
  cpp: Schema.optionalKey(CcConfig),
  crystal: Schema.optionalKey(CrystalConfig),
  daml: Schema.optionalKey(DamlConfig),
  dart: Schema.optionalKey(DartConfig),
  deno: Schema.optionalKey(DenoConfig),
  directory: Schema.optionalKey(DirectoryConfig),
  direnv: Schema.optionalKey(DirenvConfig),
  docker_context: Schema.optionalKey(DockerContextConfig),
  dotnet: Schema.optionalKey(DotnetConfig),
  elixir: Schema.optionalKey(ElixirConfig),
  elm: Schema.optionalKey(ElmConfig),
  env_var: Schema.optionalKey(Schema.Record(Schema.String, EnvVarConfig)),
  erlang: Schema.optionalKey(ErlangConfig),
  fennel: Schema.optionalKey(FennelConfig),
  fill: Schema.optionalKey(FillConfig),
  fortran: Schema.optionalKey(FortranConfig),
  fossil_branch: Schema.optionalKey(FossilBranchConfig),
  fossil_metrics: Schema.optionalKey(FossilMetricsConfig),
  gcloud: Schema.optionalKey(GcloudConfig),
  git_branch: Schema.optionalKey(GitBranchConfig),
  git_commit: Schema.optionalKey(GitCommitConfig),
  git_metrics: Schema.optionalKey(GitMetricsConfig),
  git_state: Schema.optionalKey(GitStateConfig),
  git_status: Schema.optionalKey(GitStatusConfig),
  gleam: Schema.optionalKey(GleamConfig),
  golang: Schema.optionalKey(GoConfig),
  gradle: Schema.optionalKey(GradleConfig),
  guix_shell: Schema.optionalKey(GuixShellConfig),
  haskell: Schema.optionalKey(HaskellConfig),
  haxe: Schema.optionalKey(HaxeConfig),
  helm: Schema.optionalKey(HelmConfig),
  hg_branch: Schema.optionalKey(HgBranchConfig),
  hg_state: Schema.optionalKey(HgStateConfig),
  hostname: Schema.optionalKey(HostnameConfig),
  java: Schema.optionalKey(JavaConfig),
  jj_bookmark: Schema.optionalKey(JJBookmarkConfig),
  jj_change: Schema.optionalKey(JJChangeConfig),
  jj_metrics: Schema.optionalKey(JJMetricsConfig),
  jj_status: Schema.optionalKey(JJStatusConfig),
  jobs: Schema.optionalKey(JobsConfig),
  julia: Schema.optionalKey(JuliaConfig),
  kotlin: Schema.optionalKey(KotlinConfig),
  kubernetes: Schema.optionalKey(KubernetesConfig),
  line_break: Schema.optionalKey(LineBreakConfig),
  localip: Schema.optionalKey(LocalipConfig),
  lua: Schema.optionalKey(LuaConfig),
  maven: Schema.optionalKey(MavenConfig),
  memory_usage: Schema.optionalKey(MemoryConfig),
  meson: Schema.optionalKey(MesonConfig),
  mise: Schema.optionalKey(MiseConfig),
  mojo: Schema.optionalKey(MojoConfig),
  nats: Schema.optionalKey(NatsConfig),
  netns: Schema.optionalKey(NetnsConfig),
  nim: Schema.optionalKey(NimConfig),
  nix_shell: Schema.optionalKey(NixShellConfig),
  nodejs: Schema.optionalKey(NodejsConfig),
  ocaml: Schema.optionalKey(OCamlConfig),
  odin: Schema.optionalKey(OdinConfig),
  opa: Schema.optionalKey(OpaConfig),
  openstack: Schema.optionalKey(OspConfig),
  os: Schema.optionalKey(OSConfig),
  package: Schema.optionalKey(PackageConfig),
  perl: Schema.optionalKey(PerlConfig),
  php: Schema.optionalKey(PhpConfig),
  pijul_channel: Schema.optionalKey(PijulConfig),
  pixi: Schema.optionalKey(PixiConfig),
  pulumi: Schema.optionalKey(PulumiConfig),
  purescript: Schema.optionalKey(PureScriptConfig),
  python: Schema.optionalKey(PythonConfig),
  quarto: Schema.optionalKey(QuartoConfig),
  raku: Schema.optionalKey(RakuConfig),
  red: Schema.optionalKey(RedConfig),
  rlang: Schema.optionalKey(RLangConfig),
  ruby: Schema.optionalKey(RubyConfig),
  rust: Schema.optionalKey(RustConfig),
  scala: Schema.optionalKey(ScalaConfig),
  scaleway: Schema.optionalKey(ScalewayConfig),
  shell: Schema.optionalKey(ShellConfig),
  shlvl: Schema.optionalKey(ShLvlConfig),
  singularity: Schema.optionalKey(SingularityConfig),
  solidity: Schema.optionalKey(SolidityConfig),
  spack: Schema.optionalKey(SpackConfig),
  status: Schema.optionalKey(StatusConfig),
  sudo: Schema.optionalKey(SudoConfig),
  swift: Schema.optionalKey(SwiftConfig),
  terraform: Schema.optionalKey(TerraformConfig),
  time: Schema.optionalKey(TimeConfig),
  typst: Schema.optionalKey(TypstConfig),
  username: Schema.optionalKey(UsernameConfig),
  vagrant: Schema.optionalKey(VagrantConfig),
  vcs: Schema.optionalKey(VcsConfig),
  vcsh: Schema.optionalKey(VcshConfig),
  vlang: Schema.optionalKey(VConfig),
  xmake: Schema.optionalKey(XMakeConfig),
  zig: Schema.optionalKey(ZigConfig),
  custom: Schema.optionalKey(Schema.Record(Schema.String, CustomConfig)),
});
export type StarshipConfigSchema = typeof StarshipConfigSchema.Type;
