import assert from 'node:assert/strict';
import { test } from "./_collect.mjs";
import {googleToolContinuationAdapter, IMPORTED_TOOL_SIGNATURE} from '../src/providers/google-tool-continuation.ts';
const target = {provider:'google',id:'gemini-3.1-flash-lite',api:'google-generative-ai'};
const glm = (id='call|1', extra={}) => ({role:'assistant',provider:'cloudflare-workers-ai',model:'@cf/zai-org/glm-4.7-flash',api:'openai-completions',stopReason:'toolUse',content:[{type:'toolCall',id,name:'read',arguments:{path:'auth/note.txt'}}],...extra});
const payload = (id='call_1', extra={}) => ({model:target.id, config:{thinkingConfig:{thinkingLevel:'MEDIUM'}}, contents:[{role:'model',parts:[{functionCall:{id,name:'read',args:{path:'auth/note.txt'}},...extra}]},{role:'user',parts:[{functionResponse:{id,name:'read',response:{output:'POOL_OK_17'}}}]}]});

test('imported GLM tool calls gain a wire-only marker while arguments/results/config stay intact', () => {
  const messages = [glm()];
  const input = payload();
  const before = structuredClone({messages,input});
  const output = googleToolContinuationAdapter(target,messages)(input);
  assert.equal(output.contents[0].parts[0].thoughtSignature,IMPORTED_TOOL_SIGNATURE);
  assert.deepEqual(output.contents[0].parts[0].functionCall,input.contents[0].parts[0].functionCall);
  assert.strictEqual(output.contents[1],input.contents[1]);
  assert.strictEqual(output.config,input.config);
  assert.deepEqual({messages,input},before);
  assert.equal(googleToolContinuationAdapter(target,messages)(output),undefined);
});

test('native Google signed and unsigned calls are never given imported provenance', () => {
  const native = glm('call_1',{provider:target.provider,model:target.id,api:target.api});
  const adapt = googleToolContinuationAdapter(target,[native]);
  assert.equal(adapt(payload()),undefined);
  assert.equal(adapt(payload('call_1',{thoughtSignature:'Z29vZ2xl'})),undefined);
  assert.equal(googleToolContinuationAdapter(target,[glm()])(payload('call_1',{thoughtSignature:'preserve'})),undefined);
});

test('adapter requires matching model, call ID, name, arguments, and successful GLM provenance', () => {
  const adapt=googleToolContinuationAdapter(target,[glm()]);
  for (const input of [null,{}, {...payload(),model:'gemini-3.5-flash-lite'},payload('other')]) assert.equal(adapt(input),undefined);
  const changed=payload();changed.contents[0].parts[0].functionCall.args.path='other';assert.equal(adapt(changed),undefined);
  changed.contents[0].parts[0].functionCall.name='write';assert.equal(adapt(changed),undefined);
  for (const extra of [{stopReason:'error'},{stopReason:'aborted'},{provider:'other'},{api:'other'},{model:'other'}]) assert.equal(googleToolContinuationAdapter(target,[glm('call|1',extra)])(payload()),undefined);
  for (const other of [{...target,provider:'other'},{...target,api:'openai-completions'},{...target,id:'gemini-2.5-flash'}]) assert.equal(googleToolContinuationAdapter(other,[glm()]),undefined);
});

test('duplicate and normalized-colliding IDs do not bypass signature validation', () => {
  for (const messages of [[glm(),glm()],[glm(),glm('call_1')],[glm(),glm('call_1',{provider:'google',model:target.id,api:target.api})]]) {
    assert.equal(googleToolContinuationAdapter(target,messages)(payload()),undefined);
  }
});
