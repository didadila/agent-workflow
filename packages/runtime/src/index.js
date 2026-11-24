import { randomUUID, createHash } from 'node:crypto';
import { FrameworkError, assert, assertJSON } from '@agent-workflow/core';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const terminal = new Set(['completed', 'cancelled', 'rejected']);
import { createToolExecutor, validateToolValue } from './tool-executor.js';
import {normalizeCollaboration,classifyBlock,createHandoff,subjectHash} from './collaboration.js';

/** Runtime is independent of model vendors, IM channels and external tool protocols. */
export function createRuntime({ workflows, workers, methods = [], registry, store, authorize, onEvent, maxSteps = 100,
  capabilityResolution = 'eager', collaboration }) {
  const collaborationPolicy=normalizeCollaboration(collaboration);
  assert(Number.isInteger(maxSteps) && maxSteps > 0, 'maxSteps must be positive');
  assert(['eager', 'stage'].includes(capabilityResolution), 'Invalid capability resolution mode');
  const definitions = new Map();
  for (const workflow of workflows) {
    const key = JSON.stringify([workflow.id, workflow.version]);
    assert(!definitions.has(key), 'Duplicate workflow version');
    definitions.set(key, workflow);
  }
  const executors = new Map();
  const methodAssets = new Map();
  for (const method of methods) {
    assert(!methodAssets.has(method.id), `Duplicate method binding: ${method.id}`);
    methodAssets.set(method.id, method);
  }
  for (const worker of workers) {
    assert(!executors.has(worker.id), `Duplicate worker: ${worker.id}`);
    executors.set(worker.id, worker);
  }
  const locks = new Set();
  const locked = async (id, action) => {
    if (locks.has(id)) throw new FrameworkError('RUN_BUSY', `Run ${id} is already executing`);
    locks.add(id);
    try { return await action(); } finally { locks.delete(id); }
  };
  const load = async id => {
    const run = await store.load(id);
    if (!run) throw new FrameworkError('RUN_NOT_FOUND', `Run not found: ${id}`);
    return run;
  };
  const definition = run => {
    const workflow = definitions.get(JSON.stringify([run.workflow.id, run.workflow.version]));
    if (!workflow || digest(workflow) !== run.workflow.digest) {
      throw new FrameworkError('WORKFLOW_MISMATCH', 'Pinned workflow definition is unavailable or changed');
    }
    return workflow;
  };
  const persist = async (run, type, details = {}) => {
    const event = { id: randomUUID(), type, time: new Date().toISOString(), ...details };
    const saved = await store.save({ ...run, events: [...run.events, event] }, run.revision);
    Object.assign(run, saved);
    // Observation cannot change execution outcome. Persisted events are the source of truth.
    if (onEvent) { try { await onEvent(structuredClone(event), run.id); } catch {} }
  };
  const allowed = async request => {
    if (typeof authorize !== 'function' || await authorize(request) !== true) {
      throw new FrameworkError('NOT_AUTHORIZED', `Not authorized: ${request.action}`);
    }
  };
  const drive = async run => {
    const workflow = definition(run);
    if (terminal.has(run.status) || run.status === 'waiting') return structuredClone(run);
    const unsettled = run.calls.find(call => call.status === 'pending');
    if (unsettled) {
      run.status = 'blocked';
      run.error = { code: 'UNCERTAIN_EFFECT', message: 'Reconcile the pending call before continuing', callId: unsettled.id };
      await persist(run, 'run.blocked', run.error);
      return structuredClone(run);
    }
    const feedback = run.error;
    run.status = 'running';
    run.error = null;
    await persist(run, 'run.resumed');
    for (let step = 0; step < maxSteps; step++) {
      const node = workflow.nodes.find(item => item.id === run.cursor);
      if (node.type === 'end') {
        run.status = 'completed';
        await persist(run, 'run.completed');
        return structuredClone(run);
      }
      if (node.type === 'approval') {
        run.status = 'waiting';
        run.approval = { id: randomUUID(), nodeId: node.id, role: node.role,
          subjectHash: digest({ input: run.input, outputs: run.outputs, workflow: run.workflow }) };
        await persist(run, 'approval.requested', { approvalId: run.approval.id, role: node.role });
        return structuredClone(run);
      }
      try {
        const attemptKey=`${node.id}:${run.visits[node.id]??0}`;
        if(run.collaboration?.enabled){
          run.attempts??={};run.attemptAllowances??={};
          const limit=run.collaboration.recovery.maxAttemptsPerVisit+(run.attemptAllowances[attemptKey]??0);
          if((run.attempts[attemptKey]??0)>=limit)throw new FrameworkError('ATTEMPT_LIMIT','Per-visit execution budget exhausted; an authorized handoff decision is required',{previousError:feedback?.code==='ATTEMPT_LIMIT'?feedback.details?.previousError??null:feedback});
          run.attempts[attemptKey]=(run.attempts[attemptKey]??0)+1;
          await persist(run,'attempt.started',{nodeId:node.id,attempt:run.attempts[attemptKey],visit:run.visits[node.id]??0});
        }
        const worker = executors.get(node.worker);
        if (!worker || (Object.hasOwn(run.workers, node.worker) && worker.version !== run.workers[node.worker])) {
          throw new FrameworkError('WORKER_MISMATCH', `Pinned worker unavailable: ${node.worker}`);
        }
        if (worker.prepare) await worker.prepare();
        if (capabilityResolution === 'stage') {
          const missing = worker.requires.filter(name => !Object.hasOwn(run.capabilities, name));
          const bindings = registry.snapshot(missing);
          for (const [name, binding] of Object.entries(bindings)) {
            Object.defineProperty(run.capabilities, name, { value: binding, enumerable: true, writable: true, configurable: true });
          }
          if (missing.length) await persist(run, 'capabilities.bound', { nodeId: node.id, names: missing });
        }
        if (!Object.hasOwn(run.workers, node.worker)) {
          Object.defineProperty(run.workers, node.worker, { value: worker.version, enumerable: true, writable: true, configurable: true });
          await persist(run, 'worker.bound', { nodeId: node.id, workerId: node.worker, version: worker.version });
        }
        const visit = run.visits[node.id] ?? 0;
        const attempt=run.attempts?.[`${node.id}:${visit}`]??1;
        const executor = createToolExecutor({run,node,worker,registry,visit,attempt,allowed,persist});
        let output;
        try {
          output = await worker.execute({ input: structuredClone(run.input),
            nodeInput: structuredClone(node.input ?? null), outputs: structuredClone(run.outputs) },
          Object.freeze({ runId: run.id, nodeId: node.id, call: executor.call,
            tools: executor.tools, evidence: executor.evidence,
            emit: (type, details = {}) => persist(run, type, { ...details, nodeId: node.id }),
            feedback: structuredClone(feedback),
            approvals: structuredClone(run.events.filter(event => event.type === 'approval.decided')),
            methods: structuredClone(worker.methods.map(id => run.methods[id])),
            attempt, task:structuredClone(run.task??null), visit, workflow: structuredClone(run.workflow) }));
        } catch (error) {
          await executor.settle();
          throw error;
        }
        if (executor.pending) {
          await executor.settle();
          throw new FrameworkError('UNAWAITED_CALL', 'Worker must await every capability call');
        }
        if (run.calls.some(item => item.status === 'pending')) {
          throw new FrameworkError('UNCERTAIN_EFFECT', 'A capability result is unresolved; the node cannot complete');
        }
        assertJSON(output, 'Worker output');
        // A loop back invalidates downstream stage outputs before a fresh approval can be created.
        for (const downstream of node.invalidates ?? []) delete run.outputs[downstream];
        run.outputs[node.id] = output;
        run.visits[node.id] = visit + 1;
        run.cursor = Object.hasOwn(node.routes ?? {}, output?.status) ? node.routes[output.status] : node.next;
        if(run.handoff?.status==='open'){
          run.handoff={...run.handoff,status:'resolved',resolution:'stage_revalidated',closedAt:new Date().toISOString()};
          await persist(run,'handoff.closed',{nodeId:node.id,handoffId:run.handoff.id,resolution:'stage_revalidated'});
        }
        await persist(run, 'node.completed', { nodeId: node.id });
      } catch (error) {
        run.status = 'blocked';
        run.error = { code: error.code ?? 'WORKER_ERROR', message: error.message ?? String(error), details: error.details ?? {} };
        await persist(run, 'run.blocked', { nodeId: node.id, code: run.error.code, error: run.error });
        return structuredClone(run);
      }
    }
    run.status = 'blocked';
    run.error = { code: 'STEP_LIMIT', message: `Execution exceeded ${maxSteps} steps` };
    await persist(run, 'run.blocked', { code: 'STEP_LIMIT' });
    return structuredClone(run);
  };
  const advance=async run=>{
    let retries=0;
    while(true){
      await drive(run);
      if(!run.collaboration?.enabled||run.status!=='blocked')return structuredClone(run);
      const policy=run.collaboration.recovery,key=`${run.cursor}:${run.visits[run.cursor]??0}`;
      const unresolved=run.calls.some(c=>c.status==='pending');
      if(!unresolved&&policy.retryCodes.includes(run.error?.code)&&retries<policy.maxAutomaticRetries&&
        (run.attempts?.[key]??0)<policy.maxAttemptsPerVisit+(run.attemptAllowances?.[key]??0)){
        retries++;
        await persist(run,'recovery.scheduled',{nodeId:run.cursor,code:run.error.code,retry:retries});
        continue;
      }
      const hash=subjectHash(run);
      if(run.handoff?.status!=='open'||run.handoff.subjectHash!==hash){
        run.handoff=createHandoff(run,classifyBlock(run));
        await persist(run,'handoff.opened',{nodeId:run.cursor,handoffId:run.handoff.id,category:run.handoff.category,owner:run.handoff.owner,handoff:structuredClone(run.handoff)});
      }
      return structuredClone(run);
    }
  };
  return {
    async start({ workflowId, version, input = null, task }) {
      if(task!==undefined){assert(task&&typeof task==='object'&&!Array.isArray(task),'Invalid task metadata');
        for(const key of ['id','teamId','owner'])assert(task[key]===undefined||task[key]===null||(typeof task[key]==='string'&&task[key].trim().length>0),`Invalid task ${key}`);}
      const workflow = definitions.get(JSON.stringify([workflowId, version]));
      if (!workflow) throw new FrameworkError('WORKFLOW_NOT_FOUND', 'Workflow version not registered');
      const versions = {};
      const selectedMethods = {};
      const required = new Set();
      for (const node of workflow.nodes.filter(item => item.type === 'task')) {
        const worker = executors.get(node.worker);
        if (!worker) throw new FrameworkError('WORKER_NOT_FOUND', `Worker not registered: ${node.worker}`);
        if (capabilityResolution === 'eager') Object.defineProperty(versions, worker.id, { value: worker.version, enumerable: true });
        worker.requires.forEach(name => required.add(name));
        for (const id of worker.methods) {
          const method = methodAssets.get(id);
          if (!method) throw new FrameworkError('MISSING_METHOD', `Method not registered: ${id}`);
          for (const name of method.requires ?? []) if (!worker.requires.includes(name))
            throw new FrameworkError('MISSING_METHOD_TOOL', `Worker ${worker.id} must declare Skill dependency ${name}`);
          Object.defineProperty(selectedMethods, id, { value: assertJSON(method), enumerable: true, configurable: true });
        }
      }
      const initialCapabilities = {};
      for (const name of required) {
        try {
          Object.defineProperty(initialCapabilities, name, { value: registry.snapshot([name])[name], enumerable: true });
        } catch (error) {
          if (capabilityResolution === 'eager' || error.code !== 'MISSING_CAPABILITY') throw error;
        }
      }
      const run = { id: randomUUID(), revision: null, status: 'pending', cursor: workflow.start,
        workflow: { id: workflow.id, version: workflow.version, digest: digest(workflow) },
        workflowSnapshot:assertJSON(workflow),
        input: assertJSON(input), outputs: {}, visits: {}, calls: [], events: [],
        workers: versions, methods: selectedMethods, capabilities: initialCapabilities,
        approval: null, error: null, task:assertJSON({id:task?.id??randomUUID(),teamId:task?.teamId??null,owner:task?.owner??null}),
        collaboration:collaborationPolicy,attempts:{},attemptAllowances:{},handoff:null };
      const saved = await store.save(run, null);
      return locked(saved.id, () => advance(saved));
    },
    async resume(id, { feedback } = {}) { return locked(id, async () => {
      const run = await load(id);
      if (feedback !== undefined) {
        if (run.status !== 'blocked') throw new FrameworkError('FEEDBACK_NOT_APPLICABLE', 'Technical correction feedback requires a blocked stage');
        const note = assertJSON(feedback, 'Correction feedback');
        run.error = { ...run.error, details: { ...(run.error?.details ?? {}), correctionFeedback: note } };
        await persist(run, 'feedback.added', { nodeId: run.cursor, feedback: note });
      }
      return advance(run);
    }); },
    async decide(id, { approvalId, decision, actor, comment = '' }) {
      return locked(id, async () => {
        const run = await load(id);
        definition(run);
        if (run.status !== 'waiting' || run.approval?.id !== approvalId) {
          throw new FrameworkError('STALE_APPROVAL', 'Approval is no longer pending');
        }
        assert(['approve', 'reject'].includes(decision), 'Decision must be approve or reject');
        assert(typeof actor === 'string' && actor.length > 0, 'Actor is required');
        assert(typeof comment === 'string', 'Comment must be a string');
        await allowed({ action: 'approval.decide', runId: id, approval: structuredClone(run.approval), actor, decision });
        const node = definition(run).nodes.find(item => item.id === run.cursor);
        const receipt = { ...run.approval, actor, decision, comment };
        run.approval = null;
        run.cursor = decision === 'approve' ? node.next : (node.reject ?? run.cursor);
        run.status = decision === 'reject' && !node.reject ? 'rejected' : 'pending';
        await persist(run, 'approval.decided', receipt);
        return advance(run);
      });
    },
    async reconcile(id, { callId, output, actor }) {
      return locked(id, async () => {
        const run = await load(id);
        const call = run.calls.find(item => item.id === callId && item.status === 'pending');
        if (!call) throw new FrameworkError('CALL_NOT_PENDING', 'No pending call with this id');
        assert(typeof actor === 'string' && actor.length > 0, 'Actor is required');
        await allowed({ action: 'capability.reconcile', runId: id, call: structuredClone(call), actor });
        const safeOutput = assertJSON(output);
        const implementation = registry.resolve(call.binding);
        validateToolValue(implementation, 'output', safeOutput);
        if (implementation.validateOutput) assert(await implementation.validateOutput(safeOutput) === true, 'Invalid reconciled output');
        Object.assign(call, { status: 'resolved', output: safeOutput });
        await persist(run, 'capability.reconciled', { callId, actor });
        return structuredClone(run);
      });
    },
    async cancel(id, { actor }) {
      return locked(id, async () => {
        const run = await load(id);
        await allowed({ action: 'run.cancel', runId: id, actor });
        if (!terminal.has(run.status)) {
          run.status = 'cancelled';
          run.approval = null;
          if(run.handoff?.status==='open')run.handoff={...run.handoff,status:'cancelled',closedAt:new Date().toISOString()};
          await persist(run, 'run.cancelled', { actor });
        }
        return structuredClone(run);
      });
    },
    async resolveHandoff(id,{handoffId,actor,decision,feedback={},reason}){
      return locked(id,async()=>{
        const run=await load(id);definition(run);
        if(run.status!=='blocked'||run.handoff?.status!=='open'||run.handoff.id!==handoffId)throw new FrameworkError('STALE_HANDOFF','Handoff is no longer current');
        // Reconciliation changes the subject intentionally; always recheck pending receipts rather than trusting old approval.
        assert(typeof actor==='string'&&actor.length&&typeof reason==='string'&&reason.trim(),'Actor and decision reason required');
        assert(run.handoff.options.includes(decision),'Decision outside handoff options');
        await allowed({action:'handoff.resolve',actor,runId:id,handoff:structuredClone(run.handoff),decision});
        if(decision!=='cancel'&&run.calls.some(c=>c.status==='pending'))throw new FrameworkError('UNCERTAIN_EFFECT','Reconcile external facts before resolving handoff');
        const note=assertJSON(feedback);
        run.handoff={...run.handoff,status:'resolved',decision,actor,reason,feedback:note,closedAt:new Date().toISOString()};
        await persist(run,'handoff.resolved',{nodeId:run.cursor,handoffId,decision,actor,reason,feedback:note});
        if(decision==='cancel'){
          run.status='cancelled';await persist(run,'run.cancelled',{actor});return structuredClone(run);
        }
        const key=`${run.cursor}:${run.visits[run.cursor]??0}`;
        run.attemptAllowances??={};run.attemptAllowances[key]=(run.attemptAllowances[key]??0)+run.collaboration.recovery.maxAttemptsPerVisit;
        run.error={...run.error,details:{...run.error?.details,correctionFeedback:note,handoffDecision:{actor,decision,reason}}};
        return advance(run);
      });
    },
    async annotate(id,{actor,nodeId,criterionId,ruleVersion,kind,observation,references=[]}){
      return locked(id,async()=>{
        const run=await load(id);
        assert(typeof actor==='string'&&actor.length,'Actor required');
        assert(definition(run).nodes.some(n=>n.id===nodeId),'Annotation node not found');
        assert(['missed_issue','false_positive','insufficient_evidence','standard_change'].includes(kind),'Invalid annotation kind');
        assert([criterionId,ruleVersion,observation].every(x=>typeof x==='string'&&x.trim()),'Criterion, version and concrete observation required');
        assert(Array.isArray(references)&&references.every(x=>typeof x==='string'&&x.trim()),'Invalid annotation references');
        await allowed({action:'review.annotate',actor,runId:id,nodeId});
        await persist(run,'review.annotated',{nodeId,actor,criterionId,ruleVersion,kind,observation,references:assertJSON(references)});
        return structuredClone(run);
      });
    },
    get: load,
    list: () => store.list()
  };
}
