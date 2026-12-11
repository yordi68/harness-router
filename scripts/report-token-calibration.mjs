// Read saved traces only; never calls a provider or treats a heuristic as a cap.
import {readFileSync,writeFileSync} from 'node:fs';
import {parseArgs} from 'node:util';
const {values,positionals}=parseArgs({options:{output:{type:'string'}},allowPositionals:true});
if(!positionals.length || !values.output)throw new Error('Provide saved decisions.jsonl files and --output report.json');
const rows=[];
for(const path of positionals){
 for(const line of readFileSync(path,'utf8').trim().split('\n')){
  const row=JSON.parse(line),decision=row.decision;
  if(decision?.blocked || !Array.isArray(row.responses) || row.responses.length!==1)continue;
  const response=row.responses[0],usage=response.usage,estimate=decision.cacheComparison?.selected?.cache?.prefixTokensEstimate;
  if(!['stop','toolUse','length'].includes(response.stopReason) || response.aggregate || response.provider!==decision.model?.provider || response.model!==decision.model?.id ||
    !Number.isSafeInteger(estimate) || estimate<0 || !usage || !['input','cacheRead','cacheWrite'].every(k=>Number.isSafeInteger(usage[k])&&usage[k]>=0))continue;
  const reported=usage.input+usage.cacheRead+usage.cacheWrite;
  rows.push({file:path,decisionId:row.decisionId,provider:response.provider,model:response.model,estimatedInputTokens:estimate,reportedInputTokens:reported,
    signedErrorTokens:estimate-reported,absoluteRelativeError:reported>0?Math.abs(estimate-reported)/reported:null});
 }
}
const relative=rows.filter(r=>r.absoluteRelativeError!==null);
const report={evidence:'saved development provider usage; no new requests; Pi-normalized counts may conceal omitted fields',
 samples:rows.length,rows,meanAbsoluteErrorTokens:rows.length?rows.reduce((n,r)=>n+Math.abs(r.signedErrorTokens),0)/rows.length:null,
 meanAbsoluteRelativeError:relative.length?relative.reduce((n,r)=>n+r.absoluteRelativeError,0)/relative.length:null,
 calibrationAppliedToRouting:false,limitations:'Two repetitions of one public fixture are not independent tasks or enough to fit a tokenizer correction. Pi system/tool formatting and future tool-loadout changes affect drift. Shared budget uses full catalog capacities, not these estimates.'};
writeFileSync(values.output,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({samples:report.samples,meanAbsoluteErrorTokens:report.meanAbsoluteErrorTokens,meanAbsoluteRelativeError:report.meanAbsoluteRelativeError,liveCalls:0}));
