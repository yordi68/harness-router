import assert from 'node:assert/strict';
import { test } from "./_collect.mjs";
import {mkdtempSync,readFileSync,writeFileSync,mkdirSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {SharedBudget} from '../src/routing/shared-budget.ts';
const setup=t=>{const dir=mkdtempSync(join(tmpdir(),'router-shared-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));return dir;};
const entry=(kind,id,usd)=>({type:'custom',customType:`routed-harness-budget-${kind}`,data:{decisionId:id,usd}});
test('failed/aborted reservations survive a new session and exact shared ceiling is enforced',t=>{
  const dir=setup(t);const a=new SharedBudget(dir,'task',0.5);a.reserve('a',0.36,'session-a');
  const b=new SharedBudget(dir,'task',0.5);assert.throws(()=>b.reserve('b',0.36,'session-b'),/task_budget_limit/);
  b.reserve('b',0.14,'session-b');assert.equal(a.snapshot().usedUsd,0.5);assert.throws(()=>a.reserve('c',0.001,'session-c'),/task_budget_limit/);
  assert.equal(statSync(a.file).mode&0o777,0o600);
});
test('settled spend counts across sessions and duplicate/older settlements cannot reduce it',t=>{
  const dir=setup(t);const a=new SharedBudget(dir,'task',0.5);a.reserve('a',0.4,'a');a.settle('a',0.1,'a');a.settle('a',0,'a');
  const b=new SharedBudget(dir,'task',0.5);b.reserve('b',0.4,'b');assert.equal(b.snapshot().usedUsd,0.5);
  assert.throws(()=>b.settle('a',0,'b'),/unknown_reservation/);
  assert.throws(()=>b.reserve('a',0.1,'b'),/reservation_conflict/);
});
test('legacy import is idempotent, counts all sessions, preserves overspend and denies new work',t=>{
  const dir=setup(t);const a=new SharedBudget(dir,'task',0.5);
  a.reconcile([entry('reserved','old-a',0.36)],'a');a.reconcile([entry('reserved','old-a',0.36)],'a');
  a.reconcile([entry('reserved','old-b',0.36)],'b');assert.equal(a.snapshot().usedUsd,0.72);
  assert.throws(()=>a.reserve('new',0,'c'),/task_budget_limit/);
  assert.throws(()=>a.reconcile([entry('settled','orphan',0)],'c'),/local_ledger_unknown/);
});
test('corruption, missing ledger, changed limits and stale locks all fail closed',t=>{
  const dir=setup(t);const a=new SharedBudget(dir,'task',0.5);a.snapshot();
  mkdirSync(a.file+'.lock');assert.throws(()=>a.reserve('a',0.1,'a'),/ledger_locked/);rmSync(a.file+'.lock',{recursive:true});
  assert.throws(()=>new SharedBudget(dir,'task',1).snapshot(),/ledger_mismatch/);
  writeFileSync(a.file,'{broken');assert.throws(()=>a.snapshot(),/ledger_corrupt/);
  rmSync(a.file);assert.throws(()=>a.snapshot(),/ledger_missing/);
});
test('HTTP attempts remain capped after settlement, reload, errors and reinstantiation',t=>{
  const dir=setup(t);const a=new SharedBudget(dir,'task:http',0.5,3);
  for(let i=0;i<3;i++){a.reserve(`a${i}`,0.061,'a',true);a.settle(`a${i}`,0,'a');}
  const b=new SharedBudget(dir,'task:http',0.5,3);assert.equal(b.snapshot().requests,3);
  assert.throws(()=>b.reserve('fourth',0,'b',true),/http_request_limit/);
});
test('independent processes cannot race past the shared budget',async t=>{
  const dir=setup(t);const source=new URL('../src/routing/shared-budget.ts',import.meta.url).href;
  const code=`import {SharedBudget} from ${JSON.stringify(source)};try{new SharedBudget(process.argv[1],'race',0.5).reserve(process.argv[2],0.4,process.argv[2]);process.stdout.write('admitted');}catch(e){process.stdout.write(e.code);}`;
  const run=id=>new Promise((resolve,reject)=>{const p=spawn(process.execPath,['--experimental-strip-types','--input-type=module','-e',code,dir,id]);let out='';p.stdout.on('data',d=>out+=d);p.on('error',reject);p.on('exit',()=>resolve(out));});
  const outcomes=await Promise.all([run('a'),run('b')]);assert.equal(outcomes.filter(x=>x==='admitted').length,1,outcomes.join(','));
  assert.ok(outcomes.some(x=>['ledger_locked','task_budget_limit'].includes(x)));
  assert.equal(new SharedBudget(dir,'race',0.5).snapshot().usedUsd,0.4);
});

test('router refuses dispatch when shared-task configuration is missing',async t=>{
  const previous={task:process.env.ROUTER_TASK_ID,directory:process.env.ROUTER_BUDGET_DIR};
  delete process.env.ROUTER_TASK_ID;delete process.env.ROUTER_BUDGET_DIR;
  t.after(()=>{for(const [k,v] of [["ROUTER_TASK_ID",previous.task],["ROUTER_BUDGET_DIR",previous.directory]]){if(v===undefined)delete process.env[k];else process.env[k]=v;}});
  const {default:register}=await import('../src/index.ts');let router;const entries=[];
  register({on(){},registerCommand(){},registerProvider(){},registerVirtualModel(m){router=m;},appendEntry(customType,data){entries.push({type:'custom',customType,data});}});
  await assert.rejects(router.route({reason:'user',thinkingLevel:'off'},{sessionManager:{getEntries:()=>entries}}),/requires ROUTER_TASK_ID/);
  assert.equal(entries.at(-1).data.blocked,true);
});
test('sensitive floor and quota pause are shared across instances; resume preserves all allowances',t=>{
 const dir=setup(t);const a=new SharedBudget(dir,'paused-task',0.5);a.reserve('failed',0.061,'a');a.raiseSensitiveFloor();
 const pause=a.pauseForQuota('cloudflare-workers-ai','@cf/zai-org/glm-4.7-flash',3000,1000);
 const b=new SharedBudget(dir,'paused-task',0.5);assert.equal(b.snapshot().sensitive,true);assert.equal(b.snapshot().pause.id,pause.id);
 assert.throws(()=>b.reserve('next',0.061,'b'),/task_paused/);assert.throws(()=>b.resumeQuota(pause.id,0.061,2999),/retry_after_not_elapsed/);
 assert.throws(()=>b.resumeQuota(pause.id,0.5,3000),/task_budget_limit/);
 b.resumeQuota(pause.id,0.061,3000,{kind:"coding",tier:"higher",effort:"medium"});assert.equal(b.snapshot().usedUsd,0.061);assert.equal(b.snapshot().pause,null);assert.equal(b.snapshot().sensitive,true);
 assert.throws(()=>a.resumeQuota(pause.id,0,3000),/pause_changed/);
});

test('atomic reservations recheck a floor raised after another session planned cheap work',t=>{
 const dir=setup(t);const stale=new SharedBudget(dir,'floor-race',0.5);stale.snapshot();
 const other=new SharedBudget(dir,'floor-race',0.5);other.raiseSensitiveFloor('medium');
 assert.throws(()=>stale.reserve('cheap',0.01,'stale',false,{kind:'coding',tier:'economy',effort:'off'}),/shared_sensitive_floor/);
 assert.throws(()=>stale.reserve('too-low',0.01,'stale',false,{kind:'coding',tier:'higher',effort:'low'}),/shared_sensitive_floor/);
 stale.reserve('safe',0.01,'stale',false,{kind:'coding',tier:'higher',effort:'medium'});
 other.raiseSensitiveFloor('low');assert.equal(stale.snapshot().sensitiveMinimumEffort,'medium');
});

test('receipt publication holds the task lock and cannot mutate durable state',t=>{
  const dir=setup(t);const ledger=new SharedBudget(dir,'task',0.5);
  ledger.reserve('call',0.1,'session');
  ledger.pauseForQuota('google','fixture',null,1);
  const other=new SharedBudget(dir,'task',0.5);
  ledger.snapshot(snapshot=>{
    assert.throws(()=>other.snapshot(),/ledger_locked/);
    snapshot.pause.provider='changed';
    snapshot.entries[0].data.usd=0;
  });
  assert.equal(other.snapshot().pause.provider,'google');
  assert.equal(other.snapshot().usedUsd,0.1);
  assert.throws(()=>ledger.snapshot(()=>{throw new Error('publisher failed');}),/publisher failed/);
  assert.equal(other.snapshot().usedUsd,0.1);
});
