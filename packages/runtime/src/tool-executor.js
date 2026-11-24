import { createHash } from 'node:crypto';
import Ajv from 'ajv';
import { assert, assertJSON, FrameworkError } from '@agent-workflow/core';
const digest = x => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const redact = x => Array.isArray(x) ? x.map(redact) : x && typeof x === 'object'
  ? Object.fromEntries(Object.entries(x).map(([k,v])=>[k,/password|secret|token|authorization|cookie/i.test(k)?'[REDACTED]':redact(v)])) : x;
const ajv = new Ajv({allErrors:true,strict:true});
export function validateToolValue(provider, direction, value) {
  const schema = provider[`${direction}Schema`];
  if (schema !== undefined && !ajv.validate(schema,value)) throw new FrameworkError('TOOL_CONTRACT_FAILED', `${provider.id} ${direction}: ${ajv.errorsText()}`);
}

/** The sole policy + execution + journal boundary for tool calls. */
export function createToolExecutor({run,node,worker,registry,visit,attempt=1,allowed,persist}) {
  const keys=new Set(),inFlight=new Set();let calling=false;
  const tools = () => structuredClone(worker.requires.map(name=>{
    const p=registry.resolve(run.capabilities[name]);
    return {name,id:p.id,version:p.version,digest:p.digest,effect:p.effect,description:p.description,inputSchema:p.inputSchema,outputSchema:p.outputSchema};
  }));
  const call=async(name,input,{key,readOnly=false}={})=>{
    if(!worker.requires.includes(name))throw new FrameworkError('TOOL_SCOPE_DENIED',`Worker did not declare capability: ${name}`);
    assert(typeof key==='string'&&key.length>0,'Every call needs an explicit stable key');
    assert(!keys.has(key),`Call key must be unique within a node execution: ${key}`);keys.add(key);
    const safe=assertJSON(input,'Capability input'),provider=registry.resolve(run.capabilities[name]);
    if(readOnly&&provider.effect!=='read')throw new FrameworkError('INSPECTOR_WRITE_DENIED','Inspector cannot use write tools');
    const id=digest(provider.effect==='read'&&attempt>1?[run.id,node.id,visit,key,attempt]:[run.id,node.id,visit,key]),previous=run.calls.find(c=>c.id===id);
    if(previous){
      if(previous.inputHash!==digest(safe)||previous.name!==name)throw new FrameworkError('CALL_MISMATCH','Call key reused with different input or capability');
      if(previous.status==='resolved')return structuredClone(previous.output);
      throw new FrameworkError('UNCERTAIN_EFFECT','Existing call requires reconciliation',{callId:id});
    }
    validateToolValue(provider,'input',safe);
    if(provider.validateInput)assert(await provider.validateInput(safe)===true,`Invalid capability input: ${name}`);
    if(provider.effect==='write')await allowed({action:'capability.write',runId:run.id,nodeId:node.id,capability:name,binding:run.capabilities[name],input:safe});
    const receipt={id,nodeId:node.id,name,key,visit,attempt,inputHash:digest(safe),input:redact(safe),binding:run.capabilities[name],effect:provider.effect,status:'pending',startedAt:new Date().toISOString()};
    run.calls.push(receipt);await persist(run,'capability.started',{callId:id,capability:name});
    let output;
    try{
      output=assertJSON(await provider.execute(structuredClone(safe),{runId:run.id,nodeId:node.id,idempotencyKey:id}),'Capability output');
      validateToolValue(provider,'output',output);
      if(provider.validateOutput)assert(await provider.validateOutput(output)===true,`Invalid capability output: ${name}`);
    }catch(error){
      if(provider.effect==='read'&&run.collaboration?.enabled){
        Object.assign(run.calls.find(c=>c.id===id),{status:'failed',error:{code:error.code??'TOOL_ERROR',message:error.message},completedAt:new Date().toISOString()});
        await persist(run,'capability.failed',{callId:id,capability:name,code:error.code??'TOOL_ERROR'});
      }
      throw error;
    }
    Object.assign(run.calls.find(c=>c.id===id),{status:'resolved',output,completedAt:new Date().toISOString()});
    await persist(run,'capability.completed',{callId:id});return structuredClone(output);
  };
  return {tools,evidence:()=>structuredClone(run.calls.filter(c=>c.nodeId===node.id&&c.visit===visit&&c.status==='resolved')),
    call(...args){
      if(calling)return Promise.reject(new FrameworkError('CONCURRENT_CALL','Await each capability call before starting the next'));
      calling=true;const promise=call(...args).finally(()=>{calling=false;inFlight.delete(promise);});promise.catch(()=>{});inFlight.add(promise);return promise;
    },
    async settle(){await Promise.allSettled([...inFlight]);},
    get pending(){return inFlight.size;}
  };
}
