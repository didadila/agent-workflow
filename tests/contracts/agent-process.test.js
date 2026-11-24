import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCodexEngine} from '../../packages/adapters/agent-engines/codex.js';

test('agent protocol gives bounded format feedback instead of coercing checks into passed',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'workflow-process-'));
 try{
  const executable=join(directory,'fake-agent');
  await writeFile(executable,`#!/usr/bin/env node
const fs=require('node:fs');const args=process.argv.slice(2);const output=args[args.indexOf('--output-last-message')+1];
let text='';process.stdin.on('data',data=>text+=data);process.stdin.on('end',()=>{const result={status:'passed',checks:{check:output.includes('turn-0')?{claimed:true}:true}};fs.writeFileSync(output,JSON.stringify({result}));console.log(JSON.stringify({type:'result',fixture:true}));});
`,{mode:0o700});
  const engine=createCodexEngine({workspace:directory,logDirectory:directory,executable,timeout:2000,maxTurns:2});
  const result=await engine.execute({nodeId:'stage',stage:{checks:['check']}},{runId:'run',visit:0,call:async()=>{throw Error('No calls');}});
  assert.equal(result.checks.check,true);
  const visit=(await readdir(join(directory,'run','stage')))[0];
  const prompt=await readFile(join(directory,'run','stage',visit,'turn-1.prompt.txt'),'utf8');
  assert.match(prompt,/validationError/);
  assert.match(await readFile(join(directory,'run','stage',visit,'turn-0.events.jsonl'),'utf8'),/fixture/);
 }finally{await rm(directory,{recursive:true,force:true});}
});

test('agent deadline produces AGENT_TIMEOUT, not a misleading missing response error',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'workflow-timeout-'));
 try{
  const executable=join(directory,'fake-agent');
  await writeFile(executable,'#!/usr/bin/env node\nprocess.stdin.resume();setTimeout(()=>{},5000);\n',{mode:0o700});
  const engine=createCodexEngine({workspace:directory,logDirectory:directory,executable,timeout:100});
  await assert.rejects(()=>engine.execute({nodeId:'stage'},{runId:'run',visit:0}),{code:'AGENT_TIMEOUT'});
 }finally{await rm(directory,{recursive:true,force:true});}
});
