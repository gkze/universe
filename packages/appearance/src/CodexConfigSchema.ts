/* oxlint-disable eslint/id-length, eslint/max-lines, eslint/no-magic-numbers, eslint/no-use-before-define, unicorn/max-nested-calls -- Generated from https://universe.local/config.schema.json by @universe/schema-codegen. Do not edit by hand. */
/**
 * Generated from https://universe.local/config.schema.json by @universe/schema-codegen.
 * Do not edit by hand.
 */
import { Schema } from "effect";

export const AbsolutePathBuf = Schema.String;
export const AgentRoleToml = Schema.Struct({
  config_file: Schema.optionalKey(AbsolutePathBuf),
  description: Schema.optionalKey(Schema.String),
  nickname_candidates: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const AgentsOverviewGrouping = Schema.Union([
  Schema.Literal("project"),
  Schema.Literal("status"),
  Schema.Literal("model"),
]);
export const AgentsToml = Schema.StructWithRest(
  Schema.Struct({
    default_subagent_model: Schema.optionalKey(Schema.String),
    default_subagent_reasoning_effort: Schema.optionalKey(Schema.suspend(() => ReasoningEffort)),
    enabled: Schema.optionalKey(Schema.Boolean),
    interrupt_message: Schema.optionalKey(Schema.Boolean),
    max_concurrent_threads_per_session: Schema.optionalKey(
      Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
    ),
    max_depth: Schema.optionalKey(Schema.Number.pipe(Schema.check(Schema.isInt()))),
  }),
  [Schema.Record(Schema.String, AgentRoleToml)],
);
export const AllowDenyRequirementToml = Schema.Union([
  Schema.Literal("allow"),
  Schema.Literal("deny"),
]);
export const AltScreenMode = Schema.Union([
  Schema.Literal("auto"),
  Schema.Literal("always"),
  Schema.Literal("never"),
]);
export const AnalyticsConfigToml = Schema.Struct({ enabled: Schema.optionalKey(Schema.Boolean) });
export const AppConfig = Schema.Struct({
  approvals_reviewer: Schema.optionalKey(Schema.suspend(() => ApprovalsReviewer)),
  default_tools_approval_mode: Schema.optionalKey(Schema.suspend(() => AppToolApproval)),
  default_tools_enabled: Schema.optionalKey(Schema.Boolean),
  destructive_enabled: Schema.optionalKey(Schema.Boolean),
  enabled: Schema.optionalKey(Schema.Boolean),
  links: Schema.optionalKey(Schema.suspend(() => AppLinksConfig)),
  omit_tools_from: Schema.optionalKey(Schema.Array(Schema.suspend(() => ToolExposureSurface))),
  open_world_enabled: Schema.optionalKey(Schema.Boolean),
  tools: Schema.optionalKey(Schema.suspend(() => AppToolsConfig)),
});
export const AppLinkConfig = Schema.Struct({
  approvals_reviewer: Schema.optionalKey(Schema.suspend(() => ApprovalsReviewer)),
  default_tools_approval_mode: Schema.optionalKey(Schema.suspend(() => AppToolApproval)),
});
export const AppLinksConfig = Schema.Record(Schema.String, AppLinkConfig);
export const AppToolApproval = Schema.Union([
  Schema.Literal("auto"),
  Schema.Literal("prompt"),
  Schema.Literal("writes"),
  Schema.Literal("approve"),
]);
export const AppToolConfig = Schema.Struct({
  approval_mode: Schema.optionalKey(AppToolApproval),
  approvals_reviewer: Schema.optionalKey(Schema.suspend(() => ApprovalsReviewer)),
  enabled: Schema.optionalKey(Schema.Boolean),
});
export const AppToolsConfig = Schema.Record(Schema.String, AppToolConfig);
export const ApprovalsReviewer = Schema.Union([
  Schema.Literal("user"),
  Schema.Literal("auto_review"),
  Schema.Literal("guardian_subagent"),
]);
export const AppsConfigToml = Schema.StructWithRest(
  Schema.Struct({ _default: Schema.optionalKey(Schema.suspend(() => AppsDefaultConfig)) }),
  [Schema.Record(Schema.String, AppConfig)],
);
export const AppsDefaultConfig = Schema.Struct({
  approvals_reviewer: Schema.optionalKey(ApprovalsReviewer),
  default_tools_approval_mode: Schema.optionalKey(AppToolApproval),
  destructive_enabled: Schema.optionalKey(Schema.Boolean),
  enabled: Schema.optionalKey(Schema.Boolean),
  open_world_enabled: Schema.optionalKey(Schema.Boolean),
});
export const AskForApproval = Schema.Union([
  Schema.Literal("on-request"),
  Schema.Struct({ granular: Schema.suspend(() => GranularApprovalConfig) }),
  Schema.Literal("never"),
]);
export const AsyncClassifierMode = Schema.Union([
  Schema.Literal("snapshot"),
  Schema.Literal("conversation"),
]);
export const AsyncCompactionConfigToml = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  model_async_compact_threshold_percent: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(1),
        Schema.isLessThanOrEqualTo(100),
      ),
    ),
  ),
});
export const AuthCredentialsStoreMode = Schema.Union([
  Schema.Literal("file"),
  Schema.Literal("keyring"),
  Schema.Literal("auto"),
  Schema.Literal("ephemeral"),
]);
export const AutoCompactTokenLimitScope = Schema.Union([
  Schema.Literal("total"),
  Schema.Literal("body_after_prefix"),
]);
export const AutoReviewToml = Schema.StructWithRest(
  Schema.Struct({
    circuit_break_action: Schema.optionalKey(Schema.suspend(() => CircuitBreakAction)),
    conversation_history_max_output_tokens: Schema.optionalKey(
      Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
    ),
    experimental_conversation_history_prompt: Schema.optionalKey(Schema.String),
    policy: Schema.optionalKey(Schema.String),
    timeout_ms: Schema.optionalKey(
      Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
    ),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);
export const AwsAuthRefreshConfig = Schema.Struct({
  args: Schema.optionalKey(Schema.Array(Schema.String)),
  command: Schema.String,
  timeout_ms: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
  ),
});
export const AwsSigV4Config = Schema.Struct({
  access_key_id: Schema.suspend(() => ProxySecretSource),
  max_body_bytes: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  placeholder_access_key_id: Schema.String,
  port: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  region: Schema.String,
  secret_access_key: Schema.suspend(() => ProxySecretSource),
  service: Schema.String,
  session_token: Schema.optionalKey(Schema.suspend(() => ProxySecretSource)),
});
export const BodySecretReplacement = Schema.Struct({
  placeholder: Schema.String,
  secret: Schema.suspend(() => ProxySecretSource),
});
export const BodySecretSubstitutionConfig = Schema.Struct({
  max_body_bytes: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  port: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  replacements: Schema.Array(BodySecretReplacement),
});
export const BrowserUseConfigToml = Schema.Struct({
  allow_history_access: Schema.optionalKey(Schema.Boolean),
  default_origin_policy: Schema.optionalKey(Schema.suspend(() => BrowserUseOriginPolicyConfigToml)),
  origins: Schema.optionalKey(
    Schema.Record(
      Schema.String,
      Schema.suspend(() => BrowserUseOriginPolicyConfigToml),
    ),
  ),
});
export const BrowserUseOriginPolicyConfigToml = Schema.Struct({
  access: Schema.optionalKey(AllowDenyRequirementToml),
  downloads: Schema.optionalKey(AllowDenyRequirementToml),
  full_cdp_access: Schema.optionalKey(AllowDenyRequirementToml),
  uploads: Schema.optionalKey(AllowDenyRequirementToml),
});
export const BuiltinStatusLine = Schema.Literal("default");
export const BundledSkillsConfig = Schema.Struct({ enabled: Schema.optionalKey(Schema.Boolean) });
export const CircuitBreakAction = Schema.Union([
  Schema.Literal("default"),
  Schema.Literal("strict"),
]);
export const CloudToml = Schema.Struct({
  skills: Schema.optionalKey(Schema.suspend(() => FeatureToggleToml)),
});
export const CodeModeConfigToml = Schema.Struct({
  default_exec_yield_time_ms: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  direct_only_tool_namespaces: Schema.optionalKey(Schema.Array(Schema.String)),
  enabled: Schema.optionalKey(Schema.Boolean),
  excluded_tool_namespaces: Schema.optionalKey(Schema.Array(Schema.String)),
  experimental_show_cell_overhead: Schema.optionalKey(Schema.Boolean),
  tool_input_schema_max_bytes: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
  ),
});
export const CodeModeHostConfigToml = Schema.Struct({
  disable_in_process_fallback: Schema.optionalKey(Schema.Boolean),
  enabled: Schema.optionalKey(Schema.Boolean),
});
export const CodeModeToml = Schema.Struct({
  heartbeat_interval_s: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
});
export const ComputerUseConfigToml = Schema.Struct({
  default_app_access: Schema.optionalKey(AllowDenyRequirementToml),
  macos: Schema.optionalKey(Schema.suspend(() => ComputerUseMacosConfigToml)),
  windows: Schema.optionalKey(Schema.suspend(() => ComputerUseWindowsConfigToml)),
});
export const ComputerUseMacosConfigToml = Schema.Struct({
  bundle_ids: Schema.optionalKey(Schema.Record(Schema.String, AllowDenyRequirementToml)),
});
export const ComputerUseWindowsConfigToml = Schema.Struct({
  aumids: Schema.optionalKey(Schema.Record(Schema.String, AllowDenyRequirementToml)),
  exes: Schema.optionalKey(Schema.Array(Schema.suspend(() => ComputerUseWindowsExeConfigToml))),
});
export const ComputerUseWindowsExeConfigToml = Schema.Struct({
  access: AllowDenyRequirementToml,
  binary_name: Schema.optionalKey(Schema.String),
  product_name: Schema.String,
  publisher_name: Schema.String,
});
export const ConfigProfile = Schema.Struct({
  analytics: Schema.optionalKey(AnalyticsConfigToml),
  approval_policy: Schema.optionalKey(AskForApproval),
  approvals_reviewer: Schema.optionalKey(ApprovalsReviewer),
  chatgpt_base_url: Schema.optionalKey(Schema.String),
  experimental_compact_prompt_file: Schema.optionalKey(AbsolutePathBuf),
  experimental_use_unified_exec_tool: Schema.optionalKey(Schema.Boolean),
  features: Schema.optionalKey(
    Schema.Struct({
      agent_message_board: Schema.optionalKey(Schema.Boolean),
      agent_message_board_mcp: Schema.optionalKey(Schema.Boolean),
      analytics_plan_history: Schema.optionalKey(Schema.Boolean),
      api_key_cyber_access_programs: Schema.optionalKey(Schema.Boolean),
      api_key_model_discovery: Schema.optionalKey(Schema.Boolean),
      app_server_websocket_compression: Schema.optionalKey(Schema.Boolean),
      apply_patch_freeform: Schema.optionalKey(Schema.Boolean),
      apply_patch_preserve_line_endings: Schema.optionalKey(Schema.Boolean),
      apply_patch_streaming_events: Schema.optionalKey(Schema.Boolean),
      apps: Schema.optionalKey(Schema.Boolean),
      apps_early_resource_discovery: Schema.optionalKey(Schema.Boolean),
      apps_mcp_path_override: Schema.optionalKey(
        Schema.Union([
          Schema.Boolean,
          Schema.Struct({
            enabled: Schema.optionalKey(Schema.Boolean),
            path: Schema.optionalKey(Schema.String),
          }),
        ]),
      ),
      async_compaction: Schema.optionalKey(
        Schema.suspend(() => FeatureTomlForAsyncCompactionConfigToml),
      ),
      async_compaction_root_only: Schema.optionalKey(Schema.Boolean),
      auth_elicitation: Schema.optionalKey(Schema.Boolean),
      background_paginated_rollout_migration: Schema.optionalKey(Schema.Boolean),
      bedrock_setup_wizard: Schema.optionalKey(Schema.Boolean),
      browser_annotation_api: Schema.optionalKey(Schema.Boolean),
      browser_use: Schema.optionalKey(Schema.Boolean),
      browser_use_external: Schema.optionalKey(Schema.Boolean),
      browser_use_full_cdp_access: Schema.optionalKey(Schema.Boolean),
      catalog_apps_instructions: Schema.optionalKey(Schema.Boolean),
      chronicle: Schema.optionalKey(Schema.Boolean),
      cli_daybreak: Schema.optionalKey(Schema.Boolean),
      cli_resume_account_check: Schema.optionalKey(Schema.Boolean),
      code_mode: Schema.optionalKey(Schema.suspend(() => FeatureTomlForCodeModeConfigToml)),
      code_mode_all_tools_schema: Schema.optionalKey(Schema.Boolean),
      code_mode_buffered_exec: Schema.optionalKey(Schema.Boolean),
      code_mode_host: Schema.optionalKey(
        Schema.suspend(() => FeatureTomlForCodeModeHostConfigToml),
      ),
      code_mode_host_grpc: Schema.optionalKey(Schema.Boolean),
      code_mode_host_output_truncation: Schema.optionalKey(Schema.Boolean),
      code_mode_interrupt: Schema.optionalKey(Schema.Boolean),
      code_mode_mcp_result_dedup: Schema.optionalKey(Schema.Boolean),
      code_mode_only: Schema.optionalKey(Schema.Boolean),
      code_mode_only_strict_3p_tools: Schema.optionalKey(Schema.Boolean),
      code_mode_prewarm: Schema.optionalKey(Schema.Boolean),
      code_mode_schema_composition: Schema.optionalKey(Schema.Boolean),
      code_mode_tool_description_first: Schema.optionalKey(Schema.Boolean),
      code_mode_tool_search: Schema.optionalKey(Schema.Boolean),
      codex_apps_mcp_2026_07_28: Schema.optionalKey(Schema.Boolean),
      codex_git_commit: Schema.optionalKey(Schema.Boolean),
      codex_hooks: Schema.optionalKey(Schema.Boolean),
      collab: Schema.optionalKey(Schema.Boolean),
      collaboration_modes: Schema.optionalKey(Schema.Boolean),
      command_sessions_world_state: Schema.optionalKey(Schema.Boolean),
      compact_filesystem_context: Schema.optionalKey(Schema.Boolean),
      compaction_image_budget: Schema.optionalKey(Schema.Boolean),
      compress_skill_paths: Schema.optionalKey(Schema.Boolean),
      computer_use: Schema.optionalKey(Schema.Boolean),
      concurrent_reasoning_summaries: Schema.optionalKey(Schema.Boolean),
      config_tools: Schema.optionalKey(Schema.Boolean),
      connector_tool_result_passthrough: Schema.optionalKey(Schema.Boolean),
      connectors: Schema.optionalKey(Schema.Boolean),
      content_item_kinds: Schema.optionalKey(Schema.Boolean),
      context_management: Schema.optionalKey(
        Schema.suspend(() => FeatureTomlForContextManagementConfigToml),
      ),
      credential_masking: Schema.optionalKey(Schema.Boolean),
      critical_path_timing: Schema.optionalKey(Schema.Boolean),
      current_time_reminder: Schema.optionalKey(
        Schema.suspend(() => FeatureTomlForCurrentTimeReminderConfigToml),
      ),
      cwd_relative_turn_diffs: Schema.optionalKey(Schema.Boolean),
      daemon_auto_start: Schema.optionalKey(Schema.Boolean),
      daemon_updates: Schema.optionalKey(Schema.Boolean),
      daybreak_program_propagation: Schema.optionalKey(Schema.Boolean),
      default_mode_request_user_input: Schema.optionalKey(Schema.Boolean),
      defer_environment_context: Schema.optionalKey(Schema.Boolean),
      defer_goal_tools: Schema.optionalKey(Schema.Boolean),
      defer_image_generation: Schema.optionalKey(Schema.Boolean),
      defer_mailbox_preemption: Schema.optionalKey(Schema.Boolean),
      deferred_executor: Schema.optionalKey(Schema.Boolean),
      deferred_tool_world_state: Schema.optionalKey(Schema.Boolean),
      elevated_windows_sandbox: Schema.optionalKey(Schema.Boolean),
      enable_experimental_windows_sandbox: Schema.optionalKey(Schema.Boolean),
      enable_fanout: Schema.optionalKey(Schema.Boolean),
      enable_mcp_apps: Schema.optionalKey(Schema.Boolean),
      enable_request_compression: Schema.optionalKey(Schema.Boolean),
      exec_permission_approvals: Schema.optionalKey(Schema.Boolean),
      executed_tool_call_metadata: Schema.optionalKey(Schema.Boolean),
      executor_capability_discovery: Schema.optionalKey(Schema.Boolean),
      executor_capability_discovery_v2: Schema.optionalKey(Schema.Boolean),
      experimental_use_unified_exec_tool: Schema.optionalKey(Schema.Boolean),
      experimental_windows_sandbox: Schema.optionalKey(Schema.Boolean),
      external_agent_memory_import: Schema.optionalKey(Schema.Boolean),
      external_migration: Schema.optionalKey(Schema.Boolean),
      fast_mode: Schema.optionalKey(Schema.Boolean),
      file_backed_tool_audio: Schema.optionalKey(Schema.Boolean),
      gateway_setup_wizard: Schema.optionalKey(Schema.Boolean),
      gcp_setup_wizard: Schema.optionalKey(Schema.Boolean),
      goals: Schema.optionalKey(Schema.Boolean),
      guardian_approval: Schema.optionalKey(Schema.Boolean),
      guardian_conversation_history_tools: Schema.optionalKey(Schema.Boolean),
      guardian_denial_reconsideration: Schema.optionalKey(Schema.Boolean),
      guardian_enhanced_node_repl_transcripts: Schema.optionalKey(Schema.Boolean),
      guardian_ext: Schema.optionalKey(Schema.Boolean),
      guardian_include_additional_context: Schema.optionalKey(Schema.Boolean),
      guardian_native_action_framing: Schema.optionalKey(Schema.Boolean),
      guardian_native_multi_agent_history: Schema.optionalKey(Schema.Boolean),
      guardian_nested_approval_context: Schema.optionalKey(Schema.Boolean),
      guardian_node_repl_transcript_images: Schema.optionalKey(Schema.Boolean),
      guardian_recorded_items: Schema.optionalKey(Schema.Boolean),
      guardian_reuse_parent_compaction: Schema.optionalKey(Schema.Boolean),
      guardian_root_handoff_context: Schema.optionalKey(Schema.Boolean),
      guardian_trust_orchestrator_connectors: Schema.optionalKey(Schema.Boolean),
      guardianv2: Schema.optionalKey(Schema.suspend(() => FeatureTomlForGuardianV2ConfigToml)),
      guardianv2_decisions_comparison: Schema.optionalKey(Schema.Boolean),
      guardianv3: Schema.optionalKey(Schema.suspend(() => FeatureTomlForGuardianV3ConfigToml)),
      hooks: Schema.optionalKey(Schema.Boolean),
      image_detail_original: Schema.optionalKey(Schema.Boolean),
      image_generation: Schema.optionalKey(Schema.Boolean),
      image_generation_animation: Schema.optionalKey(Schema.Boolean),
      image_resize_notice: Schema.optionalKey(Schema.Boolean),
      imagegenext: Schema.optionalKey(Schema.Boolean),
      in_app_browser: Schema.optionalKey(Schema.Boolean),
      in_app_chat: Schema.optionalKey(Schema.Boolean),
      in_app_dictation: Schema.optionalKey(Schema.Boolean),
      in_app_local_automation: Schema.optionalKey(Schema.Boolean),
      in_app_updates: Schema.optionalKey(Schema.Boolean),
      in_app_voice: Schema.optionalKey(Schema.Boolean),
      incremental_exec_tools: Schema.optionalKey(Schema.Boolean),
      incremental_tools: Schema.optionalKey(Schema.Boolean),
      incremental_tools_legacy: Schema.optionalKey(Schema.Boolean),
      incremental_tools_legacy_gcp: Schema.optionalKey(Schema.Boolean),
      instant_interrupt: Schema.optionalKey(Schema.Boolean),
      interrupt_on_cancel: Schema.optionalKey(Schema.Boolean),
      item_ids: Schema.optionalKey(Schema.Boolean),
      js_repl: Schema.optionalKey(Schema.Boolean),
      js_repl_tools_only: Schema.optionalKey(Schema.Boolean),
      local_thread_store_compression: Schema.optionalKey(Schema.Boolean),
      local_thread_store_shared_compression: Schema.optionalKey(Schema.Boolean),
      login_shell_package_path: Schema.optionalKey(Schema.Boolean),
      mcp_2026_07_28: Schema.optionalKey(Schema.Boolean),
      mcp_connection_sharing: Schema.optionalKey(Schema.Boolean),
      mcp_lazy_stdio_startup: Schema.optionalKey(Schema.Boolean),
      mcp_oauth_refresh_coordination: Schema.optionalKey(Schema.Boolean),
      mcp_refresh_reason_telemetry: Schema.optionalKey(Schema.Boolean),
      mcp_shared_repl_cwd: Schema.optionalKey(Schema.Boolean),
      mcp_tool_list_changed: Schema.optionalKey(Schema.Boolean),
      memories: Schema.optionalKey(Schema.Boolean),
      memory_tool: Schema.optionalKey(Schema.Boolean),
      mentions_v2: Schema.optionalKey(Schema.Boolean),
      model_catalog_in_context: Schema.optionalKey(Schema.Boolean),
      multi_agent: Schema.optionalKey(Schema.Boolean),
      multi_agent_mode: Schema.optionalKey(Schema.Boolean),
      multi_agent_v2: Schema.optionalKey(
        Schema.suspend(() => FeatureTomlForMultiAgentV2ConfigToml),
      ),
      multi_agent_v2_dynamic_tools: Schema.optionalKey(Schema.Boolean),
      multi_env_copy_file: Schema.optionalKey(Schema.Boolean),
      multi_environment_mcp: Schema.optionalKey(Schema.Boolean),
      network_proxy: Schema.optionalKey(Schema.suspend(() => FeatureTomlForNetworkProxyConfigToml)),
      non_prefixed_mcp_tool_names: Schema.optionalKey(
        Schema.suspend(() => FeatureTomlForNonPrefixedMcpToolNamesConfigToml),
      ),
      nonfatal_clock_read_errors: Schema.optionalKey(Schema.Boolean),
      omit_app_server_notification_media: Schema.optionalKey(Schema.Boolean),
      omit_skill_descriptions: Schema.optionalKey(Schema.Boolean),
      omit_tool_namespace_descriptions: Schema.optionalKey(Schema.Boolean),
      output_token_replay: Schema.optionalKey(Schema.Boolean),
      per_environment_context: Schema.optionalKey(Schema.Boolean),
      personality: Schema.optionalKey(Schema.Boolean),
      pets: Schema.optionalKey(Schema.Boolean),
      pets_creation: Schema.optionalKey(Schema.Boolean),
      plugin_discovery_prefetch: Schema.optionalKey(Schema.Boolean),
      plugin_hooks: Schema.optionalKey(Schema.Boolean),
      plugin_sharing: Schema.optionalKey(Schema.Boolean),
      plugins: Schema.optionalKey(Schema.Boolean),
      powershell_shell_version: Schema.optionalKey(Schema.Boolean),
      prediction_preserve_parent_tools: Schema.optionalKey(Schema.Boolean),
      prefer_mxc: Schema.optionalKey(Schema.Boolean),
      prevent_idle_sleep: Schema.optionalKey(Schema.Boolean),
      psp: Schema.optionalKey(Schema.Boolean),
      realtime_conversation: Schema.optionalKey(Schema.Boolean),
      realtime_frames_local: Schema.optionalKey(Schema.Boolean),
      reasoning_effort_override: Schema.optionalKey(Schema.Boolean),
      recommended_plugins: Schema.optionalKey(Schema.Boolean),
      remote_compaction_v2: Schema.optionalKey(Schema.Boolean),
      remote_control: Schema.optionalKey(Schema.Boolean),
      remote_models: Schema.optionalKey(Schema.Boolean),
      remote_plugin: Schema.optionalKey(Schema.Boolean),
      request_permissions: Schema.optionalKey(Schema.Boolean),
      request_permissions_tool: Schema.optionalKey(Schema.Boolean),
      request_rule: Schema.optionalKey(Schema.Boolean),
      resize_all_images: Schema.optionalKey(Schema.Boolean),
      respect_system_proxy: Schema.optionalKey(Schema.Boolean),
      responses_websockets: Schema.optionalKey(Schema.Boolean),
      responses_websockets_v2: Schema.optionalKey(Schema.Boolean),
      restored_history_prewarm: Schema.optionalKey(Schema.Boolean),
      retain_client_developer_messages: Schema.optionalKey(Schema.Boolean),
      retain_client_tool_outputs: Schema.optionalKey(Schema.Boolean),
      rollout_budget: Schema.optionalKey(
        Schema.suspend(() => FeatureTomlForRolloutBudgetConfigToml),
      ),
      runtime_agent_instances: Schema.optionalKey(
        Schema.suspend(() => FeatureTomlForRuntimeAgentInstancesConfigToml),
      ),
      runtime_metrics: Schema.optionalKey(Schema.Boolean),
      safe_image_decoder: Schema.optionalKey(Schema.Boolean),
      search_tool: Schema.optionalKey(Schema.Boolean),
      secret_auth_storage: Schema.optionalKey(Schema.Boolean),
      send_async_message: Schema.optionalKey(Schema.Boolean),
      send_message_to_user_async: Schema.optionalKey(
        Schema.suspend(() => FeatureTomlForSendMessageToUserAsyncConfigToml),
      ),
      shell_snapshot: Schema.optionalKey(Schema.Boolean),
      shell_snapshot_v2: Schema.optionalKey(Schema.Boolean),
      shell_tool: Schema.optionalKey(Schema.Boolean),
      shell_zsh_fork: Schema.optionalKey(Schema.Boolean),
      simplified_selection_hints: Schema.optionalKey(Schema.Boolean),
      skill_catalog_deltas: Schema.optionalKey(Schema.Boolean),
      skill_env_var_dependency_prompt: Schema.optionalKey(Schema.Boolean),
      skill_mcp_dependency_install: Schema.optionalKey(Schema.Boolean),
      skill_search: Schema.optionalKey(Schema.Boolean),
      skip_host_skill_discovery: Schema.optionalKey(Schema.Boolean),
      sleep_tool: Schema.optionalKey(Schema.suspend(() => FeatureTomlForSleepToolConfigToml)),
      sqlite: Schema.optionalKey(Schema.Boolean),
      stable_environment_tools: Schema.optionalKey(Schema.Boolean),
      standalone_web_search: Schema.optionalKey(Schema.Boolean),
      statsig_gates: Schema.optionalKey(Schema.Boolean),
      steer: Schema.optionalKey(Schema.Boolean),
      step_model_switching: Schema.optionalKey(Schema.Boolean),
      subagent_default_context_limits: Schema.optionalKey(Schema.Boolean),
      subagent_thread_environments: Schema.optionalKey(Schema.Boolean),
      suppress_model_change_announcements: Schema.optionalKey(Schema.Boolean),
      system_proxy_fallback: Schema.optionalKey(Schema.Boolean),
      telepathy: Schema.optionalKey(Schema.Boolean),
      terminal_resize_reflow: Schema.optionalKey(Schema.Boolean),
      terminal_visualization_instructions: Schema.optionalKey(Schema.Boolean),
      token_budget: Schema.optionalKey(Schema.suspend(() => FeatureTomlForTokenBudgetConfigToml)),
      tool_call_mcp_elicitation: Schema.optionalKey(Schema.Boolean),
      tool_registry: Schema.optionalKey(Schema.suspend(() => ToolRegistryConfigToml)),
      tool_search: Schema.optionalKey(Schema.Boolean),
      tool_search_always_defer_mcp_tools: Schema.optionalKey(Schema.Boolean),
      tool_suggest: Schema.optionalKey(Schema.Boolean),
      transcript_v2: Schema.optionalKey(Schema.Boolean),
      tui_app_server: Schema.optionalKey(Schema.Boolean),
      tui_extensions_statusline: Schema.optionalKey(Schema.Boolean),
      tui_multi_backend: Schema.optionalKey(Schema.Boolean),
      tui_workspace: Schema.optionalKey(Schema.Boolean),
      ultrafast_mode: Schema.optionalKey(Schema.Boolean),
      unavailable_dummy_tools: Schema.optionalKey(Schema.Boolean),
      unbounded_connection_retries: Schema.optionalKey(Schema.Boolean),
      undo: Schema.optionalKey(Schema.Boolean),
      unified_exec: Schema.optionalKey(Schema.Boolean),
      unified_exec_tty: Schema.optionalKey(Schema.Boolean),
      unified_exec_zsh_fork: Schema.optionalKey(Schema.Boolean),
      unified_image_budget: Schema.optionalKey(Schema.Boolean),
      untrusted_as_tool_output: Schema.optionalKey(Schema.Boolean),
      use_agent_identity: Schema.optionalKey(Schema.Boolean),
      use_legacy_landlock: Schema.optionalKey(Schema.Boolean),
      use_linux_sandbox_bwrap: Schema.optionalKey(Schema.Boolean),
      use_xaa: Schema.optionalKey(Schema.Boolean),
      utc_environment_date: Schema.optionalKey(Schema.Boolean),
      view_image: Schema.optionalKey(Schema.Boolean),
      wake_on_agent_messages: Schema.optionalKey(Schema.Boolean),
      web_search: Schema.optionalKey(Schema.Boolean),
      web_search_cached: Schema.optionalKey(Schema.Boolean),
      web_search_indexed_default: Schema.optionalKey(Schema.Boolean),
      web_search_request: Schema.optionalKey(Schema.Boolean),
      windows_sandbox_service: Schema.optionalKey(Schema.Boolean),
      workspace_dependencies: Schema.optionalKey(Schema.Boolean),
      workspace_owner_usage_nudge: Schema.optionalKey(Schema.Boolean),
      worktrees: Schema.optionalKey(Schema.Boolean),
      write_stdin_approval: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  include_apps_instructions: Schema.optionalKey(Schema.Boolean),
  include_collaboration_mode_instructions: Schema.optionalKey(Schema.Boolean),
  include_environment_context: Schema.optionalKey(Schema.Boolean),
  include_environment_context_time: Schema.optionalKey(Schema.Boolean),
  include_permissions_instructions: Schema.optionalKey(Schema.Boolean),
  model: Schema.optionalKey(Schema.String),
  model_catalog_json: Schema.optionalKey(AbsolutePathBuf),
  model_instructions_file: Schema.optionalKey(AbsolutePathBuf),
  model_provider: Schema.optionalKey(Schema.String),
  model_reasoning_effort: Schema.optionalKey(Schema.suspend(() => ReasoningEffort)),
  model_reasoning_summary: Schema.optionalKey(Schema.suspend(() => ReasoningSummary)),
  model_verbosity: Schema.optionalKey(Schema.suspend(() => Verbosity)),
  oss_provider: Schema.optionalKey(Schema.String),
  personality: Schema.optionalKey(Schema.suspend(() => Personality)),
  plan_mode_reasoning_effort: Schema.optionalKey(Schema.suspend(() => ReasoningEffort)),
  sandbox_mode: Schema.optionalKey(Schema.suspend(() => SandboxMode)),
  service_tier: Schema.optionalKey(Schema.String),
  tools: Schema.optionalKey(Schema.suspend(() => ToolsToml)),
  tui: Schema.optionalKey(Schema.suspend(() => ProfileTui)),
  web_search: Schema.optionalKey(Schema.suspend(() => WebSearchMode)),
  windows: Schema.optionalKey(Schema.suspend(() => WindowsToml)),
});
export const ContextManagementConfigToml = Schema.Struct({
  experimental_mode: Schema.optionalKey(Schema.Boolean),
});
export const CopyOnSelect = Schema.Union([
  Schema.Literal("auto"),
  Schema.Literal("always"),
  Schema.Literal("never"),
]);
export const CredentialAuthMethod = Schema.Union([
  Schema.Literal("bearer"),
  Schema.Literal("token"),
  Schema.Literal("basic"),
  Schema.Literal("header"),
]);
export const CredentialExportConfig = Schema.Struct({
  args: Schema.optionalKey(Schema.Array(Schema.String)),
  command: Schema.String,
  timeout_ms: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
  ),
});
export const CredentialPermissionsToml = Schema.Struct({});
export const CredentialProviderConfig = Schema.Struct({
  auth: Schema.optionalKey(Schema.Array(CredentialAuthMethod)),
  env: Schema.optionalKey(Schema.Array(Schema.String)),
  header: Schema.optionalKey(Schema.String),
  patterns: Schema.optionalKey(Schema.Array(Schema.String)),
  prefix: Schema.optionalKey(Schema.String),
  url_prefix_from_env: Schema.optionalKey(Schema.String),
  url_prefixes: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const CurrentTimeReminderConfigToml = Schema.Struct({
  clock_source: Schema.optionalKey(Schema.suspend(() => CurrentTimeSource)),
  delivery_mode: Schema.optionalKey(Schema.suspend(() => CurrentTimeReminderDeliveryMode)),
  enabled: Schema.optionalKey(Schema.Boolean),
  reminder_interval_seconds: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  sleep_tool: Schema.optionalKey(Schema.Boolean),
});
export const CurrentTimeReminderDeliveryMode = Schema.Union([
  Schema.Literal("any_inference"),
  Schema.Literal("after_user_or_tool_output"),
]);
export const CurrentTimeSource = Schema.Union([
  Schema.Literal("system"),
  Schema.Literal("external"),
]);
export const ExperimentalRequestUserInput = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
});
export const ExternalConfigMigrationPrompts = Schema.Struct({
  home: Schema.optionalKey(Schema.Boolean),
  home_last_prompted_at: Schema.optionalKey(Schema.Number.pipe(Schema.check(Schema.isInt()))),
  project_last_prompted_at: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Number.pipe(Schema.check(Schema.isInt()))),
  ),
  projects: Schema.optionalKey(Schema.Record(Schema.String, Schema.Boolean)),
});
export const FeatureToggleToml = Schema.Struct({ enabled: Schema.optionalKey(Schema.Boolean) });
export const FeatureTomlForAsyncCompactionConfigToml = Schema.Union([
  Schema.Boolean,
  AsyncCompactionConfigToml,
]);
export const FeatureTomlForCodeModeConfigToml = Schema.Union([Schema.Boolean, CodeModeConfigToml]);
export const FeatureTomlForCodeModeHostConfigToml = Schema.Union([
  Schema.Boolean,
  CodeModeHostConfigToml,
]);
export const FeatureTomlForContextManagementConfigToml = Schema.Union([
  Schema.Boolean,
  ContextManagementConfigToml,
]);
export const FeatureTomlForCurrentTimeReminderConfigToml = Schema.Union([
  Schema.Boolean,
  CurrentTimeReminderConfigToml,
]);
export const FeatureTomlForGuardianV2ConfigToml = Schema.Union([
  Schema.Boolean,
  Schema.suspend(() => GuardianV2ConfigToml),
]);
export const FeatureTomlForGuardianV3ConfigToml = Schema.Union([
  Schema.Boolean,
  Schema.suspend(() => GuardianV3ConfigToml),
]);
export const FeatureTomlForMultiAgentV2ConfigToml = Schema.Union([
  Schema.Boolean,
  Schema.suspend(() => MultiAgentV2ConfigToml),
]);
export const FeatureTomlForNetworkProxyConfigToml = Schema.Union([
  Schema.Boolean,
  Schema.suspend(() => NetworkProxyConfigToml),
]);
export const FeatureTomlForNonPrefixedMcpToolNamesConfigToml = Schema.Union([
  Schema.Boolean,
  Schema.suspend(() => NonPrefixedMcpToolNamesConfigToml),
]);
export const FeatureTomlForRolloutBudgetConfigToml = Schema.Union([
  Schema.Boolean,
  Schema.suspend(() => RolloutBudgetConfigToml),
]);
export const FeatureTomlForRuntimeAgentInstancesConfigToml = Schema.Union([
  Schema.Boolean,
  Schema.suspend(() => RuntimeAgentInstancesConfigToml),
]);
export const FeatureTomlForSendMessageToUserAsyncConfigToml = Schema.Union([
  Schema.Boolean,
  Schema.suspend(() => SendMessageToUserAsyncConfigToml),
]);
export const FeatureTomlForSleepToolConfigToml = Schema.Union([
  Schema.Boolean,
  Schema.suspend(() => SleepToolConfigToml),
]);
export const FeatureTomlForTokenBudgetConfigToml = Schema.Union([
  Schema.Boolean,
  Schema.suspend(() => TokenBudgetConfigToml),
]);
export const FeedbackConfigToml = Schema.Struct({ enabled: Schema.optionalKey(Schema.Boolean) });
export const FileSystemAccessMode = Schema.Union([
  Schema.Union([Schema.Literal("read"), Schema.Literal("write")]),
  Schema.Literal("deny"),
]);
export const FilesystemPermissionToml = Schema.Union([
  FileSystemAccessMode,
  Schema.Record(Schema.String, FileSystemAccessMode),
]);
export const FilesystemPermissionsToml = Schema.StructWithRest(
  Schema.Struct({
    glob_scan_max_depth: Schema.optionalKey(
      Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
    ),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);
export const ForcedChatgptWorkspaceIds = Schema.Union([Schema.String, Schema.Array(Schema.String)]);
export const ForcedLoginMethod = Schema.Union([Schema.Literal("chatgpt"), Schema.Literal("api")]);
export const GatewayOAuthConfig = Schema.Union([
  Schema.suspend(() => GatewayOAuthSettings),
  Schema.Struct({
    credential_export: CredentialExportConfig,
    delivery: Schema.optionalKey(Schema.suspend(() => GatewayOAuthDelivery)),
  }),
]);
export const GatewayOAuthDelivery = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("header"),
    name: Schema.String,
    scheme: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("cookie"),
    name: Schema.String,
  }),
]);
export const GatewayOAuthSettings = Schema.Struct({
  authorization_url: Schema.String,
  client_id: Schema.String,
  credentials_store: Schema.optionalKey(Schema.suspend(() => OAuthCredentialsStore)),
  delivery: Schema.optionalKey(GatewayOAuthDelivery),
  device_authorization_url: Schema.optionalKey(Schema.String),
  redirect_port: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  resource: Schema.optionalKey(Schema.String),
  scopes: Schema.optionalKey(Schema.Array(Schema.String)),
  token_url: Schema.String,
});
export const GhostSnapshotToml = Schema.Struct({
  disable_warnings: Schema.optionalKey(Schema.Boolean),
  ignore_large_untracked_dirs: Schema.optionalKey(Schema.Number.pipe(Schema.check(Schema.isInt()))),
  ignore_large_untracked_files: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt())),
  ),
});
export const GoalsToml = Schema.Struct({
  max_goal_token_budget: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
  ),
});
export const GranularApprovalConfig = Schema.StructWithRest(
  Schema.Struct({
    mcp_elicitations: Schema.Boolean,
    request_permissions: Schema.optionalKey(Schema.Boolean),
    rules: Schema.Boolean,
    sandbox_approval: Schema.Boolean,
    skill_approval: Schema.optionalKey(Schema.Boolean),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);
export const GuardianElasticSectionConfigToml = Schema.Struct({
  max_section_entry_tokens: Schema.Number.pipe(
    Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)),
  ),
  max_total_section_tokens: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  min_total_section_tokens: Schema.Number.pipe(
    Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)),
  ),
  nested_tool_names: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const GuardianV2ConfigToml = Schema.Struct({
  async_classifier_conversation_token_limit: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
  ),
  async_classifier_mode: Schema.optionalKey(AsyncClassifierMode),
  async_elastic_budgeting: Schema.optionalKey(Schema.Boolean),
  async_elastic_sections: Schema.optionalKey(
    Schema.Record(Schema.String, GuardianElasticSectionConfigToml),
  ),
  classifier_instructions: Schema.optionalKey(Schema.String),
  enabled: Schema.optionalKey(Schema.Boolean),
  free_guardian: Schema.optionalKey(Schema.Boolean),
  max_action_tokens: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(100),
        Schema.isLessThanOrEqualTo(1e5),
      ),
    ),
  ),
  max_classifier_instruction_tokens: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(100),
        Schema.isLessThanOrEqualTo(1e5),
      ),
    ),
  ),
  max_parent_compaction_tokens: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(100),
        Schema.isLessThanOrEqualTo(1e5),
      ),
    ),
  ),
  max_tool_call_lag: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  persist_scores: Schema.optionalKey(Schema.Boolean),
  reasoning_effort: Schema.optionalKey(Schema.suspend(() => ReasoningEffort)),
  reuse_parent_compaction: Schema.optionalKey(Schema.Boolean),
  review_scope: Schema.optionalKey(Schema.suspend(() => GuardianV2ReviewScopeConfigToml)),
  review_threshold: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(1)),
    ),
  ),
  sync_elastic_budgeting: Schema.optionalKey(Schema.Boolean),
  sync_elastic_sections: Schema.optionalKey(
    Schema.Record(Schema.String, GuardianElasticSectionConfigToml),
  ),
  thread_context: Schema.optionalKey(Schema.Boolean),
  transcript: Schema.optionalKey(Schema.suspend(() => GuardianV2TranscriptConfigToml)),
  transcript_mode: Schema.optionalKey(Schema.suspend(() => TranscriptFormat)),
});
export const GuardianV2ReviewScopeConfigToml = Schema.Struct({
  computer_use_only: Schema.optionalKey(Schema.Boolean),
  sandboxed_exec_commands: Schema.optionalKey(Schema.Boolean),
});
export const GuardianV2TranscriptConfigToml = Schema.Struct({
  include_images: Schema.optionalKey(Schema.Boolean),
  max_message_entry_tokens: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(100),
        Schema.isLessThanOrEqualTo(1e5),
      ),
    ),
  ),
  max_message_transcript_tokens: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(100),
        Schema.isLessThanOrEqualTo(1e5),
      ),
    ),
  ),
  max_recent_non_user_entries: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
  ),
  max_tool_entry_tokens: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(100),
        Schema.isLessThanOrEqualTo(1e5),
      ),
    ),
  ),
  max_tool_transcript_tokens: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(100),
        Schema.isLessThanOrEqualTo(1e5),
      ),
    ),
  ),
  sources: Schema.optionalKey(Schema.Array(Schema.suspend(() => GuardianV2TranscriptSource))),
});
export const GuardianV2TranscriptSource = Schema.Union([
  Schema.Literal("tool_calls"),
  Schema.Literal("tool_outputs"),
  Schema.Literal("reasoning"),
]);
export const GuardianV3ConfigToml = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  housekeeper: Schema.optionalKey(Schema.suspend(() => GuardianV3HousekeeperConfigToml)),
  max_instruction_tokens: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  message_board_in_memory: Schema.optionalKey(Schema.Boolean),
  reviewer: Schema.optionalKey(Schema.suspend(() => GuardianV3ReviewerConfigToml)),
  shadow_board_limit_mib: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
  ),
  shadow_enabled: Schema.optionalKey(Schema.Boolean),
});
export const GuardianV3HousekeeperBatchLimit = Schema.Union([
  Schema.Struct({
    limit: Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
    mode: Schema.Literal("tokens"),
  }),
  Schema.Struct({
    limit: Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
    mode: Schema.Literal("messages"),
  }),
]);
export const GuardianV3HousekeeperConfigToml = Schema.Struct({
  batch_limit: Schema.optionalKey(GuardianV3HousekeeperBatchLimit),
  batch_timeout_ms: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
  ),
  routing_instructions: Schema.optionalKey(Schema.String),
});
export const GuardianV3ReviewerConfigToml = Schema.Struct({
  retrieval_instructions: Schema.optionalKey(Schema.String),
});
export const History = Schema.Struct({
  max_bytes: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  persistence: Schema.optionalKey(Schema.suspend(() => HistoryPersistence)),
});
export const HistoryPersistence = Schema.Union([
  Schema.Literal("save-all"),
  Schema.Literal("none"),
]);
export const HookFailurePolicy = Schema.Union([
  Schema.Literal("continue"),
  Schema.Literal("block"),
]);
export const HookHandlerConfig = Schema.Union([
  Schema.StructWithRest(
    Schema.Struct({
      additionalContextLimit: Schema.optionalKey(
        Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
      ),
      async: Schema.optionalKey(Schema.Boolean),
      command: Schema.String,
      commandWindows: Schema.optionalKey(Schema.String),
      onFailure: Schema.optionalKey(HookFailurePolicy),
      statusMessage: Schema.optionalKey(Schema.String),
      timeout: Schema.optionalKey(
        Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
      ),
      type: Schema.Literal("command"),
    }),
    [Schema.Record(Schema.String, Schema.Unknown)],
  ),
  Schema.StructWithRest(
    Schema.Struct({
      additionalContextLimit: Schema.optionalKey(
        Schema.Number.pipe(
          Schema.check(
            Schema.isInt(),
            Schema.isGreaterThanOrEqualTo(1),
            Schema.isLessThanOrEqualTo(1e4),
          ),
        ),
      ),
      input: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
      onFailure: Schema.optionalKey(HookFailurePolicy),
      server: Schema.String,
      statusMessage: Schema.optionalKey(Schema.String),
      timeout: Schema.optionalKey(
        Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
      ),
      tool: Schema.String,
      type: Schema.Literal("mcp_tool"),
    }),
    [Schema.Record(Schema.String, Schema.Unknown)],
  ),
  Schema.StructWithRest(Schema.Struct({ type: Schema.Literal("prompt") }), [
    Schema.Record(Schema.String, Schema.Unknown),
  ]),
  Schema.StructWithRest(Schema.Struct({ type: Schema.Literal("agent") }), [
    Schema.Record(Schema.String, Schema.Unknown),
  ]),
]);
export const HookStateToml = Schema.StructWithRest(
  Schema.Struct({
    enabled: Schema.optionalKey(Schema.Boolean),
    trusted_content_hash: Schema.optionalKey(Schema.String),
    trusted_hash: Schema.optionalKey(Schema.String),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);
export const HooksToml = Schema.StructWithRest(
  Schema.Struct({
    Interrupt: Schema.optionalKey(Schema.Array(Schema.suspend(() => MatcherGroup))),
    PermissionRequest: Schema.optionalKey(Schema.Array(Schema.suspend(() => MatcherGroup))),
    PostCompact: Schema.optionalKey(Schema.Array(Schema.suspend(() => MatcherGroup))),
    PostModelRequest: Schema.optionalKey(Schema.Array(Schema.suspend(() => MatcherGroup))),
    PostToolUse: Schema.optionalKey(Schema.Array(Schema.suspend(() => MatcherGroup))),
    PreCompact: Schema.optionalKey(Schema.Array(Schema.suspend(() => MatcherGroup))),
    PreModelRequest: Schema.optionalKey(Schema.Array(Schema.suspend(() => MatcherGroup))),
    PreToolUse: Schema.optionalKey(Schema.Array(Schema.suspend(() => MatcherGroup))),
    SessionEnd: Schema.optionalKey(Schema.Array(Schema.suspend(() => MatcherGroup))),
    SessionStart: Schema.optionalKey(Schema.Array(Schema.suspend(() => MatcherGroup))),
    Stop: Schema.optionalKey(Schema.Array(Schema.suspend(() => MatcherGroup))),
    SubagentStart: Schema.optionalKey(Schema.Array(Schema.suspend(() => MatcherGroup))),
    SubagentStop: Schema.optionalKey(Schema.Array(Schema.suspend(() => MatcherGroup))),
    UserPromptSubmit: Schema.optionalKey(Schema.Array(Schema.suspend(() => MatcherGroup))),
    state: Schema.optionalKey(Schema.Record(Schema.String, HookStateToml)),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);
export const KeybindingsSpec = Schema.Union([Schema.String, Schema.Array(Schema.String)]);
export const LegacyAppPathString = Schema.String;
export const MarketplaceConfig = Schema.Struct({
  auto_update: Schema.optionalKey(Schema.Boolean),
  last_revision: Schema.optionalKey(Schema.String),
  last_updated: Schema.optionalKey(Schema.String),
  ref: Schema.optionalKey(Schema.String),
  source: Schema.optionalKey(Schema.String),
  source_type: Schema.optionalKey(Schema.suspend(() => MarketplaceSourceType)),
  sparse_paths: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const MarketplaceSourceType = Schema.Union([Schema.Literal("git"), Schema.Literal("local")]);
export const MatcherGroup = Schema.StructWithRest(
  Schema.Struct({
    hooks: Schema.optionalKey(Schema.Array(HookHandlerConfig)),
    matcher: Schema.optionalKey(Schema.String),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);
export const McpEmaTokenEndpointAuthMethod = Schema.Union([
  Schema.Literal("client_secret_basic"),
  Schema.Literal("client_secret_post"),
]);
export const McpEnterpriseManagedAuthConfig = Schema.Struct({
  idp: Schema.suspend(() => McpServerIdpOAuthConfig),
});
export const McpServerAuth = Schema.Union([
  Schema.Literal("oauth"),
  Schema.Literal("chatgpt"),
  Schema.Literal("ema_auth"),
]);
export const McpServerEnvVar = Schema.Union([
  Schema.String,
  Schema.Struct({
    name: Schema.String,
    source: Schema.optionalKey(Schema.String),
  }),
]);
export const McpServerIdpOAuthConfig = Schema.Struct({
  client_id: Schema.String,
  client_secret: Schema.optionalKey(Schema.String),
  issuer: Schema.String,
  token_endpoint_auth_method: Schema.optionalKey(McpEmaTokenEndpointAuthMethod),
});
export const McpServerOAuthConfig = Schema.Struct({
  authorization_server_issuer: Schema.optionalKey(Schema.String),
  callback_port: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  callback_url: Schema.optionalKey(Schema.String),
  client_id: Schema.optionalKey(Schema.String),
  client_secret: Schema.optionalKey(Schema.String),
  token_endpoint_auth_method: Schema.optionalKey(McpEmaTokenEndpointAuthMethod),
});
export const McpServerToolConfig = Schema.Struct({
  approval_mode: Schema.optionalKey(AppToolApproval),
  output_token_limit: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
  ),
});
export const McpStartupReadiness = Schema.Union([
  Schema.Literal("connection"),
  Schema.Literal("catalog"),
]);
export const MemoriesToml = Schema.Struct({
  consolidation_model: Schema.optionalKey(Schema.String),
  consolidation_service_tier: Schema.optionalKey(Schema.String),
  dedicated_tools: Schema.optionalKey(Schema.Boolean),
  disable_on_external_context: Schema.optionalKey(Schema.Boolean),
  dual_write: Schema.optionalKey(Schema.Boolean),
  extract_model: Schema.optionalKey(Schema.String),
  generate_memories: Schema.optionalKey(Schema.Boolean),
  max_raw_memories_for_consolidation: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(1),
        Schema.isLessThanOrEqualTo(4096),
      ),
    ),
  ),
  max_rollout_age_days: Schema.optionalKey(Schema.Number.pipe(Schema.check(Schema.isInt()))),
  max_rollouts_per_startup: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(1),
        Schema.isLessThanOrEqualTo(128),
      ),
    ),
  ),
  max_unused_days: Schema.optionalKey(Schema.Number.pipe(Schema.check(Schema.isInt()))),
  min_rate_limit_remaining_percent: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(0),
        Schema.isLessThanOrEqualTo(100),
      ),
    ),
  ),
  min_rollout_idle_hours: Schema.optionalKey(Schema.Number.pipe(Schema.check(Schema.isInt()))),
  use_memories: Schema.optionalKey(Schema.Boolean),
  version: Schema.optionalKey(Schema.suspend(() => MemoryVersion)),
});
export const MemoryVersion = Schema.Union([Schema.Literal("v1"), Schema.Literal("v2")]);
export const MicrophoneChannels = Schema.Union([
  Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
  Schema.Array(Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1)))),
]);
export const ModelAvailabilityNuxConfig = Schema.Record(
  Schema.String,
  Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
);
export const ModelProviderAuthInfo = Schema.Struct({
  args: Schema.optionalKey(Schema.Array(Schema.String)),
  command: Schema.String,
  cwd: Schema.optionalKey(AbsolutePathBuf),
  refresh_interval_ms: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  timeout_ms: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
  ),
});
export const ModelProviderAwsAuthInfo = Schema.Struct({
  auth_refresh: Schema.optionalKey(AwsAuthRefreshConfig),
  credential_export: Schema.optionalKey(CredentialExportConfig),
  profile: Schema.optionalKey(Schema.String),
  region: Schema.optionalKey(Schema.String),
});
export const ModelProviderCapabilities = Schema.Struct({
  cyber_access_programs: Schema.optionalKey(Schema.Boolean),
  external_web_access: Schema.optionalKey(Schema.Boolean),
  remote_compaction: Schema.optionalKey(Schema.suspend(() => RemoteCompactionSupport)),
});
export const ModelProviderInfo = Schema.Struct({
  auth: Schema.optionalKey(ModelProviderAuthInfo),
  aws: Schema.optionalKey(ModelProviderAwsAuthInfo),
  base_url: Schema.optionalKey(Schema.String),
  capabilities: Schema.optionalKey(ModelProviderCapabilities),
  credential_file: Schema.optionalKey(Schema.String),
  env_http_headers: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  env_key: Schema.optionalKey(Schema.String),
  env_key_instructions: Schema.optionalKey(Schema.String),
  experimental_bearer_token: Schema.optionalKey(Schema.String),
  gateway_oauth: Schema.optionalKey(GatewayOAuthConfig),
  http_headers: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  location: Schema.optionalKey(Schema.String),
  model_catalog_url: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
  project_id: Schema.optionalKey(Schema.String),
  query_params: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  request_max_retries: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  requires_openai_auth: Schema.optionalKey(Schema.Boolean),
  stream_idle_timeout_ms: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  stream_max_retries: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  supports_standalone_web_search: Schema.optionalKey(Schema.Boolean),
  supports_websockets: Schema.optionalKey(Schema.Boolean),
  usage_url: Schema.optionalKey(Schema.String),
  websocket_connect_timeout_ms: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  wire_api: Schema.optionalKey(Schema.suspend(() => WireApi)),
});
export const MultiAgentV2ConfigToml = Schema.Struct({
  default_wait_timeout_ms: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(0),
        Schema.isLessThanOrEqualTo(36e5),
      ),
    ),
  ),
  disable_direct_message: Schema.optionalKey(Schema.Boolean),
  disable_native_tools: Schema.optionalKey(Schema.Boolean),
  enabled: Schema.optionalKey(Schema.Boolean),
  expose_spawn_agent_model_overrides: Schema.optionalKey(Schema.Boolean),
  expose_spawn_agent_service_tier: Schema.optionalKey(Schema.Boolean),
  hide_spawn_agent_metadata: Schema.optionalKey(Schema.Boolean),
  interrupt_at_item_boundary: Schema.optionalKey(Schema.Boolean),
  max_concurrent_threads_per_session: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
  ),
  max_wait_timeout_ms: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(0),
        Schema.isLessThanOrEqualTo(36e5),
      ),
    ),
  ),
  message_board_in_memory: Schema.optionalKey(Schema.Boolean),
  message_board_remote: Schema.optionalKey(Schema.suspend(() => RemoteMessageBoardConfigToml)),
  min_wait_timeout_ms: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(0),
        Schema.isLessThanOrEqualTo(36e5),
      ),
    ),
  ),
  multi_agent_mode_hint_text: Schema.optionalKey(Schema.String),
  non_code_mode_only: Schema.optionalKey(Schema.Boolean),
  preserve_fork_prefix: Schema.optionalKey(Schema.Boolean),
  root_agent_usage_hint_text: Schema.optionalKey(Schema.String),
  subagent_developer_instructions: Schema.optionalKey(Schema.String),
  subagent_usage_hint_text: Schema.optionalKey(Schema.String),
  tool_namespace: Schema.optionalKey(
    Schema.String.pipe(
      Schema.check(
        Schema.isMinLength(1),
        Schema.isMaxLength(64),
        Schema.isPattern(/^[a-zA-Z0-9_-]+$/u),
      ),
    ),
  ),
  usage_hint_enabled: Schema.optionalKey(Schema.Boolean),
  usage_hint_text: Schema.optionalKey(Schema.String),
  wait_agent_enabled: Schema.optionalKey(Schema.Boolean),
});
export const NetworkDomainPermissionToml = Schema.Union([
  Schema.Literal("allow"),
  Schema.Literal("deny"),
]);
export const NetworkDomainPermissionsToml = Schema.Record(Schema.String, Schema.Unknown);
export const NetworkMitmActionToml = Schema.Struct({
  aws_sigv4: Schema.optionalKey(AwsSigV4Config),
  body_secret_substitution: Schema.optionalKey(BodySecretSubstitutionConfig),
  inject_request_headers: Schema.optionalKey(
    Schema.Array(Schema.suspend(() => NetworkMitmInjectedHeaderToml)),
  ),
  strip_request_headers: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const NetworkMitmHookToml = Schema.Struct({
  action: Schema.Array(Schema.String),
  body: Schema.optionalKey(Schema.Unknown),
  headers: Schema.optionalKey(Schema.Record(Schema.String, Schema.Array(Schema.String))),
  host: Schema.String,
  methods: Schema.Array(Schema.String),
  path_prefixes: Schema.Array(Schema.String),
  ports: Schema.optionalKey(
    Schema.Array(
      Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
    ),
  ),
  query: Schema.optionalKey(Schema.Record(Schema.String, Schema.Array(Schema.String))),
  schemes: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const NetworkMitmInjectedHeaderToml = Schema.Struct({
  name: Schema.optionalKey(Schema.String),
  placeholder: Schema.optionalKey(Schema.String),
  prefix: Schema.optionalKey(Schema.String),
  secret_env_var: Schema.optionalKey(Schema.String),
  secret_file: Schema.optionalKey(Schema.String),
});
export const NetworkMitmToml = Schema.Struct({
  actions: Schema.optionalKey(Schema.Record(Schema.String, NetworkMitmActionToml)),
  hooks: Schema.optionalKey(Schema.Record(Schema.String, NetworkMitmHookToml)),
  version: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(2), Schema.isLessThanOrEqualTo(2)),
    ),
  ),
});
export const NetworkModeSchema = Schema.Union([Schema.Literal("limited"), Schema.Literal("full")]);
export const NetworkProxyConfigToml = Schema.Struct({
  allow_local_binding: Schema.optionalKey(Schema.Boolean),
  allow_upstream_proxy: Schema.optionalKey(Schema.Boolean),
  credential_broker: Schema.optionalKey(Schema.Boolean),
  credentials: Schema.optionalKey(Schema.Record(Schema.String, CredentialProviderConfig)),
  dangerously_allow_all_unix_sockets: Schema.optionalKey(Schema.Boolean),
  dangerously_allow_non_loopback_proxy: Schema.optionalKey(Schema.Boolean),
  domains: Schema.optionalKey(
    Schema.Record(
      Schema.String,
      Schema.suspend(() => NetworkProxyDomainPermissionToml),
    ),
  ),
  enable_socks5: Schema.optionalKey(Schema.Boolean),
  enable_socks5_udp: Schema.optionalKey(Schema.Boolean),
  enabled: Schema.optionalKey(Schema.Boolean),
  mode: Schema.optionalKey(Schema.suspend(() => NetworkProxyModeToml)),
  proxy_url: Schema.optionalKey(Schema.String),
  socks_url: Schema.optionalKey(Schema.String),
  transparent_tcp: Schema.optionalKey(Schema.Boolean),
  unix_sockets: Schema.optionalKey(
    Schema.Record(
      Schema.String,
      Schema.suspend(() => NetworkProxyUnixSocketPermissionToml),
    ),
  ),
});
export const NetworkProxyDomainPermissionToml = Schema.Union([
  Schema.Literal("allow"),
  Schema.Literal("deny"),
]);
export const NetworkProxyModeToml = Schema.Union([
  Schema.Literal("limited"),
  Schema.Literal("full"),
]);
export const NetworkProxyUnixSocketPermissionToml = Schema.Union([
  Schema.Literal("allow"),
  Schema.Literal("deny"),
]);
export const NetworkToml = Schema.Struct({
  allow_local_binding: Schema.optionalKey(Schema.Boolean),
  allow_upstream_proxy: Schema.optionalKey(Schema.Boolean),
  dangerously_allow_all_unix_sockets: Schema.optionalKey(Schema.Boolean),
  dangerously_allow_non_loopback_proxy: Schema.optionalKey(Schema.Boolean),
  domains: Schema.optionalKey(NetworkDomainPermissionsToml),
  enable_socks5: Schema.optionalKey(Schema.Boolean),
  enable_socks5_udp: Schema.optionalKey(Schema.Boolean),
  enabled: Schema.optionalKey(Schema.Boolean),
  mitm: Schema.optionalKey(NetworkMitmToml),
  mode: Schema.optionalKey(NetworkModeSchema),
  proxy_url: Schema.optionalKey(Schema.String),
  socks_url: Schema.optionalKey(Schema.String),
  transparent_tcp: Schema.optionalKey(Schema.Boolean),
  unix_sockets: Schema.optionalKey(Schema.suspend(() => NetworkUnixSocketPermissionsToml)),
});
export const NetworkUnixSocketPermissionToml = Schema.Union([
  Schema.Literal("allow"),
  Schema.Literal("deny"),
]);
export const NetworkUnixSocketPermissionsToml = Schema.Record(Schema.String, Schema.Unknown);
export const NonPrefixedMcpToolNamesConfigToml = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  server_names: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const Notice = Schema.Struct({
  external_config_migration_prompts: Schema.optionalKey(ExternalConfigMigrationPrompts),
  fast_default_opt_out: Schema.optionalKey(Schema.Boolean),
  hide_full_access_warning: Schema.optionalKey(Schema.Boolean),
  hide_gov_cloud_guidance: Schema.optionalKey(Schema.Boolean),
  "hide_gpt-5.1-codex-max_migration_prompt": Schema.optionalKey(Schema.Boolean),
  hide_gpt5_1_migration_prompt: Schema.optionalKey(Schema.Boolean),
  hide_rate_limit_model_nudge: Schema.optionalKey(Schema.Boolean),
  hide_world_writable_warning: Schema.optionalKey(Schema.Boolean),
  model_migrations: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
});
export const NotificationCondition = Schema.Union([
  Schema.Literal("unfocused"),
  Schema.Literal("always"),
]);
export const NotificationMethod = Schema.Union([
  Schema.Literal("auto"),
  Schema.Literal("osc9"),
  Schema.Literal("osc777"),
  Schema.Literal("bel"),
]);
export const Notifications = Schema.Union([Schema.Boolean, Schema.Array(Schema.String)]);
export const OAuthCredentialsStore = Schema.Union([
  Schema.Literal("keyring"),
  Schema.Literal("file"),
]);
export const OAuthCredentialsStoreMode = Schema.Union([
  Schema.Literal("auto"),
  Schema.Literal("file"),
  Schema.Literal("keyring"),
  Schema.Literal("disabled"),
]);
export const OrchestratorToml = Schema.Struct({
  mcp: Schema.optionalKey(FeatureToggleToml),
  skills: Schema.optionalKey(FeatureToggleToml),
});
export const OtelConfigToml = Schema.Struct({
  environment: Schema.optionalKey(Schema.String),
  exporter: Schema.optionalKey(Schema.suspend(() => OtelExporterKind)),
  headers_helper: Schema.optionalKey(Schema.String),
  headers_helper_refresh_interval_ms: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
  ),
  log_agent_responses: Schema.optionalKey(Schema.Boolean),
  log_guardian_assessments: Schema.optionalKey(Schema.Boolean),
  log_sse_deltas: Schema.optionalKey(Schema.Boolean),
  log_user_prompt: Schema.optionalKey(Schema.Boolean),
  metrics_exporter: Schema.optionalKey(Schema.suspend(() => OtelExporterKind)),
  span_attributes: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  tool_result: Schema.optionalKey(Schema.suspend(() => ToolResultLogConfig)),
  trace_exporter: Schema.optionalKey(Schema.suspend(() => OtelExporterKind)),
  tracestate: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.String)),
  ),
});
export const OtelExporterKind = Schema.Union([
  Schema.Union([Schema.Literal("none"), Schema.Literal("statsig")]),
  Schema.Struct({
    "otlp-http": Schema.Struct({
      endpoint: Schema.String,
      headers: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
      protocol: Schema.suspend(() => OtelHttpProtocol),
      tls: Schema.optionalKey(Schema.suspend(() => OtelTlsConfig)),
    }),
  }),
  Schema.Struct({
    "otlp-grpc": Schema.Struct({
      endpoint: Schema.String,
      headers: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
      tls: Schema.optionalKey(Schema.suspend(() => OtelTlsConfig)),
    }),
  }),
]);
export const OtelHttpProtocol = Schema.Union([Schema.Literal("binary"), Schema.Literal("json")]);
export const OtelTlsConfig = Schema.Struct({
  "ca-certificate": Schema.optionalKey(AbsolutePathBuf),
  "client-certificate": Schema.optionalKey(AbsolutePathBuf),
  "client-private-key": Schema.optionalKey(AbsolutePathBuf),
});
export const PermissionProfileToml = Schema.Struct({
  credentials: Schema.optionalKey(CredentialPermissionsToml),
  description: Schema.optionalKey(Schema.String),
  extends: Schema.optionalKey(Schema.String),
  filesystem: Schema.optionalKey(FilesystemPermissionsToml),
  network: Schema.optionalKey(NetworkToml),
  workspace_roots: Schema.optionalKey(Schema.suspend(() => WorkspaceRootsToml)),
});
export const PermissionsToml = Schema.Record(Schema.String, Schema.Unknown);
export const Personality = Schema.Union([
  Schema.Literal("none"),
  Schema.Literal("friendly"),
  Schema.Literal("pragmatic"),
]);
export const PluginConfig = Schema.Struct({
  apps: Schema.optionalKey(Schema.Record(Schema.String, AppConfig)),
  auto_provision: Schema.optionalKey(Schema.Boolean),
  enabled: Schema.optionalKey(Schema.Boolean),
  mcp_servers: Schema.optionalKey(
    Schema.Record(
      Schema.String,
      Schema.suspend(() => PluginMcpServerConfig),
    ),
  ),
  release_id: Schema.optionalKey(Schema.String),
  remote_plugin_id: Schema.optionalKey(Schema.String),
});
export const PluginMcpServerConfig = Schema.Struct({
  default_tools_approval_mode: Schema.optionalKey(AppToolApproval),
  disabled_tools: Schema.optionalKey(Schema.Array(Schema.String)),
  enabled: Schema.optionalKey(Schema.Boolean),
  enabled_tools: Schema.optionalKey(Schema.Array(Schema.String)),
  tools: Schema.optionalKey(Schema.Record(Schema.String, McpServerToolConfig)),
});
export const PluginsConfigToml = Schema.StructWithRest(
  Schema.Struct({ _default: Schema.optionalKey(Schema.suspend(() => PluginsDefaultConfig)) }),
  [Schema.Record(Schema.String, PluginConfig)],
);
export const PluginsDefaultConfig = Schema.Struct({ enabled: Schema.optionalKey(Schema.Boolean) });
export const Preset = Schema.Struct({
  input: Schema.String,
  label: Schema.optionalKey(Schema.String),
});
export const ProfileTui = Schema.Struct({
  session_picker_view: Schema.optionalKey(Schema.suspend(() => SessionPickerViewMode)),
});
export const ProjectConfig = Schema.Struct({
  trust_level: Schema.optionalKey(Schema.suspend(() => TrustLevel)),
});
export const ProxySecretSource = Schema.Union([
  Schema.Struct({ env_var: Schema.String }),
  Schema.Struct({ file: Schema.String }),
]);
export const RawMcpServerConfig = Schema.Struct({
  args: Schema.optionalKey(Schema.Array(Schema.String)),
  auth: Schema.optionalKey(McpServerAuth),
  bearer_token_env_var: Schema.optionalKey(Schema.String),
  command: Schema.optionalKey(Schema.String),
  cwd: Schema.optionalKey(LegacyAppPathString),
  default_tools_approval_mode: Schema.optionalKey(AppToolApproval),
  disabled_tools: Schema.optionalKey(Schema.Array(Schema.String)),
  enabled: Schema.optionalKey(Schema.Boolean),
  enabled_tools: Schema.optionalKey(Schema.Array(Schema.String)),
  env: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  env_http_headers: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  env_vars: Schema.optionalKey(Schema.Array(McpServerEnvVar)),
  environment_id: Schema.optionalKey(Schema.String),
  http_headers: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  http_headers_helper: Schema.optionalKey(Schema.String),
  http_headers_helper_env_vars: Schema.optionalKey(Schema.Array(Schema.String)),
  name: Schema.optionalKey(Schema.String),
  oauth: Schema.optionalKey(McpServerOAuthConfig),
  oauth_resource: Schema.optionalKey(Schema.String),
  omit_tools_from: Schema.optionalKey(Schema.Array(Schema.suspend(() => ToolExposureSurface))),
  required: Schema.optionalKey(Schema.Boolean),
  scopes: Schema.optionalKey(Schema.Array(Schema.String)),
  startup_readiness: Schema.optionalKey(McpStartupReadiness),
  startup_timeout_ms: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  startup_timeout_sec: Schema.optionalKey(Schema.Number),
  supports_parallel_tool_calls: Schema.optionalKey(Schema.Boolean),
  tool_input_schema_max_bytes: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
  ),
  tool_timeout_sec: Schema.optionalKey(Schema.Number),
  tools: Schema.optionalKey(Schema.Record(Schema.String, McpServerToolConfig)),
  url: Schema.optionalKey(Schema.String),
});
export const RealtimeAudioToml = Schema.Struct({
  microphone: Schema.optionalKey(Schema.String),
  microphone_channel: Schema.optionalKey(MicrophoneChannels),
  speaker: Schema.optionalKey(Schema.String),
});
export const RealtimeConversationVersion = Schema.Union([
  Schema.Literal("v1"),
  Schema.Literal("v2"),
  Schema.Literal("v3"),
]);
export const RealtimeToml = Schema.Struct({
  transport: Schema.optionalKey(Schema.suspend(() => RealtimeTransport)),
  type: Schema.optionalKey(Schema.suspend(() => RealtimeWsMode)),
  version: Schema.optionalKey(RealtimeConversationVersion),
});
export const RealtimeTransport = Schema.Union([
  Schema.Literal("webrtc"),
  Schema.Literal("websocket"),
]);
export const RealtimeWsMode = Schema.Union([
  Schema.Literal("conversational"),
  Schema.Literal("transcription"),
]);
export const ReasoningEffort = Schema.String.pipe(Schema.check(Schema.isMinLength(1)));
export const ReasoningSummary = Schema.Union([
  Schema.Union([Schema.Literal("auto"), Schema.Literal("concise"), Schema.Literal("detailed")]),
  Schema.Literal("none"),
]);
export const RemoteCompactionSupport = Schema.Union([
  Schema.Literal("unsupported"),
  Schema.Literal("v2"),
]);
export const RemoteMessageBoardConfigToml = Schema.Struct({
  bearer_token: Schema.optionalKey(Schema.String),
  bearer_token_env_var: Schema.optionalKey(Schema.String),
  url: Schema.String,
});
export const ResponseProcessMode = Schema.Union([
  Schema.Literal("streaming"),
  Schema.Literal("after_complete_response"),
]);
export const ResponsesToml = Schema.Struct({
  process_mode: Schema.optionalKey(ResponseProcessMode),
});
export const ResumeCwdMode = Schema.Union([Schema.Literal("current"), Schema.Literal("session")]);
export const RightClickPaste = Schema.Union([
  Schema.Literal("auto"),
  Schema.Literal("on"),
  Schema.Literal("off"),
]);
export const RolloutBudgetConfigToml = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  enforce_limit: Schema.optionalKey(Schema.Boolean),
  limit_budget: Schema.optionalKey(Schema.Number.pipe(Schema.check(Schema.isGreaterThan(0)))),
  limit_tokens: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
  ),
  prefill_token_weight: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
  ),
  reminder_at_context_start: Schema.optionalKey(Schema.Boolean),
  reminder_at_remaining_tokens: Schema.optionalKey(
    Schema.Array(Schema.Number.pipe(Schema.check(Schema.isInt()))),
  ),
  sampling_token_weight: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
  ),
});
export const RolloutTraceToml = Schema.Struct({
  max_bytes: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  max_payload_bytes: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
});
export const RuntimeAgentInstancesConfigToml = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  mode: Schema.optionalKey(Schema.suspend(() => RuntimeAuthMode)),
});
export const RuntimeAuthMode = Schema.Union([
  Schema.Literal("dual_header"),
  Schema.Literal("assertion_only"),
]);
export const SandboxMode = Schema.Union([
  Schema.Literal("read-only"),
  Schema.Literal("workspace-write"),
  Schema.Literal("danger-full-access"),
]);
export const SandboxWorkspaceWrite = Schema.Struct({
  exclude_slash_tmp: Schema.optionalKey(Schema.Boolean),
  exclude_tmpdir_env_var: Schema.optionalKey(Schema.Boolean),
  network_access: Schema.optionalKey(Schema.Boolean),
  writable_roots: Schema.optionalKey(Schema.Array(AbsolutePathBuf)),
});
export const SendMessageToUserAsyncConfigToml = Schema.Struct({
  direct_only: Schema.optionalKey(Schema.Boolean),
  root_agent: Schema.optionalKey(Schema.Boolean),
  subagents: Schema.optionalKey(Schema.Boolean),
});
export const SessionPickerViewMode = Schema.Union([
  Schema.Literal("comfortable"),
  Schema.Literal("dense"),
]);
export const ShellEnvironmentPolicyFilter = Schema.Union([
  Schema.Literal("include"),
  Schema.Literal("exclude"),
]);
export const ShellEnvironmentPolicyInherit = Schema.Union([
  Schema.Literal("core"),
  Schema.Literal("all"),
  Schema.Literal("none"),
]);
export const ShellEnvironmentPolicyToml = Schema.Struct({
  exclude: Schema.optionalKey(Schema.Array(Schema.String)),
  experimental_use_profile: Schema.optionalKey(Schema.Boolean),
  filters: Schema.optionalKey(Schema.Record(Schema.String, ShellEnvironmentPolicyFilter)),
  ignore_default_excludes: Schema.optionalKey(Schema.Boolean),
  include_only: Schema.optionalKey(Schema.Array(Schema.String)),
  inherit: Schema.optionalKey(ShellEnvironmentPolicyInherit),
  set: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
}).pipe(
  Schema.check(
    Schema.makeFilter(
      (value) => !(Object.hasOwn(value, "exclude") && Object.hasOwn(value, "filters")),
    ),
    Schema.makeFilter(
      (value) => !(Object.hasOwn(value, "filters") && Object.hasOwn(value, "include_only")),
    ),
  ),
);
export const SkillConfig = Schema.Struct({
  enabled: Schema.Boolean,
  name: Schema.optionalKey(Schema.String),
  path: Schema.optionalKey(AbsolutePathBuf),
});
export const SkillsConfig = Schema.Struct({
  bundled: Schema.optionalKey(BundledSkillsConfig),
  config: Schema.optionalKey(Schema.Array(SkillConfig)),
  include_instructions: Schema.optionalKey(Schema.Boolean),
  max_context_tokens: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
  ),
});
export const SleepToolConfigToml = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  mode: Schema.optionalKey(Schema.suspend(() => SleepToolMode)),
});
export const SleepToolMode = Schema.Union([
  Schema.Literal("model_driven"),
  Schema.Literal("always_on"),
]);
export const StatusLineProviderId = Schema.Struct({
  server: Schema.String,
  tool: Schema.String,
});
export const StatusLineSelection = Schema.Union([BuiltinStatusLine, StatusLineProviderId]);
export const ThreadStoreToml = Schema.StructWithRest(
  Schema.Struct({ type: Schema.Literal("local") }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);
export const TokenBudgetConfigToml = Schema.Struct({
  auto_compact_fallback_buffer_tokens: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
  ),
  auto_compact_fallback_prompt: Schema.optionalKey(
    Schema.String.pipe(Schema.check(Schema.isMaxLength(2e3))),
  ),
  context_window_as_tool_output: Schema.optionalKey(Schema.Boolean),
  enabled: Schema.optionalKey(Schema.Boolean),
  guidance_message: Schema.optionalKey(Schema.String.pipe(Schema.check(Schema.isMaxLength(2e3)))),
  reminder_message_template: Schema.optionalKey(
    Schema.String.pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(2e3))),
  ),
  reminder_threshold_tokens: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
  ),
  use_history_notes_extension: Schema.optionalKey(Schema.Boolean),
});
export const ToolExposureSurface = Schema.Union([
  Schema.Literal("code_mode"),
  Schema.Literal("deferred"),
  Schema.Literal("direct"),
]);
export const ToolRegistryConfigToml = Schema.Struct({
  error_on_tool_collisions: Schema.optionalKey(Schema.Boolean),
  turn_metadata_includes_tool_info: Schema.optionalKey(Schema.Boolean),
});
export const ToolResultLogConfig = Schema.StructWithRest(
  Schema.Struct({
    max_bytes: Schema.optionalKey(
      Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
    ),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);
export const ToolSuggestConfig = Schema.Struct({
  disabled_tools: Schema.optionalKey(Schema.Array(Schema.suspend(() => ToolSuggestDisabledTool))),
  discoverables: Schema.optionalKey(Schema.Array(Schema.suspend(() => ToolSuggestDiscoverable))),
});
export const ToolSuggestDisabledTool = Schema.Struct({
  id: Schema.String,
  type: Schema.suspend(() => ToolSuggestDiscoverableType),
});
export const ToolSuggestDiscoverable = Schema.Struct({
  id: Schema.String,
  type: Schema.suspend(() => ToolSuggestDiscoverableType),
});
export const ToolSuggestDiscoverableType = Schema.Union([
  Schema.Literal("connector"),
  Schema.Literal("plugin"),
]);
export const ToolsToml = Schema.Struct({
  experimental_request_user_input: Schema.optionalKey(ExperimentalRequestUserInput),
  update_plan: Schema.optionalKey(Schema.suspend(() => UpdatePlanToolConfig)),
  web_search: Schema.optionalKey(Schema.suspend(() => WebSearchToolConfig)),
});
export const TranscriptFormat = Schema.Union([Schema.Literal("line"), Schema.Literal("json")]);
export const TrustLevel = Schema.Union([Schema.Literal("trusted"), Schema.Literal("untrusted")]);
export const Tui = Schema.Struct({
  agents_overview_grouping: Schema.optionalKey(AgentsOverviewGrouping),
  alternate_screen: Schema.optionalKey(AltScreenMode),
  animations: Schema.optionalKey(Schema.Boolean),
  auto_recap: Schema.optionalKey(Schema.Boolean),
  collapse_turn_details: Schema.optionalKey(Schema.Boolean),
  copy_on_select: Schema.optionalKey(CopyOnSelect),
  copy_on_select_clear_selection: Schema.optionalKey(Schema.Boolean),
  default_cloud_environments: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.String)),
  ),
  default_hosts: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.String)),
  ),
  disable_paste_burst: Schema.optionalKey(Schema.Boolean),
  effects: Schema.optionalKey(Schema.suspend(() => TuiEffects)),
  fullscreen_transcript: Schema.optionalKey(Schema.Boolean),
  keymap: Schema.optionalKey(Schema.suspend(() => TuiKeymap)),
  max_conversation_width: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(20),
        Schema.isLessThanOrEqualTo(65_535),
      ),
    ),
  ),
  model_availability_nux: Schema.optionalKey(ModelAvailabilityNuxConfig),
  mouse_scroll_speed: Schema.optionalKey(Schema.Number.pipe(Schema.check(Schema.isGreaterThan(0)))),
  notification_condition: Schema.optionalKey(NotificationCondition),
  notification_method: Schema.optionalKey(NotificationMethod),
  notifications: Schema.optionalKey(Notifications),
  pet: Schema.optionalKey(Schema.String),
  pet_anchor: Schema.optionalKey(Schema.suspend(() => TuiPetAnchor)),
  presets: Schema.optionalKey(Schema.Record(Schema.String, Preset)),
  question_esc_back: Schema.optionalKey(Schema.Boolean),
  raw_output_mode: Schema.optionalKey(Schema.Boolean),
  rendering: Schema.optionalKey(Schema.suspend(() => TuiRendering)),
  resume_cwd: Schema.optionalKey(ResumeCwdMode),
  right_click_paste: Schema.optionalKey(RightClickPaste),
  screen_reader_detection_done: Schema.optionalKey(Schema.Boolean),
  session_picker_view: Schema.optionalKey(SessionPickerViewMode),
  show_server_version_notice: Schema.optionalKey(Schema.Boolean),
  show_tooltips: Schema.optionalKey(Schema.Boolean),
  sidebar_width_percent: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(1),
        Schema.isLessThanOrEqualTo(99),
      ),
    ),
  ),
  status_line: Schema.optionalKey(Schema.Array(Schema.String)),
  status_line_provider: Schema.optionalKey(StatusLineSelection),
  status_line_use_colors: Schema.optionalKey(Schema.Boolean),
  terminal_resize_reflow_max_rows: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  terminal_title: Schema.optionalKey(Schema.Array(Schema.String)),
  theme: Schema.optionalKey(Schema.String),
  vim_mode_default: Schema.optionalKey(Schema.Boolean),
});
export const TuiAgentsKeymap = Schema.Struct({
  archive: Schema.optionalKey(KeybindingsSpec),
  delete: Schema.optionalKey(KeybindingsSpec),
  fork: Schema.optionalKey(KeybindingsSpec),
  hide: Schema.optionalKey(KeybindingsSpec),
  new_task: Schema.optionalKey(KeybindingsSpec),
  new_worktree: Schema.optionalKey(KeybindingsSpec),
  next_group: Schema.optionalKey(KeybindingsSpec),
  previous_group: Schema.optionalKey(KeybindingsSpec),
  rename: Schema.optionalKey(KeybindingsSpec),
  resume: Schema.optionalKey(KeybindingsSpec),
  search: Schema.optionalKey(KeybindingsSpec),
  stop: Schema.optionalKey(KeybindingsSpec),
  toggle_grouping: Schema.optionalKey(KeybindingsSpec),
  toggle_pin: Schema.optionalKey(KeybindingsSpec),
});
export const TuiApprovalKeymap = Schema.Struct({
  approve: Schema.optionalKey(KeybindingsSpec),
  approve_for_prefix: Schema.optionalKey(KeybindingsSpec),
  approve_for_session: Schema.optionalKey(KeybindingsSpec),
  cancel: Schema.optionalKey(KeybindingsSpec),
  decline: Schema.optionalKey(KeybindingsSpec),
  deny: Schema.optionalKey(KeybindingsSpec),
  open_fullscreen: Schema.optionalKey(KeybindingsSpec),
  open_thread: Schema.optionalKey(KeybindingsSpec),
});
export const TuiChatKeymap = Schema.Struct({
  decrease_reasoning_effort: Schema.optionalKey(KeybindingsSpec),
  edit_queued_message: Schema.optionalKey(KeybindingsSpec),
  increase_reasoning_effort: Schema.optionalKey(KeybindingsSpec),
  interrupt_turn: Schema.optionalKey(KeybindingsSpec),
  next_permission_mode: Schema.optionalKey(KeybindingsSpec),
  open_presets: Schema.optionalKey(KeybindingsSpec),
  previous_permission_mode: Schema.optionalKey(KeybindingsSpec),
  prompt_stack_back: Schema.optionalKey(KeybindingsSpec),
  scroll_down: Schema.optionalKey(KeybindingsSpec),
  scroll_up: Schema.optionalKey(KeybindingsSpec),
  skip_question: Schema.optionalKey(KeybindingsSpec),
  toggle_voice: Schema.optionalKey(KeybindingsSpec),
  toggle_voice_mute: Schema.optionalKey(KeybindingsSpec),
});
export const TuiComposerKeymap = Schema.Struct({
  history_search_next: Schema.optionalKey(KeybindingsSpec),
  history_search_previous: Schema.optionalKey(KeybindingsSpec),
  queue: Schema.optionalKey(KeybindingsSpec),
  redo: Schema.optionalKey(KeybindingsSpec),
  submit: Schema.optionalKey(KeybindingsSpec),
  toggle_shortcuts: Schema.optionalKey(KeybindingsSpec),
  undo: Schema.optionalKey(KeybindingsSpec),
});
export const TuiEditorKeymap = Schema.Struct({
  delete_backward: Schema.optionalKey(KeybindingsSpec),
  delete_backward_word: Schema.optionalKey(KeybindingsSpec),
  delete_forward: Schema.optionalKey(KeybindingsSpec),
  delete_forward_word: Schema.optionalKey(KeybindingsSpec),
  insert_newline: Schema.optionalKey(KeybindingsSpec),
  kill_line_end: Schema.optionalKey(KeybindingsSpec),
  kill_line_start: Schema.optionalKey(KeybindingsSpec),
  kill_whole_line: Schema.optionalKey(KeybindingsSpec),
  move_down: Schema.optionalKey(KeybindingsSpec),
  move_left: Schema.optionalKey(KeybindingsSpec),
  move_line_end: Schema.optionalKey(KeybindingsSpec),
  move_line_start: Schema.optionalKey(KeybindingsSpec),
  move_right: Schema.optionalKey(KeybindingsSpec),
  move_up: Schema.optionalKey(KeybindingsSpec),
  move_word_left: Schema.optionalKey(KeybindingsSpec),
  move_word_right: Schema.optionalKey(KeybindingsSpec),
  yank: Schema.optionalKey(KeybindingsSpec),
});
export const TuiEffects = Schema.Struct({
  effort: Schema.optionalKey(Schema.Boolean),
  progress: Schema.optionalKey(Schema.Boolean),
  shimmer: Schema.optionalKey(Schema.Boolean),
  starfield: Schema.optionalKey(Schema.Boolean),
  title: Schema.optionalKey(Schema.Boolean),
  welcome: Schema.optionalKey(Schema.Boolean),
});
export const TuiGlobalKeymap = Schema.Struct({
  change_host: Schema.optionalKey(KeybindingsSpec),
  choose_cloud_environment: Schema.optionalKey(KeybindingsSpec),
  clear_terminal: Schema.optionalKey(KeybindingsSpec),
  close_sidebar_tab: Schema.optionalKey(KeybindingsSpec),
  copy: Schema.optionalKey(KeybindingsSpec),
  equalize_pane_widths: Schema.optionalKey(KeybindingsSpec),
  find_transcript: Schema.optionalKey(KeybindingsSpec),
  focus_activity: Schema.optionalKey(KeybindingsSpec),
  focus_main_composer: Schema.optionalKey(KeybindingsSpec),
  focus_pane_left: Schema.optionalKey(KeybindingsSpec),
  focus_pane_right: Schema.optionalKey(KeybindingsSpec),
  focus_sidebar_content: Schema.optionalKey(KeybindingsSpec),
  focus_sidebar_tabs: Schema.optionalKey(KeybindingsSpec),
  hide_pane: Schema.optionalKey(KeybindingsSpec),
  leader: Schema.optionalKey(KeybindingsSpec),
  maximize_pane_width: Schema.optionalKey(KeybindingsSpec),
  minimize_pane_width: Schema.optionalKey(KeybindingsSpec),
  move_divider_left: Schema.optionalKey(KeybindingsSpec),
  move_divider_right: Schema.optionalKey(KeybindingsSpec),
  open_agents: Schema.optionalKey(KeybindingsSpec),
  open_external_editor: Schema.optionalKey(KeybindingsSpec),
  open_transcript: Schema.optionalKey(KeybindingsSpec),
  queue: Schema.optionalKey(KeybindingsSpec),
  resize_panes: Schema.optionalKey(KeybindingsSpec),
  select_transcript: Schema.optionalKey(KeybindingsSpec),
  sidebar_down: Schema.optionalKey(KeybindingsSpec),
  sidebar_up: Schema.optionalKey(KeybindingsSpec),
  submit: Schema.optionalKey(KeybindingsSpec),
  toggle_fast_mode: Schema.optionalKey(KeybindingsSpec),
  toggle_pane_zoom: Schema.optionalKey(KeybindingsSpec),
  toggle_raw_output: Schema.optionalKey(KeybindingsSpec),
  toggle_shortcuts: Schema.optionalKey(KeybindingsSpec),
  toggle_side_conversation: Schema.optionalKey(KeybindingsSpec),
  toggle_vim_mode: Schema.optionalKey(KeybindingsSpec),
});
export const TuiKeymap = Schema.Struct({
  agents: Schema.optionalKey(TuiAgentsKeymap),
  approval: Schema.optionalKey(TuiApprovalKeymap),
  chat: Schema.optionalKey(TuiChatKeymap),
  composer: Schema.optionalKey(TuiComposerKeymap),
  editor: Schema.optionalKey(TuiEditorKeymap),
  global: Schema.optionalKey(TuiGlobalKeymap),
  list: Schema.optionalKey(Schema.suspend(() => TuiListKeymap)),
  pager: Schema.optionalKey(Schema.suspend(() => TuiPagerKeymap)),
  vim_normal: Schema.optionalKey(Schema.suspend(() => TuiVimNormalKeymap)),
  vim_operator: Schema.optionalKey(Schema.suspend(() => TuiVimOperatorKeymap)),
  vim_search: Schema.optionalKey(Schema.suspend(() => TuiVimSearchKeymap)),
  vim_text_object: Schema.optionalKey(Schema.suspend(() => TuiVimTextObjectKeymap)),
});
export const TuiListKeymap = Schema.Struct({
  accept: Schema.optionalKey(KeybindingsSpec),
  cancel: Schema.optionalKey(KeybindingsSpec),
  jump_bottom: Schema.optionalKey(KeybindingsSpec),
  jump_top: Schema.optionalKey(KeybindingsSpec),
  move_down: Schema.optionalKey(KeybindingsSpec),
  move_left: Schema.optionalKey(KeybindingsSpec),
  move_right: Schema.optionalKey(KeybindingsSpec),
  move_up: Schema.optionalKey(KeybindingsSpec),
  page_down: Schema.optionalKey(KeybindingsSpec),
  page_up: Schema.optionalKey(KeybindingsSpec),
});
export const TuiPagerKeymap = Schema.Struct({
  close: Schema.optionalKey(KeybindingsSpec),
  close_transcript: Schema.optionalKey(KeybindingsSpec),
  find: Schema.optionalKey(KeybindingsSpec),
  half_page_down: Schema.optionalKey(KeybindingsSpec),
  half_page_up: Schema.optionalKey(KeybindingsSpec),
  jump_bottom: Schema.optionalKey(KeybindingsSpec),
  jump_top: Schema.optionalKey(KeybindingsSpec),
  mark_markdown: Schema.optionalKey(KeybindingsSpec),
  page_down: Schema.optionalKey(KeybindingsSpec),
  page_up: Schema.optionalKey(KeybindingsSpec),
  scroll_down: Schema.optionalKey(KeybindingsSpec),
  scroll_up: Schema.optionalKey(KeybindingsSpec),
});
export const TuiPetAnchor = Schema.Union([
  Schema.Literal("composer"),
  Schema.Literal("screen-bottom"),
]);
export const TuiRendering = Schema.Struct({
  lists: Schema.optionalKey(Schema.Boolean),
  math: Schema.optionalKey(Schema.Boolean),
  mermaid: Schema.optionalKey(Schema.Boolean),
  tables: Schema.optionalKey(Schema.Boolean),
});
export const TuiVimNormalKeymap = Schema.Struct({
  append_after_cursor: Schema.optionalKey(KeybindingsSpec),
  append_line_end: Schema.optionalKey(KeybindingsSpec),
  cancel_operator: Schema.optionalKey(KeybindingsSpec),
  change_to_line_end: Schema.optionalKey(KeybindingsSpec),
  delete_char: Schema.optionalKey(KeybindingsSpec),
  delete_to_line_end: Schema.optionalKey(KeybindingsSpec),
  enter_insert: Schema.optionalKey(KeybindingsSpec),
  enter_replace_mode: Schema.optionalKey(KeybindingsSpec),
  find_backward: Schema.optionalKey(KeybindingsSpec),
  find_forward: Schema.optionalKey(KeybindingsSpec),
  insert_line_start: Schema.optionalKey(KeybindingsSpec),
  jump_bottom: Schema.optionalKey(KeybindingsSpec),
  jump_top: Schema.optionalKey(KeybindingsSpec),
  move_down: Schema.optionalKey(KeybindingsSpec),
  move_left: Schema.optionalKey(KeybindingsSpec),
  move_line_end: Schema.optionalKey(KeybindingsSpec),
  move_line_start: Schema.optionalKey(KeybindingsSpec),
  move_right: Schema.optionalKey(KeybindingsSpec),
  move_up: Schema.optionalKey(KeybindingsSpec),
  move_word_backward: Schema.optionalKey(KeybindingsSpec),
  move_word_end: Schema.optionalKey(KeybindingsSpec),
  move_word_forward: Schema.optionalKey(KeybindingsSpec),
  open_line_above: Schema.optionalKey(KeybindingsSpec),
  open_line_below: Schema.optionalKey(KeybindingsSpec),
  paste_after: Schema.optionalKey(KeybindingsSpec),
  redo: Schema.optionalKey(KeybindingsSpec),
  repeat_last_change: Schema.optionalKey(KeybindingsSpec),
  replace_char: Schema.optionalKey(KeybindingsSpec),
  start_change_operator: Schema.optionalKey(KeybindingsSpec),
  start_delete_operator: Schema.optionalKey(KeybindingsSpec),
  start_yank_operator: Schema.optionalKey(KeybindingsSpec),
  substitute_char: Schema.optionalKey(KeybindingsSpec),
  till_backward: Schema.optionalKey(KeybindingsSpec),
  till_forward: Schema.optionalKey(KeybindingsSpec),
  undo: Schema.optionalKey(KeybindingsSpec),
  yank_line: Schema.optionalKey(KeybindingsSpec),
});
export const TuiVimOperatorKeymap = Schema.Struct({
  cancel: Schema.optionalKey(KeybindingsSpec),
  delete_line: Schema.optionalKey(KeybindingsSpec),
  motion_down: Schema.optionalKey(KeybindingsSpec),
  motion_find_backward: Schema.optionalKey(KeybindingsSpec),
  motion_find_forward: Schema.optionalKey(KeybindingsSpec),
  motion_jump_bottom: Schema.optionalKey(KeybindingsSpec),
  motion_jump_top: Schema.optionalKey(KeybindingsSpec),
  motion_left: Schema.optionalKey(KeybindingsSpec),
  motion_line_end: Schema.optionalKey(KeybindingsSpec),
  motion_line_start: Schema.optionalKey(KeybindingsSpec),
  motion_right: Schema.optionalKey(KeybindingsSpec),
  motion_till_backward: Schema.optionalKey(KeybindingsSpec),
  motion_till_forward: Schema.optionalKey(KeybindingsSpec),
  motion_up: Schema.optionalKey(KeybindingsSpec),
  motion_word_backward: Schema.optionalKey(KeybindingsSpec),
  motion_word_end: Schema.optionalKey(KeybindingsSpec),
  motion_word_forward: Schema.optionalKey(KeybindingsSpec),
  select_around_text_object: Schema.optionalKey(KeybindingsSpec),
  select_inner_text_object: Schema.optionalKey(KeybindingsSpec),
  yank_line: Schema.optionalKey(KeybindingsSpec),
});
export const TuiVimSearchKeymap = Schema.Struct({
  backward: Schema.optionalKey(KeybindingsSpec),
  forward: Schema.optionalKey(KeybindingsSpec),
  next: Schema.optionalKey(KeybindingsSpec),
  previous: Schema.optionalKey(KeybindingsSpec),
});
export const TuiVimTextObjectKeymap = Schema.Struct({
  backtick: Schema.optionalKey(KeybindingsSpec),
  big_word: Schema.optionalKey(KeybindingsSpec),
  braces: Schema.optionalKey(KeybindingsSpec),
  brackets: Schema.optionalKey(KeybindingsSpec),
  cancel: Schema.optionalKey(KeybindingsSpec),
  double_quote: Schema.optionalKey(KeybindingsSpec),
  parentheses: Schema.optionalKey(KeybindingsSpec),
  single_quote: Schema.optionalKey(KeybindingsSpec),
  word: Schema.optionalKey(KeybindingsSpec),
});
export const UpdatePlanToolConfig = Schema.Struct({ enabled: Schema.optionalKey(Schema.Boolean) });
export const UriBasedFileOpener = Schema.Union([
  Schema.Union([
    Schema.Literal("vscode"),
    Schema.Literal("vscode-insiders"),
    Schema.Literal("windsurf"),
    Schema.Literal("cursor"),
  ]),
  Schema.Literal("none"),
]);
export const Verbosity = Schema.Union([
  Schema.Literal("low"),
  Schema.Literal("medium"),
  Schema.Literal("high"),
]);
export const WebSearchContextSize = Schema.Union([
  Schema.Literal("low"),
  Schema.Literal("medium"),
  Schema.Literal("high"),
]);
export const WebSearchLocation = Schema.Struct({
  city: Schema.optionalKey(Schema.String),
  country: Schema.optionalKey(Schema.String),
  region: Schema.optionalKey(Schema.String),
  timezone: Schema.optionalKey(Schema.String),
});
export const WebSearchMode = Schema.Union([
  Schema.Literal("disabled"),
  Schema.Literal("cached"),
  Schema.Literal("indexed"),
  Schema.Literal("live"),
]);
export const WebSearchToolConfig = Schema.Struct({
  allowed_domains: Schema.optionalKey(Schema.Array(Schema.String)),
  context_size: Schema.optionalKey(WebSearchContextSize),
  location: Schema.optionalKey(WebSearchLocation),
});
export const WindowsSandboxModeToml = Schema.Union([
  Schema.Literal("elevated"),
  Schema.Literal("unelevated"),
  Schema.Literal("mxc"),
]);
export const WindowsToml = Schema.Struct({
  allow_mxc: Schema.optionalKey(Schema.Boolean),
  sandbox: Schema.optionalKey(WindowsSandboxModeToml),
});
export const WireApi = Schema.Literal("responses");
export const WorkspaceRootsToml = Schema.Record(Schema.String, Schema.Unknown);
export const CodexConfigSchema = Schema.Struct({
  agents: Schema.optionalKey(AgentsToml),
  allow_login_shell: Schema.optionalKey(Schema.Boolean),
  allow_symlinked_codex_home: Schema.optionalKey(Schema.Boolean),
  analytics: Schema.optionalKey(AnalyticsConfigToml),
  approval_policy: Schema.optionalKey(AskForApproval),
  approvals_reviewer: Schema.optionalKey(ApprovalsReviewer),
  apps: Schema.optionalKey(AppsConfigToml),
  apps_mcp_product_sku: Schema.optionalKey(Schema.String),
  audio: Schema.optionalKey(RealtimeAudioToml),
  auto_review: Schema.optionalKey(AutoReviewToml),
  background_terminal_max_timeout: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  browser_use: Schema.optionalKey(BrowserUseConfigToml),
  chatgpt_base_url: Schema.optionalKey(Schema.String),
  check_for_update_on_startup: Schema.optionalKey(Schema.Boolean),
  cli_auth_credentials_store: Schema.optionalKey(AuthCredentialsStoreMode),
  cloud: Schema.optionalKey(CloudToml),
  code_mode: Schema.optionalKey(CodeModeToml),
  compact_prompt: Schema.optionalKey(Schema.String),
  computer_use: Schema.optionalKey(ComputerUseConfigToml),
  daybreak: Schema.optionalKey(Schema.Boolean),
  default_permissions: Schema.optionalKey(Schema.String),
  desktop: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  developer_instructions: Schema.optionalKey(Schema.String),
  disable_paste_burst: Schema.optionalKey(Schema.Boolean),
  experimental_compact_prompt_file: Schema.optionalKey(AbsolutePathBuf),
  experimental_realtime_start_instructions: Schema.optionalKey(Schema.String),
  experimental_realtime_webrtc_call_base_url: Schema.optionalKey(Schema.String),
  experimental_realtime_ws_backend_prompt: Schema.optionalKey(Schema.String),
  experimental_realtime_ws_base_url: Schema.optionalKey(Schema.String),
  experimental_realtime_ws_model: Schema.optionalKey(Schema.String),
  experimental_realtime_ws_startup_context: Schema.optionalKey(Schema.String),
  experimental_thread_store: Schema.optionalKey(ThreadStoreToml),
  experimental_use_unified_exec_tool: Schema.optionalKey(Schema.Boolean),
  features: Schema.optionalKey(
    Schema.Struct({
      agent_message_board: Schema.optionalKey(Schema.Boolean),
      agent_message_board_mcp: Schema.optionalKey(Schema.Boolean),
      analytics_plan_history: Schema.optionalKey(Schema.Boolean),
      api_key_cyber_access_programs: Schema.optionalKey(Schema.Boolean),
      api_key_model_discovery: Schema.optionalKey(Schema.Boolean),
      app_server_websocket_compression: Schema.optionalKey(Schema.Boolean),
      apply_patch_freeform: Schema.optionalKey(Schema.Boolean),
      apply_patch_preserve_line_endings: Schema.optionalKey(Schema.Boolean),
      apply_patch_streaming_events: Schema.optionalKey(Schema.Boolean),
      apps: Schema.optionalKey(Schema.Boolean),
      apps_early_resource_discovery: Schema.optionalKey(Schema.Boolean),
      apps_mcp_path_override: Schema.optionalKey(
        Schema.Union([
          Schema.Boolean,
          Schema.Struct({
            enabled: Schema.optionalKey(Schema.Boolean),
            path: Schema.optionalKey(Schema.String),
          }),
        ]),
      ),
      async_compaction: Schema.optionalKey(FeatureTomlForAsyncCompactionConfigToml),
      async_compaction_root_only: Schema.optionalKey(Schema.Boolean),
      auth_elicitation: Schema.optionalKey(Schema.Boolean),
      background_paginated_rollout_migration: Schema.optionalKey(Schema.Boolean),
      bedrock_setup_wizard: Schema.optionalKey(Schema.Boolean),
      browser_annotation_api: Schema.optionalKey(Schema.Boolean),
      browser_use: Schema.optionalKey(Schema.Boolean),
      browser_use_external: Schema.optionalKey(Schema.Boolean),
      browser_use_full_cdp_access: Schema.optionalKey(Schema.Boolean),
      catalog_apps_instructions: Schema.optionalKey(Schema.Boolean),
      chronicle: Schema.optionalKey(Schema.Boolean),
      cli_daybreak: Schema.optionalKey(Schema.Boolean),
      cli_resume_account_check: Schema.optionalKey(Schema.Boolean),
      code_mode: Schema.optionalKey(FeatureTomlForCodeModeConfigToml),
      code_mode_all_tools_schema: Schema.optionalKey(Schema.Boolean),
      code_mode_buffered_exec: Schema.optionalKey(Schema.Boolean),
      code_mode_host: Schema.optionalKey(FeatureTomlForCodeModeHostConfigToml),
      code_mode_host_grpc: Schema.optionalKey(Schema.Boolean),
      code_mode_host_output_truncation: Schema.optionalKey(Schema.Boolean),
      code_mode_interrupt: Schema.optionalKey(Schema.Boolean),
      code_mode_mcp_result_dedup: Schema.optionalKey(Schema.Boolean),
      code_mode_only: Schema.optionalKey(Schema.Boolean),
      code_mode_only_strict_3p_tools: Schema.optionalKey(Schema.Boolean),
      code_mode_prewarm: Schema.optionalKey(Schema.Boolean),
      code_mode_schema_composition: Schema.optionalKey(Schema.Boolean),
      code_mode_tool_description_first: Schema.optionalKey(Schema.Boolean),
      code_mode_tool_search: Schema.optionalKey(Schema.Boolean),
      codex_apps_mcp_2026_07_28: Schema.optionalKey(Schema.Boolean),
      codex_git_commit: Schema.optionalKey(Schema.Boolean),
      codex_hooks: Schema.optionalKey(Schema.Boolean),
      collab: Schema.optionalKey(Schema.Boolean),
      collaboration_modes: Schema.optionalKey(Schema.Boolean),
      command_sessions_world_state: Schema.optionalKey(Schema.Boolean),
      compact_filesystem_context: Schema.optionalKey(Schema.Boolean),
      compaction_image_budget: Schema.optionalKey(Schema.Boolean),
      compress_skill_paths: Schema.optionalKey(Schema.Boolean),
      computer_use: Schema.optionalKey(Schema.Boolean),
      concurrent_reasoning_summaries: Schema.optionalKey(Schema.Boolean),
      config_tools: Schema.optionalKey(Schema.Boolean),
      connector_tool_result_passthrough: Schema.optionalKey(Schema.Boolean),
      connectors: Schema.optionalKey(Schema.Boolean),
      content_item_kinds: Schema.optionalKey(Schema.Boolean),
      context_management: Schema.optionalKey(FeatureTomlForContextManagementConfigToml),
      credential_masking: Schema.optionalKey(Schema.Boolean),
      critical_path_timing: Schema.optionalKey(Schema.Boolean),
      current_time_reminder: Schema.optionalKey(FeatureTomlForCurrentTimeReminderConfigToml),
      cwd_relative_turn_diffs: Schema.optionalKey(Schema.Boolean),
      daemon_auto_start: Schema.optionalKey(Schema.Boolean),
      daemon_updates: Schema.optionalKey(Schema.Boolean),
      daybreak_program_propagation: Schema.optionalKey(Schema.Boolean),
      default_mode_request_user_input: Schema.optionalKey(Schema.Boolean),
      defer_environment_context: Schema.optionalKey(Schema.Boolean),
      defer_goal_tools: Schema.optionalKey(Schema.Boolean),
      defer_image_generation: Schema.optionalKey(Schema.Boolean),
      defer_mailbox_preemption: Schema.optionalKey(Schema.Boolean),
      deferred_executor: Schema.optionalKey(Schema.Boolean),
      deferred_tool_world_state: Schema.optionalKey(Schema.Boolean),
      elevated_windows_sandbox: Schema.optionalKey(Schema.Boolean),
      enable_experimental_windows_sandbox: Schema.optionalKey(Schema.Boolean),
      enable_fanout: Schema.optionalKey(Schema.Boolean),
      enable_mcp_apps: Schema.optionalKey(Schema.Boolean),
      enable_request_compression: Schema.optionalKey(Schema.Boolean),
      exec_permission_approvals: Schema.optionalKey(Schema.Boolean),
      executed_tool_call_metadata: Schema.optionalKey(Schema.Boolean),
      executor_capability_discovery: Schema.optionalKey(Schema.Boolean),
      executor_capability_discovery_v2: Schema.optionalKey(Schema.Boolean),
      experimental_use_unified_exec_tool: Schema.optionalKey(Schema.Boolean),
      experimental_windows_sandbox: Schema.optionalKey(Schema.Boolean),
      external_agent_memory_import: Schema.optionalKey(Schema.Boolean),
      external_migration: Schema.optionalKey(Schema.Boolean),
      fast_mode: Schema.optionalKey(Schema.Boolean),
      file_backed_tool_audio: Schema.optionalKey(Schema.Boolean),
      gateway_setup_wizard: Schema.optionalKey(Schema.Boolean),
      gcp_setup_wizard: Schema.optionalKey(Schema.Boolean),
      goals: Schema.optionalKey(Schema.Boolean),
      guardian_approval: Schema.optionalKey(Schema.Boolean),
      guardian_conversation_history_tools: Schema.optionalKey(Schema.Boolean),
      guardian_denial_reconsideration: Schema.optionalKey(Schema.Boolean),
      guardian_enhanced_node_repl_transcripts: Schema.optionalKey(Schema.Boolean),
      guardian_ext: Schema.optionalKey(Schema.Boolean),
      guardian_include_additional_context: Schema.optionalKey(Schema.Boolean),
      guardian_native_action_framing: Schema.optionalKey(Schema.Boolean),
      guardian_native_multi_agent_history: Schema.optionalKey(Schema.Boolean),
      guardian_nested_approval_context: Schema.optionalKey(Schema.Boolean),
      guardian_node_repl_transcript_images: Schema.optionalKey(Schema.Boolean),
      guardian_recorded_items: Schema.optionalKey(Schema.Boolean),
      guardian_reuse_parent_compaction: Schema.optionalKey(Schema.Boolean),
      guardian_root_handoff_context: Schema.optionalKey(Schema.Boolean),
      guardian_trust_orchestrator_connectors: Schema.optionalKey(Schema.Boolean),
      guardianv2: Schema.optionalKey(FeatureTomlForGuardianV2ConfigToml),
      guardianv2_decisions_comparison: Schema.optionalKey(Schema.Boolean),
      guardianv3: Schema.optionalKey(FeatureTomlForGuardianV3ConfigToml),
      hooks: Schema.optionalKey(Schema.Boolean),
      image_detail_original: Schema.optionalKey(Schema.Boolean),
      image_generation: Schema.optionalKey(Schema.Boolean),
      image_generation_animation: Schema.optionalKey(Schema.Boolean),
      image_resize_notice: Schema.optionalKey(Schema.Boolean),
      imagegenext: Schema.optionalKey(Schema.Boolean),
      in_app_browser: Schema.optionalKey(Schema.Boolean),
      in_app_chat: Schema.optionalKey(Schema.Boolean),
      in_app_dictation: Schema.optionalKey(Schema.Boolean),
      in_app_local_automation: Schema.optionalKey(Schema.Boolean),
      in_app_updates: Schema.optionalKey(Schema.Boolean),
      in_app_voice: Schema.optionalKey(Schema.Boolean),
      incremental_exec_tools: Schema.optionalKey(Schema.Boolean),
      incremental_tools: Schema.optionalKey(Schema.Boolean),
      incremental_tools_legacy: Schema.optionalKey(Schema.Boolean),
      incremental_tools_legacy_gcp: Schema.optionalKey(Schema.Boolean),
      instant_interrupt: Schema.optionalKey(Schema.Boolean),
      interrupt_on_cancel: Schema.optionalKey(Schema.Boolean),
      item_ids: Schema.optionalKey(Schema.Boolean),
      js_repl: Schema.optionalKey(Schema.Boolean),
      js_repl_tools_only: Schema.optionalKey(Schema.Boolean),
      local_thread_store_compression: Schema.optionalKey(Schema.Boolean),
      local_thread_store_shared_compression: Schema.optionalKey(Schema.Boolean),
      login_shell_package_path: Schema.optionalKey(Schema.Boolean),
      mcp_2026_07_28: Schema.optionalKey(Schema.Boolean),
      mcp_connection_sharing: Schema.optionalKey(Schema.Boolean),
      mcp_lazy_stdio_startup: Schema.optionalKey(Schema.Boolean),
      mcp_oauth_refresh_coordination: Schema.optionalKey(Schema.Boolean),
      mcp_refresh_reason_telemetry: Schema.optionalKey(Schema.Boolean),
      mcp_shared_repl_cwd: Schema.optionalKey(Schema.Boolean),
      mcp_tool_list_changed: Schema.optionalKey(Schema.Boolean),
      memories: Schema.optionalKey(Schema.Boolean),
      memory_tool: Schema.optionalKey(Schema.Boolean),
      mentions_v2: Schema.optionalKey(Schema.Boolean),
      model_catalog_in_context: Schema.optionalKey(Schema.Boolean),
      multi_agent: Schema.optionalKey(Schema.Boolean),
      multi_agent_mode: Schema.optionalKey(Schema.Boolean),
      multi_agent_v2: Schema.optionalKey(FeatureTomlForMultiAgentV2ConfigToml),
      multi_agent_v2_dynamic_tools: Schema.optionalKey(Schema.Boolean),
      multi_env_copy_file: Schema.optionalKey(Schema.Boolean),
      multi_environment_mcp: Schema.optionalKey(Schema.Boolean),
      network_proxy: Schema.optionalKey(FeatureTomlForNetworkProxyConfigToml),
      non_prefixed_mcp_tool_names: Schema.optionalKey(
        FeatureTomlForNonPrefixedMcpToolNamesConfigToml,
      ),
      nonfatal_clock_read_errors: Schema.optionalKey(Schema.Boolean),
      omit_app_server_notification_media: Schema.optionalKey(Schema.Boolean),
      omit_skill_descriptions: Schema.optionalKey(Schema.Boolean),
      omit_tool_namespace_descriptions: Schema.optionalKey(Schema.Boolean),
      output_token_replay: Schema.optionalKey(Schema.Boolean),
      per_environment_context: Schema.optionalKey(Schema.Boolean),
      personality: Schema.optionalKey(Schema.Boolean),
      pets: Schema.optionalKey(Schema.Boolean),
      pets_creation: Schema.optionalKey(Schema.Boolean),
      plugin_discovery_prefetch: Schema.optionalKey(Schema.Boolean),
      plugin_hooks: Schema.optionalKey(Schema.Boolean),
      plugin_sharing: Schema.optionalKey(Schema.Boolean),
      plugins: Schema.optionalKey(Schema.Boolean),
      powershell_shell_version: Schema.optionalKey(Schema.Boolean),
      prediction_preserve_parent_tools: Schema.optionalKey(Schema.Boolean),
      prefer_mxc: Schema.optionalKey(Schema.Boolean),
      prevent_idle_sleep: Schema.optionalKey(Schema.Boolean),
      psp: Schema.optionalKey(Schema.Boolean),
      realtime_conversation: Schema.optionalKey(Schema.Boolean),
      realtime_frames_local: Schema.optionalKey(Schema.Boolean),
      reasoning_effort_override: Schema.optionalKey(Schema.Boolean),
      recommended_plugins: Schema.optionalKey(Schema.Boolean),
      remote_compaction_v2: Schema.optionalKey(Schema.Boolean),
      remote_control: Schema.optionalKey(Schema.Boolean),
      remote_models: Schema.optionalKey(Schema.Boolean),
      remote_plugin: Schema.optionalKey(Schema.Boolean),
      request_permissions: Schema.optionalKey(Schema.Boolean),
      request_permissions_tool: Schema.optionalKey(Schema.Boolean),
      request_rule: Schema.optionalKey(Schema.Boolean),
      resize_all_images: Schema.optionalKey(Schema.Boolean),
      respect_system_proxy: Schema.optionalKey(Schema.Boolean),
      responses_websockets: Schema.optionalKey(Schema.Boolean),
      responses_websockets_v2: Schema.optionalKey(Schema.Boolean),
      restored_history_prewarm: Schema.optionalKey(Schema.Boolean),
      retain_client_developer_messages: Schema.optionalKey(Schema.Boolean),
      retain_client_tool_outputs: Schema.optionalKey(Schema.Boolean),
      rollout_budget: Schema.optionalKey(FeatureTomlForRolloutBudgetConfigToml),
      runtime_agent_instances: Schema.optionalKey(FeatureTomlForRuntimeAgentInstancesConfigToml),
      runtime_metrics: Schema.optionalKey(Schema.Boolean),
      safe_image_decoder: Schema.optionalKey(Schema.Boolean),
      search_tool: Schema.optionalKey(Schema.Boolean),
      secret_auth_storage: Schema.optionalKey(Schema.Boolean),
      send_async_message: Schema.optionalKey(Schema.Boolean),
      send_message_to_user_async: Schema.optionalKey(
        FeatureTomlForSendMessageToUserAsyncConfigToml,
      ),
      shell_snapshot: Schema.optionalKey(Schema.Boolean),
      shell_snapshot_v2: Schema.optionalKey(Schema.Boolean),
      shell_tool: Schema.optionalKey(Schema.Boolean),
      shell_zsh_fork: Schema.optionalKey(Schema.Boolean),
      simplified_selection_hints: Schema.optionalKey(Schema.Boolean),
      skill_catalog_deltas: Schema.optionalKey(Schema.Boolean),
      skill_env_var_dependency_prompt: Schema.optionalKey(Schema.Boolean),
      skill_mcp_dependency_install: Schema.optionalKey(Schema.Boolean),
      skill_search: Schema.optionalKey(Schema.Boolean),
      skip_host_skill_discovery: Schema.optionalKey(Schema.Boolean),
      sleep_tool: Schema.optionalKey(FeatureTomlForSleepToolConfigToml),
      sqlite: Schema.optionalKey(Schema.Boolean),
      stable_environment_tools: Schema.optionalKey(Schema.Boolean),
      standalone_web_search: Schema.optionalKey(Schema.Boolean),
      statsig_gates: Schema.optionalKey(Schema.Boolean),
      steer: Schema.optionalKey(Schema.Boolean),
      step_model_switching: Schema.optionalKey(Schema.Boolean),
      subagent_default_context_limits: Schema.optionalKey(Schema.Boolean),
      subagent_thread_environments: Schema.optionalKey(Schema.Boolean),
      suppress_model_change_announcements: Schema.optionalKey(Schema.Boolean),
      system_proxy_fallback: Schema.optionalKey(Schema.Boolean),
      telepathy: Schema.optionalKey(Schema.Boolean),
      terminal_resize_reflow: Schema.optionalKey(Schema.Boolean),
      terminal_visualization_instructions: Schema.optionalKey(Schema.Boolean),
      token_budget: Schema.optionalKey(FeatureTomlForTokenBudgetConfigToml),
      tool_call_mcp_elicitation: Schema.optionalKey(Schema.Boolean),
      tool_registry: Schema.optionalKey(ToolRegistryConfigToml),
      tool_search: Schema.optionalKey(Schema.Boolean),
      tool_search_always_defer_mcp_tools: Schema.optionalKey(Schema.Boolean),
      tool_suggest: Schema.optionalKey(Schema.Boolean),
      transcript_v2: Schema.optionalKey(Schema.Boolean),
      tui_app_server: Schema.optionalKey(Schema.Boolean),
      tui_extensions_statusline: Schema.optionalKey(Schema.Boolean),
      tui_multi_backend: Schema.optionalKey(Schema.Boolean),
      tui_workspace: Schema.optionalKey(Schema.Boolean),
      ultrafast_mode: Schema.optionalKey(Schema.Boolean),
      unavailable_dummy_tools: Schema.optionalKey(Schema.Boolean),
      unbounded_connection_retries: Schema.optionalKey(Schema.Boolean),
      undo: Schema.optionalKey(Schema.Boolean),
      unified_exec: Schema.optionalKey(Schema.Boolean),
      unified_exec_tty: Schema.optionalKey(Schema.Boolean),
      unified_exec_zsh_fork: Schema.optionalKey(Schema.Boolean),
      unified_image_budget: Schema.optionalKey(Schema.Boolean),
      untrusted_as_tool_output: Schema.optionalKey(Schema.Boolean),
      use_agent_identity: Schema.optionalKey(Schema.Boolean),
      use_legacy_landlock: Schema.optionalKey(Schema.Boolean),
      use_linux_sandbox_bwrap: Schema.optionalKey(Schema.Boolean),
      use_xaa: Schema.optionalKey(Schema.Boolean),
      utc_environment_date: Schema.optionalKey(Schema.Boolean),
      view_image: Schema.optionalKey(Schema.Boolean),
      wake_on_agent_messages: Schema.optionalKey(Schema.Boolean),
      web_search: Schema.optionalKey(Schema.Boolean),
      web_search_cached: Schema.optionalKey(Schema.Boolean),
      web_search_indexed_default: Schema.optionalKey(Schema.Boolean),
      web_search_request: Schema.optionalKey(Schema.Boolean),
      windows_sandbox_service: Schema.optionalKey(Schema.Boolean),
      workspace_dependencies: Schema.optionalKey(Schema.Boolean),
      workspace_owner_usage_nudge: Schema.optionalKey(Schema.Boolean),
      worktrees: Schema.optionalKey(Schema.Boolean),
      write_stdin_approval: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  feedback: Schema.optionalKey(FeedbackConfigToml),
  file_opener: Schema.optionalKey(UriBasedFileOpener),
  forced_chatgpt_workspace_id: Schema.optionalKey(ForcedChatgptWorkspaceIds),
  forced_login_method: Schema.optionalKey(ForcedLoginMethod),
  ghost_snapshot: Schema.optionalKey(GhostSnapshotToml),
  goals: Schema.optionalKey(GoalsToml),
  hide_agent_reasoning: Schema.optionalKey(Schema.Boolean),
  history: Schema.optionalKey(History),
  hooks: Schema.optionalKey(HooksToml),
  include_apps_instructions: Schema.optionalKey(Schema.Boolean),
  include_collaboration_mode_instructions: Schema.optionalKey(Schema.Boolean),
  include_environment_context: Schema.optionalKey(Schema.Boolean),
  include_environment_context_time: Schema.optionalKey(Schema.Boolean),
  include_permissions_instructions: Schema.optionalKey(Schema.Boolean),
  instructions: Schema.optionalKey(Schema.String),
  log_dir: Schema.optionalKey(AbsolutePathBuf),
  marketplaces: Schema.optionalKey(Schema.Record(Schema.String, MarketplaceConfig)),
  mcp_enterprise_managed_auth: Schema.optionalKey(McpEnterpriseManagedAuthConfig),
  mcp_oauth_callback_port: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  mcp_oauth_callback_url: Schema.optionalKey(Schema.String),
  mcp_oauth_credentials_store: Schema.optionalKey(OAuthCredentialsStoreMode),
  mcp_optional_startup_grace_ms: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  mcp_servers: Schema.optionalKey(Schema.Record(Schema.String, RawMcpServerConfig)),
  memories: Schema.optionalKey(MemoriesToml),
  model: Schema.optionalKey(Schema.String),
  model_auto_compact_token_limit: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt())),
  ),
  model_auto_compact_token_limit_scope: Schema.optionalKey(AutoCompactTokenLimitScope),
  model_catalog_json: Schema.optionalKey(AbsolutePathBuf),
  model_context_window: Schema.optionalKey(Schema.Number.pipe(Schema.check(Schema.isInt()))),
  model_instructions_file: Schema.optionalKey(AbsolutePathBuf),
  model_post_turn_compact_threshold_percent: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(0),
        Schema.isLessThanOrEqualTo(100),
      ),
    ),
  ),
  model_provider: Schema.optionalKey(Schema.String),
  model_providers: Schema.optionalKey(Schema.Record(Schema.String, ModelProviderInfo)),
  model_reasoning_effort: Schema.optionalKey(ReasoningEffort),
  model_reasoning_summary: Schema.optionalKey(ReasoningSummary),
  model_verbosity: Schema.optionalKey(Verbosity),
  notice: Schema.optionalKey(Notice),
  notify: Schema.optionalKey(Schema.Array(Schema.String)),
  openai_base_url: Schema.optionalKey(Schema.String),
  orchestrator: Schema.optionalKey(OrchestratorToml),
  oss_provider: Schema.optionalKey(Schema.String),
  otel: Schema.optionalKey(OtelConfigToml),
  permissions: Schema.optionalKey(PermissionsToml),
  personality: Schema.optionalKey(Personality),
  plan_mode_reasoning_effort: Schema.optionalKey(ReasoningEffort),
  plugins: Schema.optionalKey(PluginsConfigToml),
  profile: Schema.optionalKey(Schema.String),
  profiles: Schema.optionalKey(Schema.Record(Schema.String, ConfigProfile)),
  project_doc_fallback_filenames: Schema.optionalKey(Schema.Array(Schema.String)),
  project_doc_max_bytes: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  project_root_markers: Schema.optionalKey(Schema.Array(Schema.String)),
  projects: Schema.optionalKey(Schema.Record(Schema.String, ProjectConfig)),
  realtime: Schema.optionalKey(RealtimeToml),
  responses: Schema.optionalKey(ResponsesToml),
  responses_api_metadata: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  review_model: Schema.optionalKey(Schema.String),
  rollout_trace: Schema.optionalKey(RolloutTraceToml),
  sandbox_mode: Schema.optionalKey(SandboxMode),
  sandbox_workspace_write: Schema.optionalKey(SandboxWorkspaceWrite),
  service_tier: Schema.optionalKey(Schema.String),
  shell_environment_policy: Schema.optionalKey(ShellEnvironmentPolicyToml),
  show_raw_agent_reasoning: Schema.optionalKey(Schema.Boolean),
  skills: Schema.optionalKey(SkillsConfig),
  sqlite_home: Schema.optionalKey(AbsolutePathBuf),
  suppress_unstable_features_warning: Schema.optionalKey(Schema.Boolean),
  thread_unload_delay_secs: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  tool_output_token_limit: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  ),
  tool_suggest: Schema.optionalKey(ToolSuggestConfig),
  tools: Schema.optionalKey(ToolsToml),
  tui: Schema.optionalKey(Tui),
  web_search: Schema.optionalKey(WebSearchMode),
  windows: Schema.optionalKey(WindowsToml),
});
export type CodexConfigSchema = typeof CodexConfigSchema.Type;
