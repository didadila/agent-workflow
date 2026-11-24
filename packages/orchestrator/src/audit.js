import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Durable audit projections are part of save(), not an unreliable observer callback. */
export function withAudit(store, directory, stages, nodes) {
  return { ...store,
    async save(run, revision) {
      const saved = await store.save(run, revision);
      await this.project(saved);
      return saved;
    },
    async project(run) {
      const folder = join(directory, run.id);
      await mkdir(folder, { recursive: true, mode: 0o700 });
      const put = (name, value) => writeFile(join(folder, name), JSON.stringify(value, null, 2), { mode: 0o600 });
      for (const stage of stages) {
        const ids = nodes.filter(node => node.stage === stage.id).map(node => node.id);
        const requiredIds = nodes.filter(node => node.stage === stage.id &&
          (!node.auditOptional || run.outputs[node.id])).map(node => node.id);
        const gateIds = nodes.filter((node,index) => node.type === 'approval' &&
          nodes.slice(0,index).reverse().find(item => item.stage)?.stage === stage.id).map(node => node.id);
        const current = nodes.find(node => node.id === run.cursor);
        const approvalStage = run.approval && nodes.slice(0, nodes.findIndex(n => n.id === run.cursor)).reverse().find(n => n.stage)?.stage;
        await put(`${stage.id}.json`, {
          runId: run.id, task:run.task??null, stageId: stage.id, revision: run.revision,
          status: !ids.length ? 'not_applicable' : current?.stage === stage.id && run.status === 'blocked' ? 'blocked'
            : approvalStage === stage.id ? 'waiting_human'
            : current?.stage === stage.id && run.status === 'running' ? 'running'
            : ids.some(id => run.outputs[id]?.status === 'failed') ? 'failed'
            : requiredIds.length && requiredIds.every(id => run.outputs[id]?.status === 'passed') ? 'passed'
            : ids.some(id => run.outputs[id]) ? 'in_progress' : 'pending',
          active: current?.stage === stage.id || approvalStage === stage.id,
          runStatus: run.status, error: current?.stage === stage.id ? run.error : null,
          input: run.input, workflow:run.workflow,workflowSnapshot:run.workflowSnapshot??null, methods: run.methods, capabilities: run.capabilities,
          outputs: Object.fromEntries(ids.filter(id => run.outputs[id]).map(id => [id, run.outputs[id]])),
          calls: run.calls.filter(call => ids.includes(call.nodeId)),
          events: run.events.filter(event => ids.includes(event.nodeId) || gateIds.includes(event.nodeId) || event.approvalId === run.approval?.id),
          pendingApproval: approvalStage === stage.id ? run.approval : null
          ,handoff:run.handoff?.nodeId&&ids.includes(run.handoff.nodeId)?run.handoff:null,
          attempts:run.attempts??{},annotations:run.events.filter(e=>e.type==='review.annotated'&&ids.includes(e.nodeId))
        });
      }
      await put('events.json', run.events);
      await put('attention.json', { runId: run.id, revision: run.revision, required: ['waiting', 'blocked'].includes(run.status),
        task:run.task??null,handoff:run.handoff??null,planned:Boolean(run.approval),
        status: run.status, node: run.cursor, approval: run.approval, error: run.error,
        action: run.approval ? `approve/reject ${run.id} ${run.approval.id}` : run.status === 'blocked' ? 'inspect error and resume after resolution' : null });
      // Durable local inbox projection; channel consumers can deduplicate using approval/handoff ID.
      const item=run.approval?{id:run.approval.id,kind:'planned_approval',owner:run.approval.role,subject:run.approval}
        :run.handoff?.status==='open'?{id:run.handoff.id,kind:'handoff',owner:run.handoff.owner,subject:run.handoff}:null;
      await put('inbox.json',{runId:run.id,task:run.task??null,revision:run.revision,items:item?[item]:[]});
    }
  };
}
