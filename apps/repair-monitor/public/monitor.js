const jobsNode = document.querySelector('#jobs');
const detailNode = document.querySelector('#detail');
const connection = document.querySelector('#connection');
const metrics = ['queued', 'running', 'review_ready', 'blocked'];
const states = { queued: '排队', running: '执行中', review_ready: '待评审', blocked: '阻塞', cancelled: '已取消', completed: '完成' };
const stageStates = { done: '完成', current: '当前阶段', blocked: '阻塞', pending: '等待' };
const proofs = { reproduced: '已复现目标失败', passed: '通过', failed: '失败', interrupted: '已中断', environment_blocked: '环境阻塞' };
let selected;
let listVersion;
let detailVersion;
let refreshing = false;

function element(tag, content, className) {
  const node = document.createElement(tag);
  if (content) node.textContent = content;
  if (className) node.className = className;
  return node;
}

function time(value) {
  return new Date(value).toLocaleTimeString('zh-CN', { hour12: false });
}

async function get(path) {
  const response = await fetch(path, { signal: AbortSignal.timeout(6000) });
  if (!response.ok) throw new Error(response.status);
  return response.json();
}

function showList(jobs) {
  const version = JSON.stringify([jobs, selected]);
  if (listVersion === version) return;
  listVersion = version;
  const rows = jobs.map(job => {
    const row = element('button', null, 'job');
    row.type = 'button';
    row.setAttribute('aria-pressed', String(selected === job.id));
    const meta = element('span', null, 'job-meta');
    meta.append(element('span', states[job.status] ?? job.status, `tag ${job.status}`), element('span', time(job.updated)));
    row.append(element('span', job.title, 'job-title'), meta);
    row.addEventListener('click', () => {
      selected = job.id;
      showList(jobs);
      const next = [...jobsNode.querySelectorAll('button')].find(button => button.getAttribute('aria-pressed') === 'true');
      next?.focus();
      void refresh();
    });
    return row;
  });
  jobsNode.replaceChildren(...(rows.length ? rows : [element('p', '暂无任务。可通过 CLI 导入 Go 示例工单。', 'empty')]));
}

function showDetail(job) {
  const version = JSON.stringify(job);
  if (detailVersion === version) return;
  detailVersion = version;
  const expanded = new Set([...detailNode.querySelectorAll('details[open]')].map(node => node.dataset.check));
  const heading = element('h3', job.title);
  const meta = element('p', [job.caseId, states[job.status], job.owner, job.cancelRequested ? '正在取消' : null].filter(Boolean).join(' · '), 'meta');
  const lanes = element('ol', null, 'lanes');
  for (const stage of job.stages) {
    const lane = element('li', null, stage.status);
    lane.append(element('b', stage.label), element('span', `${stage.role} · ${stageStates[stage.status]}`));
    lanes.append(lane);
  }
  const content = [heading, meta, lanes, element('p', job.expected, 'meta')];
  if (job.error || job.handoff) content.push(element('p', [job.error, job.handoff?.question].filter(Boolean).join(' · '), 'notice'));
  if (job.candidate) {
    const link = element('a', '下载已验证补丁', 'patch');
    link.href = `/api/jobs/${job.id}/patch`;
    content.push(element('p', job.candidate.summary), link);
  }
  if (job.checks.length) content.push(element('h4', 'QA 回执'));
  for (const [index, check] of job.checks.entries()) {
    const details = element('details');
    details.dataset.check = `${job.id}:${index}`;
    details.open = expanded.has(details.dataset.check);
    const proof = check.proof;
    const status = proof?.interrupted ? 'interrupted' : proof?.status;
    details.append(element('summary', `${check.name === 'qa.baseline' ? '修前复现' : '修后验证'} · ${proofs[status] ?? check.status}`));
    details.append(element('pre', proof ? [proof.command, proof.output, proof.target?.command, proof.target?.output, proof.regression?.command, proof.regression?.output].filter(Boolean).join('\n\n') || JSON.stringify(proof, null, 2) : '等待命令回执'));
    content.push(details);
  }
  if (job.steps.length) {
    const history = element('ol', null, 'events');
    for (const step of job.steps) history.append(element('li', [time(step.time), step.node, step.type, step.code].filter(Boolean).join(' · ')));
    content.push(element('h4', '检查点'), history);
  }
  detailNode.replaceChildren(...content);
}

async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    const jobs = await get('/api/jobs');
    if (!jobs.some(job => job.id === selected)) selected = jobs[0]?.id;
    for (const state of metrics) document.getElementById(state).textContent = jobs.filter(job => job.status === state).length;
    showList(jobs);
    const id = selected;
    if (id) {
      const job = await get(`/api/jobs/${id}`);
      if (id === selected) showDetail(job);
    }
    connection.textContent = '实时刷新';
    connection.classList.remove('offline');
  } catch {
    connection.textContent = '连接中断，正在重试';
    connection.classList.add('offline');
  } finally {
    refreshing = false;
  }
}

void refresh();
setInterval(refresh, 2500);
