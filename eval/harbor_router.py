"""Development smoke adapter: Harbor 0.28.0's Pi adapter plus our router.

No provider requests occur on import, construction, or configure().
Use only with the development task, not final benchmark configurations.
"""
import json
from dataclasses import replace
from pathlib import Path
from typing import Annotated, Literal

from harbor.agents.installed.pi import Pi, PiOptions
from harbor.agents.options import Cli

ROOT = Path(__file__).resolve().parents[1]
REMOTE = "/tmp/routed-harness"
CONFIG_DIR = "/tmp/routed-harness-pi"
MODEL = "google/gemini-3.5-flash-lite"
SMOKE_ROUTING = ROOT / "eval/request-routing-smoke.json"


class RouterSmokeOptions(PiOptions):
    version: Literal["1.8.0"] = "1.8.0"
    max_turns: Literal[3] = 3
    reasoning_effort: Annotated[Literal["low"], Cli("--thinking")] = "low"


class RouterSmokePi(Pi):
    """Reuse Harbor's installer, execution, turn limit and session collection."""

    options_model = RouterSmokeOptions

    def __init__(self, *args, **kwargs):
        kwargs.setdefault("version", "1.8.0")
        super().__init__(*args, **kwargs)
        if self.model_name != MODEL:
            raise ValueError(f"This development smoke check requires {MODEL}.")
        if self._base_url or self.options.model_api or self.mcp_servers:
            raise ValueError("The smoke check uses the native Google provider without MCP.")

    @staticmethod
    def _parse_model_name_for_connection(model_name, *, skip_model_parsing=False):
        # Pi supports this model even when Harbor's LiteLLM metadata does not.
        if model_name == MODEL:
            return "google", "gemini-3.5-flash-lite"
        return Pi._parse_model_name_for_connection(model_name, skip_model_parsing=skip_model_parsing)

    @property
    def model_connection(self):
        access = super().model_connection
        if access.user_supplied_base_url is not None:
            raise ValueError("The smoke check does not allow a custom provider endpoint.")
        # Harbor canonicalizes Google's name to 'gemini'; Pi calls it 'google'.
        return replace(access, provider="google")

    async def exec_as_agent(self, environment, command, env=None, **kwargs):
        # Keep Pi configuration isolated, including during inherited run().
        return await super().exec_as_agent(
            environment, command, env={**(env or {}), "PI_CODING_AGENT_DIR": CONFIG_DIR},
            **kwargs,
        )

    def build_cli_flags(self):
        return (
            super().build_cli_flags()
            + f" --extension {REMOTE}/eval/harbor-smoke.ts"
            + " --offline --no-extensions --no-skills --no-prompt-templates"
            + " --no-context-files --no-themes --no-mcp"
        )

    async def configure(self, environment):
        await super().configure(environment)
        await self.exec_as_agent(
            environment,
            command=f"mkdir -p {REMOTE}/src {REMOTE}/config {REMOTE}/eval {CONFIG_DIR}",
        )
        await environment.upload_dir(ROOT / "src", f"{REMOTE}/src")
        await environment.upload_dir(ROOT / "config", f"{REMOTE}/config")
        effective_routing = json.loads(SMOKE_ROUTING.read_text())
        if effective_routing != {
            "provider": "google", "model": "gemini-3.5-flash-lite",
            "tier": "economy", "tierStatus": "provisional-smoke-only-not-quality-ranked",
            "initialEffort": "low",
        }:
            raise ValueError("Smoke routing must use the selected economy model at low effort.")
        await self._upload_config_text(
            environment, content=json.dumps(effective_routing, indent=2) + "\n",
            remote_path=f"{REMOTE}/config/request-routing.json",
            filename="request-routing.json",
        )
        snapshot_dir = self.logs_dir / "router-inputs"
        snapshot_dir.mkdir(parents=True, exist_ok=True)
        (snapshot_dir / "request-routing.json").write_text(json.dumps(effective_routing, indent=2) + "\n")
        await environment.upload_file(ROOT / "eval/harbor-smoke.ts", f"{REMOTE}/eval/harbor-smoke.ts")
        # Only a staged Google credential is mounted, never the host home or
        # original multi-provider auth store. No credential enters Harbor config.
        await self.exec_as_agent(
            environment,
            command=(f"test -s /run/router-smoke-credentials/auth.json && "
                     f"cp /run/router-smoke-credentials/auth.json {CONFIG_DIR}/auth.json && "
                     f"chmod 600 {CONFIG_DIR}/auth.json"),
        )
        installed = await self._detect_version(environment)
        if installed != "1.8.0":
            raise RuntimeError("Smoke run requires a verified Pi 1.8.0 installation.")
        await self._upload_config_text(
            environment,
            content='{"retry":{"enabled":false},"compaction":{"enabled":false}}\n',
            remote_path=f"{CONFIG_DIR}/settings.json",
            filename="settings.json",
        )
