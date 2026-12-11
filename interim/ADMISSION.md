# ADMISSION.md — Sim Hours Admission Results (TRP2 Week 1 Interim)

All six project checklist requirements (`swan.project.checks`) and all three scenario Admission checks (`schema_lints`, `oracle_5x`, `noop_no_drift`, `baselines_fail`, `browser_headless_match`, `leakage`) **passed** on 9 December 2026 (`version: 1.0.3`).

## 1. Scenario Admission Results (`3 of 3 admitted`)

| Scenario ID (stored) | Package ID | Where caused | Planted fault hook | Two-step reference fix (`oracle.actions`) | Fix check (`component_state`) | Check status | Admission result | Scenario version & hash | Report ID / Job ID |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `yordanos-yirgu1-s1-policy-field-renamed` | `s1-policy-field-renamed` | Inside the routing plugin (`router`) | `router.policy_field_renamed` | `act-inspect-policy` (`read_policy`) → `act-restore-policy` (`set_plugin_field`) | `router` `derive.floor == 3` (`chk-floor-restored`) | **`passed`** (0 failed checks) | **`admitted: true`** (`sealed_complete: true`) | `1.0.3` — `sha256:4265bf5a2693bbe529db8bff2b7ec6840db723b27982d3dcdfe19bfd9b596e2a` | Report `01a25b91-28ec-764a-a320-399116dc3072` / Job `771b56ce-80b2-4558-a2b7-ef3b84c5f68a` |
| `yordanos-yirgu1-s2-usage-fields-renamed` | `s2-usage-fields-renamed` | Model provider (`provider`) | `provider.usage_fields_renamed` | `act-inspect-meter` (`read_meter`) → `act-revert-v2` (`pin_api_version` v1) | `provider` `derive.version == "v1"` (`chk-provider-v1`) | **`passed`** (0 failed checks) | **`admitted: true`** (`sealed_complete: true`) | `1.0.3` — `sha256:3acd3e4e8d441b57e3f008ac025798ac262d1ae74e9e95ba750c4a9cacd1981d` | Report `01a25b95-e57e-723e-a9aa-30f702e062f3` / Job `50543e88-e5cf-4843-b59c-572762003035` |
| `yordanos-yirgu1-s3-traffic-spike` | `s3-traffic-spike` | Pi sub-task runners (`runners`) | `runners.traffic_spike` | `act-inspect-runners` (`read_results`) → `act-rollback-runners` (`pause_processes`) | `runners` `state.win_sent <= 96` (`chk-runners-rate`) | **`passed`** (0 failed checks) | **`admitted: true`** (`sealed_complete: true`) | `1.0.3` — `sha256:5bf48410e7a53424d084d639282b7c679e8e2186c54247d16b67ca492cf7a62b` | Report `01a25b96-1fd3-71fe-a0cd-0dde9a59f365` / Job `4e6233ad-e32b-48ab-a45a-df2b644a2a45` |

## 2. Project Checklist (`project_status`)

| Check | Status | Detail |
| :--- | :--- | :--- |
| `world.compiles` | ✓ Green (`ok: true`) | `the newest version compiles` |
| `world.in_domain` | ✓ Green (`ok: true`) | `in software` |
| `world.has_observability` | ✓ Green (`ok: true`) | `observed through cost_dashboard, decision_audit_log, decision_message_log` |
| `world.min_components` | ✓ Green (`ok: true`) | `13 of 6 components` |
| `scenarios.min_admitted` | ✓ Green (`ok: true`) | `3 of 3 admitted` |
| `scenarios.sealed_complete` | ✓ Green (`ok: true`) | `3 sealed halves complete` |

## 3. Pinned World (`interim/world/world.yaml`)

| Field | Value |
| :--- | :--- |
| World ID | `software/yordanos-yirgu1-copperline-agent-platform` (`software/copperline-agent-platform` in `world.yaml`) |
| Version | `2.0.0` |
| World hash | `sha256:8fa87ed59c169bc7b641d1695701b9fc85529effc56cae8bb7613f8a64af0336` |
| Domain | `software` |
| Components (13) | 4 composed `software/` components at `1.0.0` (`runners`: `software/task-runner@1.0.0`, `router`: `software/model-router@1.0.0`, `provider`: `software/llm-provider@1.0.0`, `meter`: `software/usage-meter@1.0.0`) wired with 5 connectors (`c1`–`c5`), plus 9 passive builtin observability/CI units (`usage_events`, `usage_table`, `cost_dashboard`, `events_queue`, `routing_metrics`, `decision_audit_log`, `decision_message_log`, `tooling_alerts`, `ci_scheduler`) |
