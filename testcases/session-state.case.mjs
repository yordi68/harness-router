import assert from 'node:assert/strict';
import { test } from "./_collect.mjs";
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {worktreeRevision,initialSignalState,restoreSignalState,classifyQuotaError,retryAfterTime} from '../src/routing/session-state.ts';
const limits={maxFiles:100,maxBytes:10000,ignoredDirectories:['.git','node_modules','.cache'],ignoredFiles:[]};
const setup=t=>{const d=mkdtempSync(join(tmpdir(),'router-revision-'));t.after(()=>rmSync(d,{recursive:true,force:true}));writeFileSync(join(d,'source.txt'),'v1');return d;};
const saved=(state,version='test')=>({type:'custom',customType:'routed-harness-signals',data:{schemaVersion:1,policyVersion:version,state}});
test('revision checks ignore private stores and detect external code changes',t=>{
 const cwd=setup(t);const first=worktreeRevision(cwd,limits);assert.match(first.digest,/^[a-f0-9]{64}$/);
 writeFileSync(join(cwd,'.env'),'dummy-never-read');mkdirSync(join(cwd,'.cache'));writeFileSync(join(cwd,'.cache','artifact'),'ignored');
 assert.equal(worktreeRevision(cwd,limits).digest,first.digest);
 writeFileSync(join(cwd,'source.txt'),'v2');assert.notEqual(worktreeRevision(cwd,limits).digest,first.digest);
});
test('test-run artifacts do not invalidate a fresh pass while source edits do',t=>{
 const cwd=setup(t);const artifacts=limits;
 const first=worktreeRevision(cwd,artifacts);
 writeFileSync(join(cwd,'junit.xml'),'<testsuite/>');writeFileSync(join(cwd,'coverage.xml'),'<coverage/>');
 assert.equal(worktreeRevision(cwd,artifacts).digest,first.digest);
 writeFileSync(join(cwd,'result.xml'),'<result/>');assert.notEqual(worktreeRevision(cwd,artifacts).digest,first.digest);
 writeFileSync(join(cwd,'source.txt'),'v2');assert.notEqual(worktreeRevision(cwd,artifacts).digest,first.digest);
});
test('revision limits and symlinks produce unknown freshness rather than a false pass',t=>{
 const cwd=setup(t);assert.equal(worktreeRevision(cwd,{...limits,maxBytes:1}).digest,null);
 symlinkSync('/etc/hosts',join(cwd,'outside'));assert.equal(worktreeRevision(cwd,limits).reason,'symlink_outside_revision_scope');
});
test('reload and tree restoration use all-session chronology and retain a verified fresh pass',t=>{
 const cwd=setup(t),revision=worktreeRevision(cwd,limits);
 const state={...initialSignalState(),toolFailureStreak:2,testFailureStreak:2,testFailuresInWindow:2,latestTestPassed:true,testRevision:revision.digest,successfulTurns:3};
 const restored=restoreSignalState([saved(state)],'test',revision).state;assert.deepEqual(restored,state);
 const last={...state,testFailureStreak:3,testFailuresInWindow:3};assert.equal(restoreSignalState([saved(state),saved(last)],'test',revision).state.testFailureStreak,3);
});
test('changed work, changed policy and unfinished tests retain failures but invalidate recovery evidence',t=>{
 const cwd=setup(t),revision=worktreeRevision(cwd,limits);
 const state={...initialSignalState(),testFailureStreak:2,latestTestPassed:true,testRevision:revision.digest,successfulTurns:3};
 for(const [entry,version,rev] of [[saved(state),'new-policy',revision],[saved(state),'test',{...revision,digest:null}],[saved({...state,pendingTests:[{id:'test-1',digest:revision.digest,mutationEpoch:0}]}),'test',revision]]){
  const restored=restoreSignalState([entry],version,rev).state;assert.equal(restored.testFailureStreak,2);assert.equal(restored.latestTestPassed,undefined);assert.equal(restored.successfulTurns,0);
 }
 assert.throws(()=>restoreSignalState([saved({...state,testFailureStreak:-1})],'test',revision),/Invalid persisted/);
});
test('legacy decisions recover known failures and effort locks without inventing fresh tests',()=>{
 const rows=[{type:'custom',customType:'routed-harness-decision',data:{reason:'user',signals:{testFailureStreak:3,testFailuresInWindow:3,successfulTurns:9,latestTestPassed:true}}},{type:'custom',customType:'routed-harness-effort-increased',data:{}}];
 const state=restoreSignalState(rows,'test',{digest:null,reason:'unknown',files:0,bytes:0}).state;
 assert.equal(state.testFailureStreak,3);assert.equal(state.testFailuresInWindow,0);assert.equal(state.earlyEscalationAvailable,false);assert.equal(state.latestTestPassed,undefined);assert.equal(state.successfulTurns,0);
});
test('quota classification only uses error/status evidence and Retry-After is a hint, not inferred reset',()=>{
 assert.ok(classifyQuotaError('429 RESOURCE_EXHAUSTED'));assert.ok(classifyQuotaError('rate_limit'));assert.equal(classifyQuotaError('invalid signature'),false);
 assert.equal(retryAfterTime({'Retry-After':'2'},1000),3000);assert.equal(retryAfterTime({'retry-after':'invalid'},1000),null);assert.equal(retryAfterTime({},1000),null);
 assert.equal(retryAfterTime({'retry-after':'Wed, 21 Oct 2015 07:28:00 GMT'},0),1445412480000);
});
