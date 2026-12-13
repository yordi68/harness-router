"""Held-out Harbor adapter for the pinned A/B baselines and routed Best run.

The task container gets a read-only copy of the existing Pi auth store. Pinned
modes never load the router. Best uploads the router, selects
routed-harness/auto on the command line and keeps Harbor's task prompt, tools,
loop, timeout and verifier unchanged.

No provider request happens during import, construction or configure().
"""
import json
import shutil
import re
from pathlib import Path
from typing import Literal

from harbor.agents.agent_auth_resolution import ResolvedModelConnection
from harbor.agents.installed.pi import Pi, PiOptions
from eval.provenance import runtime_manifest

ROOT = Path(__file__).resolve().parents[1]
REMOTE = "/tmp/routed-harness"
CONFIG_DIR = "/tmp/routed-harness-pi"
CREDENTIALS = "/run/router-credentials/auth.json"
CLOUDFLARE_CREDENTIALS = "/run/router-cloudflare/cloudflare.json"
BEST_OUTER_MODEL = "google/gemini-3.1-flash-lite"
CHEAPEST_MODEL = "cloudflare-workers-ai/@cf/zai-org/glm-4.7-flash"
STRONGEST_MODEL = "google/gemini-3.1-flash-lite"
ALLOWED_OUTER_MODELS = {BEST_OUTER_MODEL, CHEAPEST_MODEL, STRONGEST_MODEL}


class HeldoutOptions(PiOptions):
    version: Literal["1.8.0"] = "1.8.0"
    routing: bool = False
    model_pool: Literal["google-openai", "openai-mini"] | None = None
    evaluation_purpose: Literal["development", "heldout", "heldout-followup"] | None = None
    selection_id: str | None = None


