// Run only with the network-disabled driver and synthetic credentials.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { runGuardedPi, loadTransportPolicy } from '../eval/guarded-pi.mjs';

const dir = process.env.PI_CODING_AGENT_DIR;
assert.equal(dir, '/tmp/router-google-openai');
assert.equal(process.env.OPENAI_API_KEY, undefined);
const token = 'sk-scripted-fixture-only';
mkdirSync(dir, {recursive:true});
writeFileSync(dir+'/auth.json', JSON.stringify({
  google:{type:'api_key', key:'scripted-google-fixture'},
  openai:{type:'api_key', key:token},
}), {mode:0o600});
writeFileSync(dir+'/settings.json', JSON.stringify({retry:{enabled:false}, compaction:{enabled:false}}));
mkdirSync('auth', {recursive:true});
const contents = 'SWITCH_OK_84';
writeFileSync('auth/note.txt', contents+'\n');
function stream(events) {
  return new Response(events.map(event=>'data: '+JSON.stringify(event)+'\n\n').join(''),
    {headers:{'content-type':'text/event-stream'}});
}
let calls = 0;
async function transport(request) {
  try {
    const body = await request.json();
    if (++calls === 1) {
      assert.match(request.url, /generativelanguage\.googleapis\.com.*gemini-3\.1-flash-lite/);
      assert.equal(request.headers.get('x-goog-api-key'), 'scripted-google-fixture');
      return stream([{candidates:[{index:0, content:{role:'model', parts:[{
        functionCall:{name:'read', args:{path:'auth/note.txt'}}, thoughtSignature:'fixture-signature',
      }]}, finishReason:'STOP'}], usageMetadata:{
        promptTokenCount:450, candidatesTokenCount:20, totalTokenCount:470, cachedContentTokenCount:0,
      }}]);
    }
    assert.equal(calls, 2);
    assert.equal(request.url, 'https://api.openai.com/v1/responses');
    assert.equal(request.headers.get('authorization'), 'Bearer '+token);
    assert.equal(body.model, 'gpt-5.4-mini');
    assert.equal(body.reasoning.effort, 'medium');
    assert.equal(body.max_output_tokens, 16384);
    const imported = body.input.find(item=>item.type==='function_call' && item.name==='read');
    assert.deepEqual(JSON.parse(imported.arguments), {path:'auth/note.txt'});
    const result = body.input.find(item=>item.type==='function_call_output' && item.call_id===imported.call_id);
    assert.ok(JSON.stringify(result.output).includes(contents));
    assert.ok(!JSON.stringify(body.input).includes('fixture-signature'));
    console.log(JSON.stringify({type:'fixture_observed', matchingToolResult:true, outputCap:16384,
      effort:body.reasoning.effort, foreignSignatureExcluded:true}));
    const item = {id:'msg_fixture', type:'message', role:'assistant', status:'completed',
      content:[{type:'output_text', text:contents, annotations:[]}]};
    const response = {id:'resp_fixture', object:'response', model:body.model, status:'completed', output:[item],
      usage:{input_tokens:600, output_tokens:20, total_tokens:620,
        input_tokens_details:{cached_tokens:100}, output_tokens_details:{reasoning_tokens:8}}};
    return stream([
      {type:'response.created', response:{id:response.id, status:'in_progress', model:response.model}},
      {type:'response.output_item.done', output_index:0, item},
      {type:'response.completed', response},
    ]);
  } catch (error) {
    console.error('Synthetic assertion failed', error.message);
    throw error;
  }
}
await runGuardedPi({transport, policy:{...loadTransportPolicy(), maxHttpRequests:2}});
