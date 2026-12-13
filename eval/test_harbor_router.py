"""Offline adapter checks. Run: eval/.venv/bin/python -m unittest eval.test_harbor_router"""
import os
os.environ["LITELLM_LOCAL_MODEL_COST_MAP"] = "true"

import tempfile
import unittest
from eval.check_suite import run_checks
from pathlib import Path
from unittest.mock import AsyncMock

from harbor.models.agent.context import AgentContext
from eval.harbor_router import CONFIG_DIR, MODEL, REMOTE, ROOT, RouterSmokePi


class AdapterChecks(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.agent = RouterSmokePi(logs_dir=Path(self.temp.name), model_name=MODEL)

    def check_version_and_turn_limit_are_pinned(self):
        self.assertEqual(self.agent.version(), "1.8.0")
        self.assertEqual(self.agent.options.max_turns, 3)
        self.assertIn("--thinking low", self.agent.build_cli_flags())
        self.assertIn(f"--extension {REMOTE}/eval/harbor-smoke.ts", self.agent.build_cli_flags())
        for override in [{"version": "latest"}, {"max_turns": 4}, {"reasoning_effort": "high"}]:
            with self.assertRaises(ValueError):
                RouterSmokePi(logs_dir=Path(self.temp.name), model_name=MODEL, **override)

    async def check_inherited_run_uses_native_provider_and_turn_limit(self):
        self.assertEqual(self.agent.model_connection.provider, "google")
        self.agent.exec_as_agent = AsyncMock()
        self.agent._write_max_turns_extension = AsyncMock(return_value="/tmp/max-turns.ts")
        await self.agent.run("Development smoke prompt", AsyncMock(), AgentContext())
        self.agent._write_max_turns_extension.assert_awaited_once()
        self.assertEqual(self.agent._write_max_turns_extension.call_args.args[1], 3)
        command = self.agent.exec_as_agent.call_args.kwargs["command"]
        self.assertIn("--provider google", command)
        self.assertIn("--extension /tmp/max-turns.ts", command)
        self.assertIn(f"--extension {REMOTE}/eval/harbor-smoke.ts", command)
        self.assertIn("--session-dir", command)
        self.assertIn("--model gemini-3.5-flash-lite", command)

    async def check_configuration_uploads_only_router_files_and_disables_retries(self):
        environment = AsyncMock()
        self.agent.exec_as_agent = AsyncMock()
        self.agent._upload_config_text = AsyncMock()
        self.agent._detect_version = AsyncMock(return_value="1.8.0")
        await self.agent.configure(environment)
        self.assertEqual(environment.upload_dir.await_count, 2)
        environment.upload_dir.assert_any_await(ROOT / "src", f"{REMOTE}/src")
        environment.upload_dir.assert_any_await(ROOT / "config", f"{REMOTE}/config")
        environment.upload_file.assert_awaited_once_with(ROOT / "eval/harbor-smoke.ts", f"{REMOTE}/eval/harbor-smoke.ts")
        upload = self.agent._upload_config_text.call_args_list[0].kwargs
        import json
        routing = json.loads(upload["content"])
        self.assertEqual(routing["model"], "gemini-3.5-flash-lite")
        self.assertEqual(routing["tier"], "economy")
        self.assertEqual(upload["remote_path"], f"{REMOTE}/config/request-routing.json")
        self.assertEqual(json.loads((Path(self.temp.name) / "router-inputs/request-routing.json").read_text()), routing)
        settings = self.agent._upload_config_text.call_args.kwargs
        self.assertIn('"retry":{"enabled":false}', settings["content"])
        self.assertEqual(settings["remote_path"], f"{CONFIG_DIR}/settings.json")
        # configure() must not execute Pi or start inference.
        commands = [call.kwargs["command"] for call in self.agent.exec_as_agent.call_args_list]
        self.assertTrue(commands[0].startswith("mkdir -p "))
        self.assertIn("chmod 600", commands[1])
        self.assertFalse(any("pi --print" in command for command in commands))


    def test_all_checks(self):
        run_checks(type(self))

if __name__ == "__main__":
    unittest.main()
