import assert from 'node:assert/strict';
import { test } from "./_collect.mjs";
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,symlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {validateSubtaskSpec,runSubtask} from '../src/routing/subtask.ts';
import {validatePolicy} from '../src/routing/policy.ts';
import {readFileSync} from 'node:fs';
const policy=JSON.parse(readFileSync(new URL('../config/policy.json',import.meta.url),'utf8'));
const setup=t=>{const root=mkdtempSync(join(tmpdir(),'router-subtask-'));t.after(()=>rmSync(root,{recursive:true,force:true}));writeFileSync(join(root,'input.txt'),'Public fixture');return root;};
const spec={version:1,objective:'Inspect a fixture',acceptanceCriteria:['Explain the input'],files:['input.txt'],facts:['Read-only task']};
test('child specification is bounded, explicit and does not accept runtime controls or parent history',t=>{
 const root=setup(t);assert.deepEqual(validateSubtaskSpec(spec,root),spec);
 for(const extra of [{history:'hidden parent context'},{model:'cheap'},{budget:99},{sensitive:false}])assert.throws(()=>validateSubtaskSpec({...spec,...extra},root),/Invalid/);
 for(const extra of [{version:2},{acceptanceCriteria:[]},{facts:null},{objective:' '},{objective:'x'.repeat(9000)}])assert.throws(()=>validateSubtaskSpec({...spec,...extra},root),/Invalid/);
});
test('child files exclude credential stores, escapes and symlinks outside the work tree',t=>{
 const root=setup(t);mkdirSync(join(root,'.cache'));writeFileSync(join(root,'.env'),'dummy');writeFileSync(join(root,'.cache','secret'),'dummy');
 symlinkSync('/etc/hosts',join(root,'outside'));
 for(const file of ['.env','.cache/secret','outside','/etc/hosts','..'])assert.throws(()=>validateSubtaskSpec({...spec,files:[file]},root));
 assert.deepEqual(validateSubtaskSpec({...spec,files:['input.txt','./input.txt']},root).files,['input.txt']);
});
test('cancelled child cannot start a process or reserve a new budget',async t=>{
 const root=setup(t);await assert.rejects(runSubtask(spec,{signal:AbortSignal.abort(),budgetDirectory:root,taskId:'never',budgetLimitUsd:0.5}),/cancelled before launch/);
});
test('sub-task policy rejects unbounded output, requests, execution or specifications',()=>{
 for(const value of [{mode:'write'},{maxRequests:0},{maxRequests:11},{maxOutputTokens:99999},{timeoutMs:999999},{maxSpecBytes:0}])assert.throws(()=>validatePolicy({...policy,subtasks:{...policy.subtasks,...value}}),/Sub-tasks/);
});
test('timed-out child is reaped and saves an aborted result without losing shared accounting',async t=>{
 const root=setup(t);const cli=join(root,'fake-pi.cjs');
 writeFileSync(cli,'const rl=require("node:readline").createInterface({input:process.stdin});rl.on("line",l=>{const q=JSON.parse(l);process.stdout.write(JSON.stringify({type:"response",id:q.id,success:true,data:{}})+"\\n");});');
 const budget=join(root,'budgets');
 await assert.rejects(runSubtask({...spec,files:[]},{cwd:root,taskId:'timeout-test',budgetDirectory:budget,budgetLimitUsd:0.5,sensitive:false,engine:'rules',limits:{maxRequests:3,maxOutputTokens:2048,timeoutMs:200,maxSpecBytes:8192},cliPath:cli,extensionPath:cli}),/time limit/);
 const {readdirSync}=await import('node:fs');const run=readdirSync(join(budget,'subtasks'))[0];
 assert.equal(JSON.parse(readFileSync(join(budget,'subtasks',run,'result.json'),'utf8')).status,'aborted');
});
test('exhausted parent budget prevents even launching a child',async t=>{
 const root=setup(t);const {SharedBudget}=await import('../src/routing/shared-budget.ts');
 new SharedBudget(root,'exhausted',0.5).reserve('prior',0.5,'old-session');
 await assert.rejects(runSubtask(spec,{budgetDirectory:root,taskId:'exhausted',budgetLimitUsd:0.5}),/exhausted/);
});
