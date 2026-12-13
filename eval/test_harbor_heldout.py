"""Offline checks for the held-out Harbor adapter.

Run: eval/.venv/bin/python -m unittest eval.test_harbor_heldout
"""
import os
os.environ["LITELLM_LOCAL_MODEL_COST_MAP"] = "true"

import tempfile
import unittest
from eval.check_suite import run_checks
from pathlib import Path
from unittest.mock import AsyncMock, patch

from harbor.agents.installed.pi import Pi
from harbor.models.agent.context import AgentContext
from eval.harbor_heldout import (
    BEST_OUTER_MODEL,
    CHEAPEST_MODEL,
    CONFIG_DIR,
    REMOTE,
    ROOT,
    HeldoutPi,
)


class HeldoutAdapterChecks(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.logs = Path(self.temp.name) / "trial" / "agent"
        self.logs.mkdir(parents=True)

    async def check_google_openai_adapter_stages_its_policy_without_cloudflare(self):
        for condition, model, routed in [('A', 'openai/gpt-5.4-mini', False),
                                         ('B', BEST_OUTER_MODEL, False),
                                         ('Best', BEST_OUTER_MODEL, True)]:
            agent = HeldoutPi(logs_dir=self.logs, model_name=model, routing=routed,
                              model_pool='google-openai', evaluation_purpose='development')
            self.assertEqual(agent.condition, condition)
            self.assertNotIn('harbor-cloudflare.ts', agent.build_cli_flags())
            if routed:
                self.assertEqual(agent._initial_effort(), 'minimal')
            environment = AsyncMock()
            agent._detect_version = AsyncMock(return_value='1.8.0')
            agent.exec_as_agent = AsyncMock()
            await agent.configure(environment)
            commands = [call.kwargs['command'] for call in agent.exec_as_agent.call_args_list]
            self.assertTrue(any('cp /run/router-credentials/auth.json' in cmd for cmd in commands))
            self.assertFalse(any('/run/router-cloudflare' in cmd for cmd in commands))
            policy = 'transport-policy-google-openai.json'
            environment.upload_file.assert_any_await(ROOT/'eval'/policy, f'{REMOTE}/eval/{policy}')
            self.assertEqual((self.logs/'router-inputs/transport-policy.json').read_bytes(),
                             (ROOT/'eval'/policy).read_bytes())

    async def check_openai_mini_followup_captures_the_executed_profile(self):
        agent = HeldoutPi(logs_dir=self.logs, model_name='openai/gpt-4o-mini', routing=True,
                          model_pool='openai-mini', evaluation_purpose='heldout-followup')
        self.assertEqual(agent._initial_effort(), 'off')
        self.assertEqual(agent.condition, 'Best')
        environment = AsyncMock()
        agent._detect_version = AsyncMock(return_value='1.8.0')
        agent.exec_as_agent = AsyncMock()
        await agent.configure(environment)
        environment.upload_dir.assert_any_await(ROOT/'config', f'{REMOTE}/config')
        policy = 'transport-policy-openai-mini.json'
        environment.upload_file.assert_any_await(ROOT/'eval'/policy, f'{REMOTE}/eval/{policy}')
        self.assertEqual((self.logs/'router-inputs/openai-mini.json').read_bytes(),
                         (ROOT/'config/openai-mini.json').read_bytes())

    async def check_openai_mini_followup_enables_workspace_completion_check(self):
        agent = HeldoutPi(logs_dir=self.logs, model_name='openai/gpt-4o-mini', routing=True,
                          model_pool='openai-mini', evaluation_purpose='heldout-followup')
        with patch.object(Pi, 'exec_as_agent', new_callable=AsyncMock) as inherited:
            await agent.exec_as_agent(AsyncMock(), 'pi --print --mode json ')
            self.assertEqual(inherited.await_args.kwargs['env']['ROUTER_REQUIRE_WORKSPACE_ACTION'], '1')

    def check_best_selects_the_router_and_keeps_task_timeout(self):
        agent = HeldoutPi(logs_dir=self.logs, model_name=BEST_OUTER_MODEL, routing=True)
        self.assertEqual(agent.version(), "1.8.0")
        self.assertTrue(agent.options.routing)
        self.assertEqual(agent.model_connection.provider, "routed-harness")
        self.assertEqual(agent.model_connection.model_id, "auto")
        flags = agent.build_cli_flags()
        self.assertIn(f"--extension {REMOTE}/eval/harbor-heldout.ts", flags)
        self.assertNotIn("--thinking", flags)
        self.assertEqual(agent._initial_effort(), "off")

    def check_pinned_a_and_b_are_native_and_do_not_load_the_router(self):
        a = HeldoutPi(logs_dir=self.logs, model_name=BEST_OUTER_MODEL)
        self.assertEqual(a.model_connection.provider, "google")
        self.assertNotIn("--extension", a.build_cli_flags())

        b = HeldoutPi(
            logs_dir=self.logs, model_name=CHEAPEST_MODEL, reasoning_effort="off",
        )
        self.assertEqual(b.model_connection.provider, "cloudflare-workers-ai")
        self.assertEqual(b.model_connection.model_id, "@cf/zai-org/glm-4.7-flash")
        self.assertIn("--thinking off", b.build_cli_flags())
        self.assertIn("harbor-cloudflare.ts", b.build_cli_flags())
        self.assertNotIn("harbor-heldout.ts", b.build_cli_flags())

    def check_adapter_rejects_invalid_baseline_effort_and_selection(self):
        cases = [
            (CHEAPEST_MODEL, {"reasoning_effort": "high"}, None),
            (BEST_OUTER_MODEL, {"reasoning_effort": "high"}, "default effort"),
            (BEST_OUTER_MODEL, {"selection_id": "not-a-freeze"}, "selection ID"),
        ]
        for model, options, message in cases:
            with self.subTest(model=model, options=options):
                raises = self.assertRaisesRegex(ValueError, message) if message else self.assertRaises(ValueError)
                with raises:
                    HeldoutPi(logs_dir=self.logs, model_name=model, **options)
        baseline = HeldoutPi(logs_dir=self.logs, model_name=CHEAPEST_MODEL)
        self.assertIn("--thinking off", baseline.build_cli_flags())

    async def check_best_configures_router_files_and_credentials(self):
        agent = HeldoutPi(logs_dir=self.logs, model_name=BEST_OUTER_MODEL, routing=True)
        environment = AsyncMock()
        agent._detect_version = AsyncMock(return_value="1.8.0")
        agent.exec_as_agent = AsyncMock()
        await agent.configure(environment)
        environment.upload_dir.assert_any_await(ROOT / "src", f"{REMOTE}/src")
        environment.upload_dir.assert_any_await(ROOT / "config", f"{REMOTE}/config")
        environment.upload_file.assert_any_await(
            ROOT / "eval/harbor-heldout.ts", f"{REMOTE}/eval/harbor-heldout.ts",
        )
        commands = [call.kwargs["command"] for call in agent.exec_as_agent.call_args_list]
        self.assertTrue(any("cp /run/router-credentials/auth.json" in c for c in commands))
        self.assertTrue(any("mkdir -p /tmp/routed-harness/src" in c for c in commands))
        self.assertTrue((self.logs / "router-inputs/policy.json").exists())
        self.assertTrue((self.logs / "router-inputs/request-routing.json").exists())

    async def check_pinned_b_installs_only_provider_and_cloudflare_credentials(self):
        agent = HeldoutPi(logs_dir=self.logs, model_name=CHEAPEST_MODEL, reasoning_effort="off")
        environment = AsyncMock()
        agent._detect_version = AsyncMock(return_value="1.8.0")
        agent.exec_as_agent = AsyncMock()
        await agent.configure(environment)
        environment.upload_dir.assert_not_awaited()
        uploaded = {str(c.args[0]) for c in environment.upload_file.await_args_list}
        self.assertEqual(uploaded, {
            str(ROOT / "eval/harbor-credentials.ts"),
            str(ROOT / "eval/harbor-cloudflare.ts"),
            str(ROOT / "src/providers/cloudflare-coding.ts"),
            *[str(ROOT / "eval" / name) for name in ("guarded-pi.mjs", "transport-guard.mjs", "transport-policy.json")],
            *[str(ROOT / "src/routing" / name) for name in ("shared-budget.ts", "budget.ts", "session-state.ts", "evaluation-transport.ts")],
        })
        commands = [c.kwargs["command"] for c in agent.exec_as_agent.await_args_list]
        self.assertTrue(any("/run/router-cloudflare/cloudflare.json" in c for c in commands))
        self.assertFalse(any("auth.json" in c for c in commands))
        self.assertTrue((self.logs / "router-inputs/transport-policy.json").exists())
        self.assertFalse((self.logs / "router-inputs/policy.json").exists())

    async def check_inherited_run_uses_pinned_provider_and_router_extension(self):
        agent = HeldoutPi(logs_dir=self.logs, model_name=CHEAPEST_MODEL, reasoning_effort="off")
        agent.exec_as_agent = AsyncMock()
        await agent.run("Held-out prompt", AsyncMock(), AgentContext())
        command = agent.exec_as_agent.call_args.kwargs["command"]
        self.assertIn("--provider cloudflare-workers-ai", command)
        self.assertIn("--model @cf/zai-org/glm-4.7-flash", command)
        self.assertIn("--thinking off", command)
        self.assertNotIn("harbor-heldout.ts", command)

        best = HeldoutPi(logs_dir=self.logs, model_name=BEST_OUTER_MODEL, routing=True)
        best.exec_as_agent = AsyncMock()
        await best.run("Held-out prompt", AsyncMock(), AgentContext())
        best_command = best.exec_as_agent.call_args.kwargs["command"]
        self.assertIn("--provider routed-harness", best_command)
        self.assertIn("--model auto", best_command)
        self.assertNotIn("--provider google", best_command)
        self.assertIn(f"--extension {REMOTE}/eval/harbor-heldout.ts", best_command)

    async def check_configuration_rejects_an_unpinned_runtime(self):
        agent = HeldoutPi(logs_dir=self.logs, model_name=BEST_OUTER_MODEL)
        agent.exec_as_agent = AsyncMock()
        agent._detect_version = AsyncMock(return_value="1.9.0")
        with self.assertRaisesRegex(RuntimeError, "Pi 1.8.0"):
            await agent.configure(AsyncMock())

    async def check_missing_staged_credentials_stop_before_source_upload(self):
        agent = HeldoutPi(logs_dir=self.logs, model_name=BEST_OUTER_MODEL, routing=True)
        agent.exec_as_agent = AsyncMock(side_effect=[None, RuntimeError("missing staged auth")])
        environment = AsyncMock()
        with self.assertRaisesRegex(RuntimeError, "missing staged auth"):
            await agent.configure(environment)
        environment.upload_dir.assert_not_awaited()
        self.assertFalse((self.logs / "router-inputs").exists())

    async def check_all_conditions_use_the_pinned_runtime_and_guarded_launcher(self):
        cases = [
            (BEST_OUTER_MODEL, False, "A"),
            (CHEAPEST_MODEL, False, "B"),
            (BEST_OUTER_MODEL, True, "Best"),
        ]
        with patch.object(Pi, "exec_as_agent", new_callable=AsyncMock) as inherited:
            for model, routing, condition in cases:
                with self.subTest(condition=condition):
                    agent = HeldoutPi(logs_dir=self.logs, model_name=model, routing=routing,
                                     evaluation_purpose="heldout", selection_id="f" * 64)
                    if condition == "B":
                        self.assertIn("/opt/router-pi/bin", agent.get_version_command())
                        await agent.install(AsyncMock())
                        install = inherited.call_args.args[1]
                        self.assertIn("v22.23.5", install)
                        self.assertIn("1.8.0", install)
                    await agent.exec_as_agent(
                        AsyncMock(), ". ~/.nvm/nvm.sh; pi --print --mode json --model fixture",
                        env={"EXISTING": "1"},
                    )
                    command = inherited.call_args.args[1]
                    self.assertNotIn("nvm.sh", command)
                    self.assertIn("/opt/router-pi/bin", command)
                    self.assertIn(f"node {REMOTE}/eval/guarded-pi.mjs --print --mode json", command)
                    env = inherited.call_args.kwargs["env"]
                    self.assertEqual(env["PI_CODING_AGENT_DIR"], CONFIG_DIR)
                    self.assertEqual(env["EXISTING"], "1")
                    self.assertEqual(env["ROUTER_EVAL_CONDITION"], condition)
                    self.assertEqual(env["ROUTER_EVALUATION_PURPOSE"], "heldout")
                    self.assertEqual(env["ROUTER_SELECTION_ID"], "f" * 64)
                    self.assertEqual(env["ROUTER_TASK_ID"], self.logs.parent.name)
                    self.assertEqual(env["ROUTER_BUDGET_DIR"], f"{agent.environment_logs_dir}/router-budget")
                    if routing:
                        self.assertEqual(env["ROUTER_HARBOR_INITIAL_EFFORT"], "off")


    def test_all_checks(self):
        run_checks(type(self))

if __name__ == "__main__":
    unittest.main()
