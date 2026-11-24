import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {createProject} from '@agent-workflow/orchestrator';
import {createFileStore} from '@agent-workflow/storage/file';
import {createStageValidator} from '@agent-workflow/worker-runtime/validation';
import schema from '@agent-workflow/worker-runtime/result-schema' with {type:'json'};
import {createCodexEngine} from '../../packages/adapters/agent-engines/codex.js';

// A real, read-only non-development task. No delivery pack or human release gates.
const root=fileURLToPath(new URL('../../',import.meta.url));
const workspace=join(root,'examples/summary');
const engine=createCodexEngine({workspace,logDirectory:join(root,'.local/summary-agent'),timeout:180000,maxTurns:5});
const stage={id:'summary',worker:'writer',methods:['summarize','faithfulness'],tools:['document.read'],artifacts:['summary'],checks:['faithful'],assessmentPolicy:{required:true},inspectionPolicy:{requiresObservation:true,requireDetails:true},
 artifactSchema:{type:'object',required:['summary'],additionalProperties:false,properties:{summary:{type:'object',required:['text'],additionalProperties:false,properties:{text:{type:'string',minLength:1}}}}}};
const service=await createProject({root,store:createFileStore(join(root,'.local/summary-runs')),
 collaboration:{enabled:true,recovery:{maxAutomaticRetries:1,maxAttemptsPerVisit:3,retryCodes:['INVALID_STAGE_RESULT','INVALID_ASSESSMENT','INVALID_INSPECTION']}},
 flow:{id:'summary',version:'1',start:'summary',limits:{maxStageVisits:2},nodes:[{id:'summary',type:'task',stage:'summary',next:'done'},{id:'done',type:'end'}]},
 stages:[stage],roles:[{id:'writer',version:'1',engine:'default'}],
 methods:[{id:'summarize',version:'1',instructions:'Call document.read and summarize its factual content in one sentence. Return the exact stage result JSON; cite the actual call receipt.',requires:['document.read']},
 {id:'faithfulness',version:'1',instructions:'Do not add facts absent from the source. This task is a read-only framework smoke test.'}],
 providers:[{id:'local.source',version:'1',revision:'summary-source-1',effect:'read',description:'Read the source text to summarize',inputSchema:{type:'object',additionalProperties:false},outputSchema:{type:'object',required:['content'],additionalProperties:false,properties:{content:{type:'string'}}},execute:async()=>({content:'The framework supports replaceable tools and composable Skills. This smoke test does not deploy anything.'})}],
 bindings:{'document.read':{id:'local.source',version:'1'}},engines:{default:engine},inspector:engine,requireInspection:true,
 inspectionRubrics:{summary:{id:'faithfulness',version:'1',prompt:'Call document.read yourself. Compare the proposed summary with that source and confirm no extra facts. Cite your own call receipt with its real ID. Never approve based solely on the author report.',criteria:[{id:'FACT',requiredTools:['document.read'],allowNotApplicable:false}]}},
 validate:createStageValidator(schema,{requireEvidence:true,rejectSimulatedInProduction:true})});
const run=await service.start({title:'Team workflow smoke: evidence-based factual summary'},{task:{id:'framework-team-smoke'}});
console.log(JSON.stringify({id:run.id,status:run.status,error:run.error,outputs:run.outputs,callCount:run.calls.length},null,2));
if(run.status!=='completed')process.exitCode=1;
