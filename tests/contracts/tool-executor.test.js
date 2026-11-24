import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCapabilityRegistry} from '@agent-workflow/runtime/capabilities';
import {createToolExecutor} from '@agent-workflow/runtime/tools';
const provider={id:'tool',version:'1',effect:'read',description:'Get a string value',inputSchema:{type:'object',required:['value'],properties:{value:{type:'string'}},additionalProperties:false},outputSchema:{type:'string'},execute:async input=>input.value};
function setup(p=provider){const registry=createCapabilityRegistry({providers:[p],bindings:{read:{id:p.id,version:p.version}}});return {registry,executor:createToolExecutor({run:{id:'run',calls:[],capabilities:registry.snapshot(['read'])},node:{id:'stage'},worker:{requires:['read']},registry,visit:0,allowed:async()=>{},persist:async()=>{}})};}
test('input schema errors stop before invoking the provider',async()=>{
 let calls=0;const {executor}=setup({...provider,execute:async()=>{calls++;return 'value';}});
 await assert.rejects(()=>executor.call('read',{value:3},{key:'bad'}),{code:'TOOL_CONTRACT_FAILED'});assert.equal(calls,0);
});
test('invalid tool output cannot become resolved evidence',async()=>{
 const {executor}=setup({...provider,execute:async()=>42});
 await assert.rejects(()=>executor.call('read',{value:'ok'},{key:'bad-output'}),{code:'TOOL_CONTRACT_FAILED'});assert.deepEqual(executor.evidence(),[]);
});
test('inspector read-only restriction uses the pinned provider at the sole execution boundary',async()=>{
 const {executor}=setup({...provider,effect:'write'});
 await assert.rejects(()=>executor.call('read',{value:'ok'},{key:'write',readOnly:true}),{code:'INSPECTOR_WRITE_DENIED'});
});
test('same id and version with changed implementation cannot satisfy an old binding digest',()=>{
 const first=setup(),pinned=first.registry.snapshot(['read']).read;
 const second=setup({...provider,execute:async()=> 'changed'});
 assert.throws(()=>second.registry.resolve(pinned),{code:'PROVIDER_MISMATCH'});
});
test('Agent-facing descriptors cannot mutate the registered tool schema',async()=>{
 const {executor}=setup();
 executor.tools()[0].inputSchema.type='number';
 assert.equal(await executor.call('read',{value:'ok'},{key:'valid'}),'ok');
});
