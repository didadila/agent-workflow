import { findCase } from './view.js';

const reason = (code, message) => Object.assign(new Error(message), { code });

export function supervise({ queue, project, budget = 420_000, signalForActive }) {
  let active;
  let stopping = false;
  const controllerFor = () => new AbortController();

  async function findRun(job) {
    if (job.run_id) return project.runtime.get(job.run_id);
    const run = (await project.runtime.list()).find(item => item?.task.id === job.id);
    if (run) queue.bind(job.id, run.id);
    return run;
  }

  async function dispatch(job, controller) {
    let run = await findRun(job);
    const state = () => queue.get(job.id);
    const cancel = () => project.runtime.cancel(run.id, { actor: 'operator' });
    if (state().cancel_requested) {
      if (run) await cancel();
      queue.finish(job.id, 'cancelled');
      return;
    }
    const remaining = job.deadline - Date.now();
    if (remaining <= 0) {
      queue.finish(job.id, 'blocked', 'TASK_DEADLINE: 任务预算在恢复前已耗尽');
      return;
    }
    const timeout = setTimeout(() => controller.abort(reason('TASK_DEADLINE', '任务执行预算已耗尽')), remaining);
    try {
      if (!run) {
        const entry = findCase(job.case_id);
        run = await project.start({ caseId: entry.id, title: entry.title, expected: entry.expected, baselinePin: job.baseline_pin },
          { task: { id: job.id, teamId: 'inventory-lab' } });
      } else if (['running', 'pending'].includes(run.status) || (run.status === 'blocked' && (job.retry_reason || run.error?.code === 'SUPERVISOR_STOP'))) {
        await project.reconcileInterrupted(run);
        if (job.retry_reason && run.handoff?.status === 'open') {
          const decision = run.handoff.options.find(option => ['retry', 'provide_information', 'verify_result'].includes(option));
          if (!decision) throw new Error('当前交接没有可执行的重试选项');
          run = await project.runtime.resolveHandoff(run.id, {
            handoffId: run.handoff.id, actor: 'operator', decision, reason: job.retry_reason
          });
        } else run = await project.runtime.resume(run.id);
      }
      queue.bind(job.id, run.id);
      if (state().cancel_requested) {
        await cancel();
        queue.finish(job.id, 'cancelled');
      } else if (stopping && run.status === 'blocked' &&
          (run.error?.code === 'SUPERVISOR_STOP' || controller.signal.reason?.code === 'SUPERVISOR_STOP')) {
        queue.finish(job.id, 'queued');
      } else {
        const status = run.status === 'waiting' ? 'review_ready' : run.status;
        queue.finish(job.id, status, run.error ? `${run.error.code}: ${run.error.message}` : null);
      }
    } finally {
      clearTimeout(timeout);
    }
  }

  function tick() {
    if (stopping || active) return;
    const job = queue.claim(budget);
    if (!job) return;
    const controller = controllerFor();
    signalForActive(controller.signal);
    active = {
      id: job.id, controller,
      promise: dispatch(job, controller).catch(async error => {
        if (queue.get(job.id).cancel_requested) {
          try {
            const run = await findRun(job);
            if (run) await project.runtime.cancel(run.id, { actor: 'operator' });
            queue.finish(job.id, 'cancelled');
            return;
          } catch (cancelError) { error = cancelError; }
        }
        console.error('Repair dispatch failed', job.id, error);
        queue.finish(job.id, 'blocked', `${error.code ?? 'DISPATCH_FAILED'}: ${error.message}`);
      }).finally(() => {
        active = undefined;
        signalForActive(undefined);
        tick();
      })
    };
  }
  return {
    tick,
    cancel(id) {
      if (!queue.cancel(id)) return false;
      if (active?.id === id) active.controller.abort(reason('TASK_CANCELLED', '已收到取消请求'));
      tick();
      return true;
    },
    async stop() {
      stopping = true;
      active?.controller.abort(reason('SUPERVISOR_STOP', '服务正在关闭，可从记录恢复'));
      await active?.promise;
    }
  };
}
