"""Derive metrics from hashed collected evidence; no inference or benchmark work."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import statistics
import re

try:
    from .collect_run import elapsed_ms, expected_effort, expected_model, latest_bundles, matches_task_name, sha256, transport_ledger_summary, verifier_outcome
    from .provenance import canonical_digest
except ImportError:
    from collect_run import elapsed_ms, expected_effort, expected_model, latest_bundles, matches_task_name, sha256, transport_ledger_summary, verifier_outcome
    from provenance import canonical_digest


def number(value):
    return type(value) in (int, float) and math.isfinite(value) and value >= 0


def count(value):
    return type(value) is int and value >= 0


def json_lines(path):
    return [json.loads(line) for line in path.read_text().splitlines() if line.strip()]


def correlate_coding_calls(admissions,assistants,model_pool=None):
    assigned={};unmatched=[]
    if model_pool=='openai-mini':
        physical={('openai','gpt-5.4-mini'):'openai',('openai','gpt-4o-mini'):'openai-mini'}
    elif model_pool=='google-openai':
        physical={('openai','gpt-5.4-mini'):'openai',('google','gemini-3.1-flash-lite'):'google'}
    else:
        physical={('cloudflare-workers-ai','@cf/zai-org/glm-4.7-flash'):'glm',('google','gemini-3.1-flash-lite'):'google'}
    for identity in [key for key,value in admissions.items() if value["model"]!="clef"]:
        admitted=admissions[identity]
        matches=[key for key,message in assistants.items() if physical.get((message.get('provider'),message.get('model')))==admitted['model']
                 and number(message.get('timestamp')) and number(message.get('durationMs')) and number(admitted.get('atMs'))
                 and message['timestamp']<=admitted['atMs']<=message['timestamp']+message['durationMs']]
        if len(matches)==1:assigned[matches[0]]=assistants[matches[0]]['durationMs']
        else:unmatched.append(identity)
    return list(assigned.values()),unmatched


def derive(directory):
    directory = Path(directory).resolve()
    manifest = json.loads((directory/'run.json').read_text())
    raw = directory/'raw'
    hashes = manifest['sourceFiles']
    for relative, expected in hashes.items():
        path = raw/relative
        if not path.resolve().is_relative_to(raw) or path.is_symlink() or sha256(path) != expected:
            raise ValueError('Collected raw source changed or escaped its archive')
    def checked(relative):
        if relative not in hashes:
            raise ValueError('Metric source is not in the collected hash manifest: '+relative)
        return raw/relative
    result = json.loads(checked('result.json').read_text())
    task, condition, purpose = (manifest[key] for key in ('taskId','condition','purpose'))
    if not matches_task_name(result.get('task_name'), task, purpose) or result.get('trial_name') != manifest.get('trialName'):
        raise ValueError('Collected trial identity does not match its raw result')
    if condition not in ('A','B','Best') or purpose not in ('development','heldout','heldout-followup'):
        raise ValueError('Unknown metric condition/purpose')
    config = (result.get('config') or {}).get('agent') or {}
    kwargs = config.get('kwargs') or {}
    if kwargs.get('evaluation_purpose') not in (None,purpose):
        raise ValueError('Run purpose changed after execution')
    issues = (['Best-only follow-up is outside the formal comparison'] if purpose=='heldout-followup' else [])
    model_pool=kwargs.get('model_pool')
    expected=expected_model(condition,purpose,model_pool)
    alternate=model_pool in ('google-openai','openai-mini')
    transport_source=f'eval/transport-policy-{model_pool}.json' if alternate else 'eval/transport-policy.json'
    if config.get('import_path')!='eval.harbor_heldout:HeldoutPi' or config.get('model_name')!=expected or kwargs.get('routing',False) is not (condition=='Best') or ((condition=='A' or alternate) and kwargs.get('reasoning_effort') != expected_effort(condition, model_pool)):
        issues.append('run is not the pinned evaluation configuration')
    if kwargs.get('evaluation_purpose') != purpose:
        issues.append('run purpose was not bound at execution')
    identity_path = 'agent/router-inputs/runtime-manifest.json'
    runtime = json.loads(checked(identity_path).read_text()) if identity_path in hashes else None
    if runtime:
        if runtime.get('selectionId')!=kwargs.get('selection_id'):
            raise ValueError('Runtime selection ID differs from the executed configuration')
        required={'src/index.ts','config/policy.json','config/request-routing.json','config/models.json',
                  'config/decision-engine.json',transport_source,'eval/harbor_heldout.py','eval/guarded-pi.mjs'}
        if alternate:
            required.add(f'config/{model_pool}.json')
        maps=[runtime.get(key) for key in ('sourceSha256','comparableSha256')]
        if runtime.get('schemaVersion')!=1 or any(not isinstance(mapping,dict) or not required<=set(mapping) for mapping in maps) or set(maps[0])!=set(maps[1]) or any(not isinstance(value,str) or re.fullmatch('[a-f0-9]{64}',value) is None for mapping in maps for value in mapping.values()):
            raise ValueError('Runtime provenance is missing required source hashes')
        if runtime.get('condition') != condition or runtime.get('purpose') != purpose or canonical_digest(runtime.get('comparableSha256')) != runtime.get('runtimeFingerprint'):
            raise ValueError('Runtime provenance does not match its condition/purpose/fingerprint')
        for name in hashes:
            if name.startswith('agent/router-inputs/'):
                basename=Path(name).name
                source=transport_source if basename=='transport-policy.json' else 'config/'+basename
                if source in runtime['sourceSha256'] and hashes[name] != runtime['sourceSha256'][source]:
                    raise ValueError('Copied configuration differs from runtime provenance')
    else:
        issues.append('runtime provenance missing')
    audit_name = 'agent/router-budget/http-events.jsonl'
    audit = json_lines(checked(audit_name)) if audit_name in hashes else []
    admissions, usages, endings, settlements = {}, {}, {}, {}
    starts=[]
    for event in audit:
        kind=event.get('kind')
        if kind=='guard_ready':
            starts.append(event);continue
        table={'http_admitted':admissions,'http_usage':usages,'http_end':endings,'http_settled':settlements}.get(kind)
        if table is not None:
            identity=event.get('requestId')
            if not isinstance(identity,str) or not identity or identity in table:
                raise ValueError('Missing or duplicate HTTP metric event identity')
            table[identity]=event
    if (set(usages)|set(endings)|set(settlements)) - set(admissions):
        raise ValueError('HTTP metric event has no admitted request')
    allowed=({'A':{'openai'}, 'B':{'google'}, 'Best':{'google','openai'}} if alternate else
             {'A':{'google'}, 'B':{'glm'}, 'Best':{'glm','google','clef'}})[condition]
    if model_pool=='openai-mini':
        allowed={'A':{'openai'}, 'B':{'openai-mini'}, 'Best':{'openai', 'openai-mini'}}[condition]
    if any(event.get('model') not in allowed or not number(event.get('reservedUsd')) for event in admissions.values()):
        raise ValueError('HTTP admission violates the labelled pinned condition')
    if not admissions:
        issues.append('no admitted model requests recorded')
    if not starts or any(event.get('condition')!=condition or event.get('purpose')!=purpose or event.get('evidenceKind')!='provider' or event.get('selectionId')!=kwargs.get('selection_id') for event in starts):
        issues.append('native provider evidence is missing or scripted')
    ledger_relative='agent/router-budget/'+hashlib.sha256((str(result.get('trial_name'))+':transport').encode()).hexdigest()+'.json'
    ledger=None; calls={}
    if ledger_relative in hashes:
        ledger=transport_ledger_summary(checked(ledger_relative),str(result['trial_name'])+':transport')
        if ledger:
            calls={call['id']:call for call in json.loads(checked(ledger_relative).read_text())['calls']}
    if ledger is None or set(calls)!=set(admissions) or ledger['requests']!=len(admissions):
        issues.append('transport admissions do not reconcile with the terminal ledger')
    valid_usages={}
    for identity,event in usages.items():
        usage=event.get('usage') or {}
        if event.get('model')!=admissions[identity]['model'] or not all(count(usage.get(key)) for key in ('input','output','cache')) or usage['cache']>usage['input'] or type(usage.get('cacheReported')) is not bool:
            raise ValueError('Invalid provider-reported usage event')
        valid_usages[identity]=usage
    latency=[]
    for identity,event in endings.items():
        if event.get('model')!=admissions[identity]['model'] or not number(event.get('elapsedMs')):
            raise ValueError('Invalid HTTP latency event')
        latency.append(event['elapsedMs'])
    profile_name='agent/router-inputs/transport-policy.json'
    profile=json.loads(checked(profile_name).read_text()) if profile_name in hashes else None
    if profile is not None and profile.get('profile')!=model_pool:
        raise ValueError('Transport profile does not match the executed model pool')
    if alternate and admissions:
        if not profile or profile.get('version') not in ('1.1.0','1.2.0') or any(event.get('policyVersion')!=profile['version'] for event in starts):
            raise ValueError('Missing or inconsistent Google/OpenAI transport policy')
        for identity,event in admissions.items():
            if event['model'] not in ('openai','openai-mini'):
                continue
            cap=event.get('maxOutputTokens')
            if not count(cap) or not 16<=cap<=16384 or valid_usages.get(identity,{}).get('output',0)>cap:
                raise ValueError('Invalid OpenAI output capacity')
    base_input=cached_input=output=0.0
    for identity,event in settlements.items():
        usage=valid_usages.get(identity)
        price=(profile or {}).get('models',{}).get(admissions[identity]['model'])
        if not usage or not price or not all(number(price.get(key)) for key in ('inputUsdPerMillion','outputUsdPerMillion')):
            raise ValueError('Settled estimate lacks matching usage and prices')
        cached=0.0
        if usage['cache']:
            if not usage['cacheReported'] or not number(price.get('cachedInputUsdPerMillion')):
                raise ValueError('Settled estimate lacks a verified cache count or price')
            cached=usage['cache']*price['cachedInputUsdPerMillion']/1e6
        a=(usage['input']-usage['cache'])*price['inputUsdPerMillion']/1e6
        b=usage['output']*price['outputUsdPerMillion']/1e6
        claimed=event.get('estimatedUsd')
        if not number(claimed) or not math.isclose(claimed,a+cached+b,rel_tol=1e-10,abs_tol=1e-12) or identity not in calls or calls[identity].get('settledUsd')!=claimed:
            raise ValueError('Cost estimate does not reconcile with usage/prices/ledger')
        base_input+=a;cached_input+=cached;output+=b
    subtotal=base_input+cached_input+output
    cost_complete=bool(admissions) and ledger is not None and not ledger['retainedUsd'] and set(settlements)==set(admissions) and set(calls)==set(admissions)
    coding=[identity for identity,event in admissions.items() if event['model']!='clef']
    coding_usage=[valid_usages[identity] for identity in coding if identity in valid_usages]
    cache_complete=bool(coding) and len(coding_usage)==len(coding) and all(usage['cacheReported'] for usage in coding_usage)
    cache_input=sum(usage['input'] for usage in coding_usage)
    cache_read=sum(usage['cache'] for usage in coding_usage)
    traces=[];expected_decisions={};sessions=0;assistants={}
    for name in hashes:
        if (name.startswith('agent/pi/') or name.startswith('agent/router-budget/subtasks/') and '/sessions/' in name) and name.endswith('.jsonl'):
            sessions+=1
            for entry in json_lines(checked(name)):
                message=entry.get('message') or {}
                if entry.get('type')=='message' and message.get('role')=='assistant' and isinstance(entry.get('id'),str):
                    identity=entry['id']
                    if identity in assistants and assistants[identity]!=message:
                        raise ValueError('Conflicting assistant message copies')
                    assistants[identity]=message
                if entry.get('type')=='custom' and entry.get('customType')=='routed-harness-decision':
                    decision=entry.get('data') or {};identity=decision.get('id')
                    if identity in expected_decisions and expected_decisions[identity]!=decision:
                        raise ValueError('Conflicting routing decision copies')
                    expected_decisions[identity]=decision
    coding_latencies,unmatched=correlate_coding_calls(admissions,assistants,model_pool)
    coding_latency_complete=bool(coding) and not unmatched
    for path in (raw/'agent/router-budget/evidence').glob('*/route-*/*'):
        if path.is_file() and str(path.relative_to(raw)) not in hashes:
            raise ValueError('Unhashed routing export added to archive')
    for receipt_path in latest_bundles(raw):
        checked(str(receipt_path.relative_to(raw)))
        path=receipt_path.parent/'decisions.jsonl'
        checked(str(path.relative_to(raw)))
        traces.extend(json_lines(path))
    ids=[row.get('decisionId') for row in traces]
    if any(not isinstance(identity,str) for identity in ids) or len(ids)!=len(set(ids)):
        raise ValueError('Invalid or duplicate exported decision')
    if any(row.get('decision')!=expected_decisions[row['decisionId']] for row in traces if row['decisionId'] in expected_decisions):
        raise ValueError('Exported decision disagrees with raw Pi session')
    engine=runtime.get('engine') if runtime and condition=='Best' else None
    trace_complete=bool(traces) and bool(expected_decisions) and sessions>0 and set(expected_decisions)<=set(ids)
    if condition=='Best':
        if not trace_complete:issues.append('Best decision trace coverage is incomplete')
        for row in traces:
            if row.get('decision',{}).get('blocked') is True:continue
            engines=row.get('engineCalls') or []
            if not engines or any(call.get('selectedEngine')!=engine for call in engines):
                issues.append('Best used a missing or different engine');break
    switches=sum(row.get('decision',{}).get('switched') is True and row.get('decision',{}).get('blocked') is not True for row in traces) if trace_complete and condition=='Best' else 0 if condition in ('A','B') and config.get('import_path')=='eval.harbor_heldout:HeldoutPi' else None
    effort_changes=sum(isinstance(row.get('decision',{}).get('previousEffort'),str) and isinstance(row['decision'].get('chosenEffort'),str) and row['decision']['previousEffort']!=row['decision']['chosenEffort'] and row['decision'].get('blocked') is not True for row in traces) if trace_complete and condition=='Best' else 0 if switches==0 and condition in ('A','B') else None
    outcome=verifier_outcome(result)
    if outcome['status']=='unknown':issues.append('independent verifier outcome is unknown')
    if condition=='Best' and engine not in (('rules','failure-evidence') if alternate else ('rules','clef-flash')):issues.append('Best engine is unbound')
    timing=result.get('agent_execution') or {}
    return {**({'modelPool':model_pool} if alternate else {}),'schemaVersion':1,'derivationVersion':'1.0.0','taskId':task,'condition':condition,'purpose':purpose,'engine':engine,'selectionId':kwargs.get('selection_id'),
            'verifierOutcome':outcome,'agentExecutionStarted':bool(timing.get('started_at')),'runtimeFingerprint':runtime.get('runtimeFingerprint') if runtime else None,
            'harborReportedUsage':{key:(result.get('agent_result') or {}).get(key) for key in ('n_input_tokens','n_cache_tokens','n_output_tokens')},
            'harborCatalogEstimateUsd':(result.get('agent_result') or {}).get('cost_usd'),
            'usage':{'knownInputTokens':sum(u['input'] for u in valid_usages.values()),'knownOutputTokens':sum(u['output'] for u in valid_usages.values()),
                     'reportedCalls':len(valid_usages),'unknownCalls':len(admissions)-len(valid_usages) if starts else None,'admittedHttpCalls':len(admissions) if starts else None,
                     'codingInputTokensObserved':cache_input,'codingCacheReadTokensObserved':cache_read,
                     'cacheCountersComplete':cache_complete,'codingCacheHitRate':cache_read/cache_input if cache_complete and cache_input else None},
            'catalogEstimates':{**({'settledCachedInputUsd':cached_input} if alternate else {}),
                                'settledBaseInputEquivalentUsd':base_input,'settledOutputUsd':output,'knownSettledSubtotalUsd':subtotal,
                                'complete':cost_complete,'totalUsd':subtotal if cost_complete else None,
                                'retainedAllowanceUsd':ledger['retainedUsd'] if ledger else None,
                                'basis':'published input/output estimates; all unreported-cache input priced at base; not amounts paid'},
            'paidCost':None,'paidCostReason':'No attributable provider billing/free-tier settlement evidence was supplied',
            'timing':{'codingCallLatenciesMs':coding_latencies,'codingCallLatencyComplete':coding_latency_complete,
                      'medianCodingCallLatencyMs':statistics.median(coding_latencies) if coding_latency_complete else None,
                      'unmatchedCodingHttpAttempts':len(unmatched) if starts else None,
                      'codingLatencyBasis':'Pi assistant.durationMs for uniquely time/model-correlated admitted coding requests; one logical message may include SDK retries',
                      'httpAttemptLatenciesMs':latency,'medianHttpAttemptLatencyMs':statistics.median(latency) if latency else None,
                      'unknownHttpAttempts':len(admissions)-len(latency) if starts else None,
                      'basis':'HTTP admission to wire completion/failure/cancellation; includes retries and hosted decisions, excludes retry backoff',
                      'taskWallClockMs':elapsed_ms(result.get('started_at'),result.get('finished_at')),
                      'agentWallClockMs':elapsed_ms(timing.get('started_at'),timing.get('finished_at'))},
            'switches':{'committedPhysicalModelSwitches':switches,'committedRoutingEffortChanges':effort_changes,'traceDecisions':len(traces),'complete':trace_complete if condition=='Best' else switches==0},
            'selectionEligible':not issues,'eligibilityIssues':list(dict.fromkeys(issues)),
            'provenance':{'collectedRunSha256':sha256(directory/'run.json'),'rawResultSha256':hashes['result.json'],'taskChecksum':result.get('task_checksum'),'rawSourceSha256':hashes}}


def aggregate(runs, *, purpose, task_ids, heldout=Path(__file__).resolve().parents[1]/"HELDOUT.md", selection=None, root=Path(__file__).resolve().parents[1]):
    if purpose not in ('development','heldout') or not task_ids or len(task_ids)!=len(set(task_ids)):
        raise ValueError('Explicit purpose and unique task IDs required')
    official=[line.split(':',1)[0].strip() for line in Path(heldout).read_text().splitlines() if line.strip()]
    if purpose=='heldout' and task_ids!=official:
        raise ValueError('Held-out report must cover the unchanged official task list in order')
    if purpose=='development' and set(task_ids)&set(official):
        raise ValueError('Development data cannot include an official held-out ID')
    selected=None
    if purpose=='heldout':
        if selection is None:raise ValueError('Held-out reporting requires a verified development selection record')
        try:
            from .select_engine import verify_selection
        except ImportError:
            from select_engine import verify_selection
        selected=verify_selection(selection,root=root)
    elif selection is not None:raise ValueError('Development reporting cannot use a held-out freeze')
    matrix={}
    for path in runs:
        metric=derive(path)
        if selected:
            if metric.get('modelPool')!=selected.get('modelPool') or metric['selectionId']!=selected['selectionId']:
                raise ValueError('Held-out run was not bound to the chosen development selection')
            if metric['runtimeFingerprint'] is not None and metric['runtimeFingerprint']!=selected['runtimeFingerprint']:
                raise ValueError('Held-out runtime changed after development selection')
            if metric['runtimeFingerprint'] is None and metric['agentExecutionStarted']:
                raise ValueError('Executed held-out run is missing its runtime provenance')
            if 'run is not the pinned evaluation configuration' in metric['eligibilityIssues'] or 'run purpose was not bound at execution' in metric['eligibilityIssues']:
                raise ValueError('Held-out run does not match the purpose-bound pinned condition')
            if metric['usage']['admittedHttpCalls'] and 'native provider evidence is missing or scripted' in metric['eligibilityIssues']:
                raise ValueError('Scripted or unbound provider evidence cannot be published as held-out evaluation')
            if metric['condition']=='Best' and metric['usage']['admittedHttpCalls'] and not metric['switches']['complete']:
                raise ValueError('Dispatched Best requests are missing their required decision traces')
            if metric['condition']=='Best' and metric['engine'] not in (None,selected['selectedEngine']):
                raise ValueError('Held-out Best engine differs from development selection')
        key=(metric['condition'],metric['taskId'])
        if metric['purpose']!=purpose or metric['taskId'] not in task_ids or key in matrix:
            raise ValueError('Duplicate, extra or mixed-purpose evaluation run')
        matrix[key]=metric
    expected={(condition,task) for condition in ('A','B','Best') for task in task_ids}
    if set(matrix)!=expected:raise ValueError('Every task requires exactly one A, B and Best run')
    if len({metric.get('modelPool') for metric in matrix.values()})!=1:
        raise ValueError('Cannot compare runs from different model pools')
    if purpose=='heldout':
        for task in task_ids:
            checksums={matrix[condition,task]['provenance']['taskChecksum'] for condition in ('A','B','Best')}
            if len(checksums)!=1 or None in checksums or '' in checksums:
                raise ValueError('Held-out conditions used different or missing task checksums')
    rows=[]
    for condition in ('A','B','Best'):
        items=[matrix[condition,task] for task in task_ids]
        latencies=[value for item in items for value in item['timing']['httpAttemptLatenciesMs']]
        logical=[value for item in items for value in item['timing']['codingCallLatenciesMs']]
        logical_complete=all(item['timing']['codingCallLatencyComplete'] for item in items)
        passed=sum(item['verifierOutcome']['status']=='passed' for item in items)
        costs=[item['catalogEstimates']['totalUsd'] for item in items]
        complete_cost=all(value is not None for value in costs)
        cache_complete=all(item['usage']['cacheCountersComplete'] for item in items)
        cache_input=sum(item['usage']['codingInputTokensObserved'] for item in items)
        cache_read=sum(item['usage']['codingCacheReadTokensObserved'] for item in items)
        switches=[item['switches']['committedPhysicalModelSwitches'] for item in items]
        efforts=[item['switches']['committedRoutingEffortChanges'] for item in items]
        rows.append({'condition':condition,'tasksPassed':passed,'tasksTotal':len(task_ids),
                     'unknownOutcomes':sum(item['verifierOutcome']['status']=='unknown' for item in items),
                     'paidCostPerPassedTask':None,'paidCostSplitUsd':{'cachedInput':None,'uncachedInput':None,'output':None},
                     'catalogEstimatedCostPerPassedTaskUsd':sum(costs)/passed if complete_cost and passed else None,
                     'codingCacheHitRate':cache_read/cache_input if cache_complete and cache_input else None,
                     'medianCodingCallLatencyMs':statistics.median(logical) if logical_complete and logical else None,
                     'unmatchedCodingHttpAttempts':sum(item['timing']['unmatchedCodingHttpAttempts'] for item in items) if all(item['timing']['unmatchedCodingHttpAttempts'] is not None for item in items) else None,
                     'medianHttpAttemptLatencyMs':statistics.median(latencies) if latencies else None,
                     'unknownHttpAttempts':sum(item['timing']['unknownHttpAttempts'] for item in items) if all(item['timing']['unknownHttpAttempts'] is not None for item in items) else None,
                     'taskWallClockMs':{item['taskId']:item['timing']['taskWallClockMs'] for item in items},
                     'committedPhysicalModelSwitches':sum(switches) if all(value is not None for value in switches) else None,
                     'committedRoutingEffortChanges':sum(efforts) if all(value is not None for value in efforts) else None})
    engines={matrix['Best',task]['engine'] for task in task_ids if matrix['Best',task]['engine'] is not None}
    if len(engines)>1:raise ValueError('Best changed engine between evaluated tasks')
    worse=[task for task in task_ids if matrix['A',task]['verifierOutcome']['status']=='passed' and matrix['Best',task]['verifierOutcome']['status']=='failed']
    unknown=[task for task in task_ids if matrix['A',task]['verifierOutcome']['status']=='passed' and matrix['Best',task]['verifierOutcome']['status']=='unknown']
    return {'schemaVersion':1,'purpose':purpose,'taskIds':task_ids,'rows':rows,'bestFailedWhereAPassed':worse,'bestUnknownWhereAPassed':unknown,'bestEngine':selected['selectedEngine'] if selected else next(iter(engines)) if engines else None,
            'selectionId':selected['selectionId'] if selected else None,'developmentFreezeVerified':selected is not None,
            'runs':[matrix[condition,task] for condition in ('A','B','Best') for task in task_ids],
            'limitations':['Paid prices/costs are unknown; catalog estimates and retained allowances are not bills.',
                           'Cache hit rate is unknown when any coding call omits a cache counter or usage.',
                           'Held-out figures are bound to the verified development selection and frozen runtime.' if selected else 'Development figures do not declare a measured held-out winner.',
                           'Coding-call latency uses Pi durations with unique time/model correlation; ambiguous or absent correlations make the full median unknown.',
                           'HTTP latency is also pooled across observed attempts, including retries/hosted decisions; unknown attempts are counted separately.']}


def render(report):
    value=lambda item:'unknown' if item is None else f'{item:.6g}'
    matrix={(item['condition'],item['taskId']):item for item in report['runs']}
    pool=report['runs'][0].get('modelPool')
    pinned={
        'google-openai': 'A pins GPT-5.4 mini at default effort. B pins Gemini 3.1 Flash-Lite at default effort.',
        'openai-mini': 'A pins GPT-5.4 mini at low effort. B pins GPT-4o mini with effort off.',
    }.get(pool, 'A pins Gemini 3.1 Flash-Lite at default effort. B pins GLM-4.7-Flash.')
    lines=['# '+('Held-out results' if report['purpose']=='heldout' else 'Development results'),'',
           pinned+' Best uses '+(report['bestEngine'] or 'unknown')+'.','',
           'Task order for outcomes and wall times: '+', '.join(report['taskIds'])+'.','',
           '| Condition | Passed/total | Paid $/pass (cached / uncached / output) | Catalog estimate $/pass | Coding cache hit | Median coding LLM call ms | Median HTTP attempt ms | Outcome and wall ms (in order) | Routing switches (model / effort) |',
           '|---|---|---|---|---|---|---|---|---|']
    for row in report['rows']:
        lines.append('| '+' | '.join([row['condition'],f"{row['tasksPassed']}/{row['tasksTotal']} ({row['unknownOutcomes']} unknown)",('unknown / unknown / unknown' if row['tasksPassed'] else 'undefined / undefined / undefined'),
            value(row['catalogEstimatedCostPerPassedTaskUsd']) if row['tasksPassed'] else 'undefined',value(row['codingCacheHitRate']*100)+'%' if row['codingCacheHitRate'] is not None else 'unknown',value(row['medianCodingCallLatencyMs']),value(row['medianHttpAttemptLatencyMs'])+' ('+value(row['unknownHttpAttempts'])+' unmeasured)',
            ', '.join(matrix[row['condition'],task]['verifierOutcome']['status']+' '+value(row['taskWallClockMs'][task]) for task in report['taskIds']),value(row['committedPhysicalModelSwitches'])+' / '+value(row['committedRoutingEffortChanges'])])+' |')
    lines+=['','Best failed where A passed: '+(', '.join(report['bestFailedWhereAPassed']) or 'none in the recorded verifier outcomes')+'.',
            'Best outcome unknown where A passed: '+(', '.join(report['bestUnknownWhereAPassed']) or 'none')+'.','']+report['limitations']
    if any(row['tasksPassed']==0 for row in report['rows']):
        lines+=['','Cost per pass is undefined for any configuration with zero passes.']
    if report['purpose']=='heldout':
        lines+=['','Wall times include setup and provider waits. A short failed run can reflect an early stop.']
    slower=[]
    for task in report['taskIds']:
        pinned=matrix['A',task]['timing']['taskWallClockMs']
        routed=matrix['Best',task]['timing']['taskWallClockMs']
        if pinned is not None and routed is not None and routed>pinned:
            slower.append(f'{task} (+{(routed-pinned)/1000:.2f} s)')
    if slower:
        lines+=['','Best took longer than A on '+', '.join(slower)+'. Wall time includes failed attempts and setup.']
    return '\n'.join(lines)+'\n'


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('run',type=Path,nargs='+')
    parser.add_argument('--output',type=Path,help='Write derived JSON without overwriting')
    parser.add_argument('--output-md',type=Path,help='Write a complete A/B/Best matrix table')
    parser.add_argument('--purpose',choices=['development','heldout'])
    parser.add_argument('--task-list',type=Path)
    parser.add_argument('--selection',type=Path,help='Verified development selection required for held-out reporting')
    args=parser.parse_args()
    if args.purpose:
        if not args.task_list:parser.error('--task-list is required for a matrix report')
        ids=[line.split(':',1)[0].strip() for line in args.task_list.read_text().splitlines() if line.strip()]
        metric=aggregate(args.run,purpose=args.purpose,task_ids=ids,selection=args.selection)
    else:
        if len(args.run)!=1 or args.output_md:parser.error('Use --purpose and --task-list for matrix reporting')
        metric=derive(args.run[0])
    if args.output_md and args.purpose=='development' and args.output_md.resolve()==Path(__file__).resolve().parents[1]/'RESULTS.md':
        raise ValueError('Development metrics cannot be written to RESULTS.md')
    for path in [args.output,args.output_md]:
        if path and path.exists():raise FileExistsError('Preserve existing reports; choose a new output path')
    text=json.dumps(metric,indent=2,allow_nan=False)+'\n'
    if args.output:
        with args.output.open('x') as output:output.write(text)
    else:print(text,end='')
    if args.output_md:
        with args.output_md.open('x') as output:output.write(render(metric))


if __name__=='__main__':main()