class HeldoutPi(Pi):
    """Run one pinned model, or the router as Best, under Harbor's Pi adapter."""

    options_model = HeldoutOptions

    def __init__(self, *args, **kwargs):
        kwargs.setdefault("version", "1.8.0")
        super().__init__(*args, **kwargs)
        self.alternate = self.options.model_pool is not None
        openai_only = self.options.model_pool == "openai-mini"
        if openai_only and self.options.evaluation_purpose not in ("development", "heldout-followup"):
            raise ValueError("OpenAI mini uses separate development or Best-only follow-up plans.")
        if self.options.evaluation_purpose == "heldout-followup" and (not self.alternate or not self.options.routing):
            raise ValueError("Held-out follow-ups require an API model pool with routing enabled.")
        if self.alternate and (self.options.evaluation_purpose not in ("development", "heldout", "heldout-followup")
                               or (self.options.evaluation_purpose == "heldout") != bool(self.options.selection_id)):
            raise ValueError("Google/OpenAI requires development evidence or a held-out freeze.")
        outer_model = "openai/gpt-4o-mini" if openai_only else BEST_OUTER_MODEL
        allowed = {outer_model, "openai/gpt-5.4-mini"} if self.alternate else ALLOWED_OUTER_MODELS
        if self.model_name not in allowed or (self.alternate and self.options.routing and self.model_name != outer_model):
            raise ValueError(f"Unexpected held-out model: {self.model_name!r}.")
        if self._base_url or self.options.model_api or self.mcp_servers:
            raise ValueError("Held-out runs use native Pi providers without MCP.")
        provider, model = self._parse_model_name_for_connection(self.model_name)
        if provider == "cloudflare-workers-ai" and self.options.reasoning_effort not in (None, "off"):
            raise ValueError("Cloudflare GLM is restricted to unmanaged effort (off).")
        if openai_only and not self.options.routing:
            required_effort = "off" if model == "gpt-4o-mini" else "low"
            if self.options.reasoning_effort != required_effort:
                raise ValueError("Unexpected effort for the pinned OpenAI mini comparison.")
        if not openai_only and not self.options.routing and provider in ("google", "openai") and self.options.reasoning_effort is not None:
            raise ValueError("Pinned A must use the model's default effort.")
        if provider == "cloudflare-workers-ai" and self.options.reasoning_effort is None:
            self.options.reasoning_effort = "off"
        if self.options.selection_id is not None and not re.fullmatch(r"[a-f0-9]{64}", self.options.selection_id):
            raise ValueError("Invalid development selection ID.")
        economy = model == "gpt-4o-mini" if openai_only else provider == ("google" if self.alternate else "cloudflare-workers-ai")
        self.condition = "Best" if self.options.routing else "B" if economy else "A"
        self._provider = provider
        self._model_id = model

    @staticmethod
    def _parse_model_name_for_connection(model_name, *, skip_model_parsing=False):
        if model_name.startswith("openai/"):
            return "openai", model_name.removeprefix("openai/")
        if model_name.startswith("google/"):
            return "google", model_name.removeprefix("google/")
        if model_name.startswith("cloudflare-workers-ai/"):
            return "cloudflare-workers-ai", model_name.removeprefix("cloudflare-workers-ai/")
        return Pi._parse_model_name_for_connection(model_name, skip_model_parsing=skip_model_parsing)

    def _parse_model_name(self, model_name):
        # Select the virtual model on the command line. A session-start handler
        # can fail without stopping Pi, so selecting Google first would risk an
        # un-routed Best run if activation failed.
        if self.options.routing:
            return "routed-harness", "auto"
        return super()._parse_model_name(model_name)

    @property
    def model_connection(self):
        if self.options.routing:
            return ResolvedModelConnection(provider="routed-harness", model_id="auto")
        return ResolvedModelConnection(provider=self._provider, model_id=self._model_id)

    @classmethod
    def check_model_credentials(cls, connection, *, kwargs, env, explicit_env=None):
        # The real credential is copied from the staged Docker volume inside
        # the task container, not supplied through Harbor's host environment.
        return None

    def build_cli_flags(self):
        flags = (
            super().build_cli_flags()
            + " --offline --no-extensions --no-skills --no-prompt-templates"
            + " --no-context-files --no-themes --no-mcp"
        )
        if self.options.routing:
            flags += f" --extension {REMOTE}/eval/harbor-heldout.ts"
        elif self._provider == "cloudflare-workers-ai":
            flags += f" --extension {REMOTE}/eval/harbor-cloudflare.ts"
        return flags

    async def install(self, environment):
        # Every condition uses the same immutable, locally staged Node/Pi pair.
        await self.exec_as_agent(environment, command=(
            'test "$(node --version)" = v22.23.5 && test "$(pi --version)" = 1.8.0'
        ))

    def get_version_command(self):
        return 'export PATH="/opt/router-pi/bin:$PATH"; pi --version'

    async def exec_as_agent(self, environment, command, env=None, **kwargs):
        isolated = {"PI_CODING_AGENT_DIR": CONFIG_DIR}
        if not self.alternate and (self.options.routing or self._provider == "cloudflare-workers-ai"):
            isolated["ROUTER_CLOUDFLARE_CREDENTIALS"] = f"{CONFIG_DIR}/cloudflare.json"
        if self.alternate:
            isolated["ROUTER_MODEL_POOL"] = self.options.model_pool
            isolated["ROUTER_ALLOW_OPENAI_API"] = "1"
        isolated["ROUTER_EVALUATION_PURPOSE"] = self.options.evaluation_purpose or "development"
        if self.options.selection_id is not None:
            isolated["ROUTER_SELECTION_ID"] = self.options.selection_id
        isolated["ROUTER_TASK_ID"] = self.logs_dir.parent.name
        isolated["ROUTER_BUDGET_DIR"] = f"{self.environment_logs_dir}/router-budget"
        isolated["ROUTER_EVAL_CONDITION"] = self.condition
        if self.options.routing:
            isolated["ROUTER_HARBOR_INITIAL_EFFORT"] = self._initial_effort()
            if self.options.model_pool == "openai-mini":
                isolated["ROUTER_REQUIRE_WORKSPACE_ACTION"] = "1"
        command = command.replace(". ~/.nvm/nvm.sh;", "", 1)
        command = command.replace("pi --print --mode json ", f"node {REMOTE}/eval/guarded-pi.mjs --print --mode json ", 1)
        return await super().exec_as_agent(
            environment, 'export PATH="/opt/router-pi/bin:$PATH"; ' + command, env={**(env or {}), **isolated}, **kwargs,
        )

    def _initial_effort(self) -> str:
        routing = json.loads((ROOT / "config/request-routing.json").read_text())
        if self.alternate:
            routing = json.loads((ROOT / f"config/{self.options.model_pool}.json").read_text())["candidates"][0]
        effort = routing.get("initialEffort")
        if effort not in routing.get("allowedEfforts", []):
            raise ValueError("The routing config's initial effort is not in its allowed list.")
        return effort

    async def configure(self, environment):
        await super().configure(environment)
        await self.exec_as_agent(
            environment,
            command=f"mkdir -p {CONFIG_DIR} {self.environment_logs_dir}/router-budget && chmod 700 {CONFIG_DIR}",
        )
        if self.alternate or self.options.routing or self._provider == "google":
            await self.exec_as_agent(
                environment,
                command=(
                    f"test -s {CREDENTIALS} && cp {CREDENTIALS} {CONFIG_DIR}/auth.json "
                    f"&& chmod 600 {CONFIG_DIR}/auth.json"
                ),
            )
        if not self.alternate and (self.options.routing or self._provider == "cloudflare-workers-ai"):
            await self.exec_as_agent(
                environment,
                command=(
                    f"test -s {CLOUDFLARE_CREDENTIALS} && cp {CLOUDFLARE_CREDENTIALS} {CONFIG_DIR}/cloudflare.json "
                    f"&& chmod 600 {CONFIG_DIR}/cloudflare.json && mkdir -p {REMOTE}/eval {REMOTE}/src/providers"
                ),
            )
            await environment.upload_file(ROOT / "eval/harbor-credentials.ts", f"{REMOTE}/eval/harbor-credentials.ts")
        if not self.options.routing and self._provider == "cloudflare-workers-ai":
            await environment.upload_file(ROOT / "eval/harbor-cloudflare.ts", f"{REMOTE}/eval/harbor-cloudflare.ts")
            await environment.upload_file(ROOT / "src/providers/cloudflare-coding.ts", f"{REMOTE}/src/providers/cloudflare-coding.ts")
        if self.options.routing:
            await self.exec_as_agent(
                environment,
                command=f"mkdir -p {REMOTE}/src {REMOTE}/config {REMOTE}/eval",
            )
            if self.alternate:
                await environment.upload_file(ROOT / "eval/harbor-credentials.ts", f"{REMOTE}/eval/harbor-credentials.ts")
            await environment.upload_dir(ROOT / "src", f"{REMOTE}/src")
            await environment.upload_dir(ROOT / "config", f"{REMOTE}/config")
            await environment.upload_file(
                ROOT / "eval/harbor-heldout.ts", f"{REMOTE}/eval/harbor-heldout.ts",
            )
            snapshot_dir = self.logs_dir / "router-inputs"
            snapshot_dir.mkdir(parents=True, exist_ok=True)
            for name in (
                "policy.json", "request-routing.json", "models.json",
                "decision-engine.json", "signals.json", "reporting.json",
            ):
                shutil.copyfile(ROOT / "config" / name, snapshot_dir / name)
        await self.exec_as_agent(environment, command=f"mkdir -p {REMOTE}/eval {REMOTE}/src/routing")
        for name in ("guarded-pi.mjs", "transport-guard.mjs", "transport-policy.json"):
            await environment.upload_file(ROOT / "eval" / name, f"{REMOTE}/eval/{name}")
        if not self.options.routing:
            for name in ("shared-budget.ts", "budget.ts", "session-state.ts", "evaluation-transport.ts"):
                await environment.upload_file(ROOT / "src/routing" / name, f"{REMOTE}/src/routing/{name}")
        snapshot_dir = self.logs_dir / "router-inputs"
        snapshot_dir.mkdir(parents=True, exist_ok=True)
        policy = f"transport-policy-{self.options.model_pool}.json" if self.alternate else "transport-policy.json"
        if self.alternate:
            await environment.upload_file(ROOT / "eval" / policy, f"{REMOTE}/eval/{policy}")
            profile = f"{self.options.model_pool}.json"
            shutil.copyfile(ROOT / "config" / profile, snapshot_dir / profile)
        shutil.copyfile(ROOT / "eval" / policy, snapshot_dir / "transport-policy.json")
        metadata = runtime_manifest(ROOT, condition=self.condition,
                                    purpose=self.options.evaluation_purpose or "development")
        metadata["selectionId"] = self.options.selection_id
        (snapshot_dir / "runtime-manifest.json").write_text(json.dumps(metadata, indent=2) + "\n")
        installed = await self._detect_version(environment)
        if installed != "1.8.0":
            raise RuntimeError("Held-out runs require a verified Pi 1.8.0 installation.")
