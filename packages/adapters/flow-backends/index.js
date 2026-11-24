/** Bridge for an existing platform; its implementation must preserve Gate and checkpoint semantics. */
export function createFlowBackend(backend) {
  for (const name of ['start', 'resume', 'decide', 'get', 'list']) {
    if (typeof backend[name] !== 'function') throw new TypeError(`Flow backend missing ${name}`);
  }
  return backend;
}
