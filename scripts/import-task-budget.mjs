// Offline migration of exported session accounting. Never makes HTTP requests.
import {readFileSync} from 'node:fs';
import {parseArgs} from 'node:util';
import {SharedBudget} from '../src/routing/shared-budget.ts';
import {taskBudgetUsed} from '../src/routing/budget.ts';
const {values,positionals}=parseArgs({options:{directory:{type:'string'},task:{type:'string'}},allowPositionals:true});
if(!values.directory || !values.task || !positionals.length) throw new Error('Provide --directory ABSOLUTE_PATH --task TASK_ID events.jsonl ...');
const sessions=positionals.map(path=>{
  const rows=readFileSync(path,'utf8').trim().split('\n').map(line=>JSON.parse(line));
  const sessionId=rows[0]?.taskId;
  if(!sessionId || rows.some(row=>row.schemaVersion!==1 || row.taskId!==sessionId || typeof row.type!=='string' || !row.type.startsWith('routed-harness-'))) throw new Error('Invalid exported session evidence.');
  const entries=rows.map(row=>({type:'custom',customType:row.type,data:row.data}));
  if(taskBudgetUsed(entries)===undefined) throw new Error('Cannot migrate unknown session accounting.');
  return {sessionId,entries};
});
const ledger=new SharedBudget(values.directory,values.task,0.5);
for(const {sessionId,entries} of sessions) ledger.reconcile(entries,sessionId);
const {taskId,usedUsd,retainedUsd,limitUsd}=ledger.snapshot();
console.log(JSON.stringify({taskId,usedUsd,retainedUsd,limitUsd,sessionsImported:sessions.length,overLimit:usedUsd>limitUsd,liveRequests:0}));
