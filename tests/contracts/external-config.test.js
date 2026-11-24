import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadExternalConfig } from '../../apps/cli/external-config.js';
import { withAudit } from '../../packages/orchestrator/src/audit.js';
import { createMemoryStore } from '@agent-workflow/storage';

test('loads Skill text and provider bindings outside repository without a platform dependency', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'workflow-env-'));
  try {
    await writeFile(join(directory, 'method.md'), 'External instructions');
    await writeFile(join(directory, 'config.yaml'), 'methods:\n  - { id: method.external, version: "1", file: method.md }\nbindings: {}\n');
    const result = await loadExternalConfig(join(directory, 'config.yaml'));
    assert.equal(result.methods[0].instructions, 'External instructions');
    assert.deepEqual(result.bindings, {});
    assert.equal(result.external.auditDirectory, join(directory, 'logs'));
  } finally { await rm(directory, {recursive:true,force:true}); }
});

test('every run produces seven independent stage logs and a persisted human attention item', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'workflow-audit-'));
  try {
    const stages = Array.from({length:7}, (_,i) => ({id:`0${i+1}-stage`}));
    const nodes = [{id:'work',stage:stages[0].id},{id:'H1'}];
    const store = withAudit(createMemoryStore(), directory, stages, nodes);
    const run = await store.save({ id:'run',status:'waiting',cursor:'H1',input:{},outputs:{},calls:[],events:[],methods:{},capabilities:{},
      approval:{id:'approval',role:'owner'},error:null },null);
    for (const stage of stages) assert.equal(JSON.parse(await readFile(join(directory,'run',`${stage.id}.json`))).stageId,stage.id);
    const attention=JSON.parse(await readFile(join(directory,'run','attention.json')));
    assert.equal(attention.required,true);assert.equal(attention.approval.id,'approval');
    await store.project(run); // deterministic projection can be recovered after a crash
  } finally { await rm(directory,{recursive:true,force:true}); }
});
test('Skill packages load frontmatter, declared dependencies and resource content with stable digest inputs',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'skill-package-'));try{
  await writeFile(join(directory,'SKILL.md'),'---\nrequires: [source.read]\nappliesTo: [summary]\nresources: [guide.md]\n---\nSummarize source');
  await writeFile(join(directory,'guide.md'),'Domain constraints');
  await writeFile(join(directory,'config.yaml'),'methods:\n  - { id: summarize, version: "1", file: SKILL.md }\n');
  const config=await loadExternalConfig(join(directory,'config.yaml'));
  assert.deepEqual(config.methods[0].requires,['source.read']);
  assert.equal(config.methods[0].instructions,'Summarize source');
  assert.equal(config.methods[0].resourceContents['guide.md'],'Domain constraints');
  await mkdir(join(directory,'nested'));
  await writeFile(join(directory,'nested','SKILL.md'),'Instructions');
  await writeFile(join(directory,'outside.md'),'Existing but outside the Skill package');
  await writeFile(join(directory,'config.yaml'),'methods:\n  - { id: bad, version: "1", file: nested/SKILL.md, resources: [../outside.md] }\n');
  await assert.rejects(()=>loadExternalConfig(join(directory,'config.yaml')),/escapes package/);
 }finally{await rm(directory,{recursive:true,force:true});}
});
