"""Summarize Harbor smoke evidence without printing prompts or credentials."""
import argparse
import json
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("job", type=Path)
args = parser.parse_args()
job = args.job
job_result = json.loads((job / "result.json").read_text())
trials = list(job.glob("*/result.json"))
if len(trials) != 1:
    raise SystemExit("Expected one finished trial result; the run may still be active.")
trial = trials[0].parent
result = json.loads(trials[0].read_text())
expected = (result.get("agent_info") or {}).get("model_info") or {}
expected_name = expected.get("name", "")
if "/" in expected_name:
    expected_provider, _, expected_id = expected_name.partition("/")
else:
    expected_provider, expected_id = expected.get("provider"), expected_name
snapshot_path = trial / "agent/router-inputs/request-routing.json"
routing_snapshot = json.loads(snapshot_path.read_text()) if snapshot_path.exists() else None
sessions = list((trial / "agent/pi/sessions").glob("*.jsonl"))
entries = []
for session in sessions:
    entries.extend(json.loads(line) for line in session.read_text().splitlines() if line.strip())
custom = [entry for entry in entries if entry.get("type") == "custom"]
startup = [entry["data"] for entry in custom if entry.get("customType") == "routed-harness-harbor-smoke"]
decisions = [entry["data"] for entry in custom if entry.get("customType") == "routed-harness-decision"]
responses = [entry["data"] for entry in custom if entry.get("customType") == "routed-harness-response"]
assistant = [entry["message"] for entry in entries if entry.get("type") == "message" and entry.get("message", {}).get("role") == "assistant"]
provider_errors = []
for message in assistant:
    if message.get("stopReason") == "error":
        try:
            error = json.loads(message.get("errorMessage", "{}" )).get("error", {})
            provider_errors.append({"code": error.get("code"), "status": error.get("status")})
        except (ValueError, AttributeError, TypeError):
            provider_errors.append({"code": None, "status": "unparsed error; inspect session privately"})
response_by_id = {response["decisionId"]: response for response in responses}
valid_assistant = bool(assistant) and all(
    message.get("provider") == expected_provider
    and message.get("model") == expected_id
    and message.get("thinkingLevel") == response.get("effort")
    for message, response in zip(assistant, responses)
)
valid_decisions = bool(decisions) and all(
    not decision["blocked"] and decision["reason"] != "direct"
    and decision["model"] == {"provider": expected_provider, "id": expected_id}
    and decision["id"] in response_by_id
    and response_by_id[decision["id"]]["effort"] == decision["chosenEffort"]
    for decision in decisions
)
valid_responses = bool(responses) and all(
    response["provider"] == expected_provider and response["model"] == expected_id
    and response["stopReason"] in ("stop", "toolUse", "length")
    for response in responses
)
successful_count = sum(response.get("stopReason") in ("stop", "toolUse", "length") for response in responses)
aborted_count = sum(response.get("stopReason") == "aborted" for response in responses)
routing_verified = (
    result.get("exception_info") is None
    and len(sessions) == 1 and len(startup) == 1
    and startup[0].get("selectedProvider") == "routed-harness"
    and startup[0].get("selectedModel") == "auto"
    and len(decisions) == len(responses) == len(assistant)
    and valid_decisions and valid_assistant and successful_count > 0
    and successful_count + aborted_count == len(responses)
)
summary = {
    "purpose": "Development integration smoke check; not a task-quality benchmark",
    "job": job.name,
    "trial": trial.name,
    "finishedAtUtc": result.get("finished_at"),
    "agent": result.get("agent_info"),
    "exceptionType": (result.get("exception_info") or {}).get("exception_type"),
    "verifierReward": (result.get("verifier_result") or {}).get("rewards"),
    "sessionFiles": [str(path.relative_to(job)) for path in sessions],
    "effectiveRoutingSnapshot": routing_snapshot,
    "startupEntries": len(startup),
    "routingDecisions": len(decisions),
    "responseRecords": len(responses),
    "assistantMessages": len(assistant),
    "successfulRoutedResponses": successful_count,
    "abortedResponseRecords": aborted_count,
    "successfulRoutingVerified": routing_verified,
    "strictDecisionCapPassed": 1 <= len(decisions) <= 3,
    "efforts": [response.get("effort") for response in responses],
    "providerErrors": provider_errors,
    "stopReasons": [response.get("stopReason") for response in responses],
    "usage": [response.get("usage") for response in responses],
    "costLabel": "Pi catalog estimates, not a verified bill; access uses the existing free-tier credential",
    "integrationPassed": (
        result.get("exception_info") is None
        and job_result["stats"]["n_completed_trials"] == 1
        and len(sessions) == 1 and len(startup) == 1
        and startup[0].get("selectedProvider") == "routed-harness"
        and startup[0].get("selectedModel") == "auto"
        and 1 <= len(decisions) <= 3
        and len(decisions) == len(responses) == len(assistant)
        and valid_decisions and valid_responses and valid_assistant
        and (result.get("agent_info") or {}).get("version") == "1.8.0"
    ),
}
print(json.dumps(summary, indent=2))
