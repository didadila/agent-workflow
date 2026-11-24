import { createHash } from 'node:crypto';
export class FrameworkError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'FrameworkError';
    this.code = code;
    this.details = details;
  }
}

export function assert(condition, message) {
  if (!condition) throw new FrameworkError('INVALID_DEFINITION', message);
}

export function assertJSON(value, label = 'Value') {
  const visit = (item, seen) => {
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return;
    if (typeof item === 'number' && Number.isFinite(item)) return;
    assert(typeof item === 'object' && item !== null, `${label} must contain only JSON values`);
    assert(!seen.has(item), `${label} must not contain cycles`);
    assert(Array.isArray(item) || Object.getPrototypeOf(item) === Object.prototype,
      `${label} must contain only plain objects and arrays`);
    seen.add(item);
    for (const child of Object.values(item)) visit(child, seen);
    seen.delete(item);
  };
  visit(value, new Set());
  return structuredClone(value);
}

export function createCapability({ id, version, effect, execute, validateInput, validateOutput,
  description = id, inputSchema = true, outputSchema = true, revision = version }) {
  assert(typeof id === 'string' && id.length > 0, 'Capability id is required');
  assert(typeof version === 'string' && version.length > 0, 'Capability version is required');
  assert(['read', 'write'].includes(effect), 'Capability effect must be read or write');
  assert(typeof execute === 'function', 'Capability execute must be a function');
  for (const validator of [validateInput, validateOutput]) {
    assert(validator === undefined || typeof validator === 'function', 'Validator must be a function');
  }
  const contract = assertJSON({ description, inputSchema, outputSchema, revision });
  const digest = createHash('sha256').update(JSON.stringify({ ...contract, effect, execute: String(execute),
    validateInput: String(validateInput), validateOutput: String(validateOutput) })).digest('hex');
  return Object.freeze({ id, version, effect, execute, validateInput, validateOutput, ...contract, digest });
}

/** Method assets are instructions, not executable tools or implicit permissions. */
export function createMethod({ id, version, instructions, resources = [], requires = [], appliesTo = [], resourceContents = {} }) {
  assert(typeof id === 'string' && id.length > 0, 'Method id is required');
  assert(typeof version === 'string' && version.length > 0, 'Method version is required');
  assert(typeof instructions === 'string' && instructions.length > 0, 'Method instructions are required');
  assert(Array.isArray(resources) && resources.every(item => typeof item === 'string'), 'Method resources must be strings');
  assert(Array.isArray(requires) && requires.every(x => typeof x === 'string'), 'Method requires must be tool names');
  assert(Array.isArray(appliesTo) && appliesTo.every(x => typeof x === 'string'), 'Method appliesTo must be stage names');
  const contents = assertJSON(resourceContents);
  const digest = createHash('sha256').update(JSON.stringify({ instructions, resources, contents, requires, appliesTo })).digest('hex');
  return Object.freeze({ id, version, instructions, resources: Object.freeze([...resources]),
    requires: [...requires], appliesTo: assertJSON(appliesTo), resourceContents: contents, digest });
}

export function createWorker({ id, version, requires = [], methods = [], execute }) {
  assert(typeof id === 'string' && id.length > 0, 'Worker id is required');
  assert(typeof version === 'string' && version.length > 0, 'Worker version is required');
  assert(typeof execute === 'function', 'Worker execute must be a function');
  assert(Array.isArray(requires) && requires.every(x => typeof x === 'string' && x.length),
    'Worker requires must be capability names');
  assert(Array.isArray(methods) && methods.every(x => typeof x === 'string' && x.length), 'Worker methods must be method names');
  return Object.freeze({ id, version, requires: Object.freeze([...new Set(requires)]),
    methods: Object.freeze([...new Set(methods)]), execute });
}

/** A workflow describes topology. It contains no business-specific stages or providers. */
export function createWorkflow({ id, version, start, nodes }) {
  assert(typeof id === 'string' && id.length > 0, 'Workflow id is required');
  assert(typeof version === 'string' && version.length > 0, 'Workflow version is required');
  assert(Array.isArray(nodes) && nodes.length > 0, 'Workflow nodes are required');
  const ids = new Set();
  const clean = nodes.map(node => {
    assert(typeof node.id === 'string' && node.id.length > 0, 'Node id is required');
    assert(!['__proto__', 'constructor', 'prototype'].includes(node.id), 'Reserved node id');
    assert(!ids.has(node.id), `Duplicate node: ${node.id}`);
    ids.add(node.id);
    assert(['task', 'approval', 'end'].includes(node.type), `Invalid node type: ${node.type}`);
    assert(node.type !== 'task' || typeof node.worker === 'string', 'Task worker is required');
    assert(node.type !== 'approval' || (typeof node.role === 'string' && node.role.length),
      'Approval role is required');
    assert(node.type === 'end' || typeof node.next === 'string', `Node next is required: ${node.id}`);
    assert(node.reject === undefined || node.type === 'approval', 'Only approvals may define reject');
    if (node.input !== undefined) assertJSON(node.input, 'Node input');
    if (node.routes !== undefined) {
      assert(node.type === 'task' && typeof node.routes === 'object' && node.routes !== null,
        'Only task nodes may define outcome routes');
      assert(Object.values(node.routes).every(value => typeof value === 'string'), 'Route targets must be node ids');
    }
    if (node.invalidates !== undefined) assert(Array.isArray(node.invalidates) && node.invalidates.every(id => typeof id === 'string'),
      'invalidates must be node ids');
    return Object.freeze(assertJSON(node, 'Workflow node'));
  });
  assert(ids.has(start), 'Start node does not exist');
  for (const node of clean) {
    if (node.next !== undefined) assert(ids.has(node.next), `Unknown next node: ${node.next}`);
    if (node.reject !== undefined) assert(ids.has(node.reject), `Unknown reject node: ${node.reject}`);
    for (const target of Object.values(node.routes ?? {})) assert(ids.has(target), `Unknown route node: ${target}`);
    for (const target of node.invalidates ?? []) assert(ids.has(target), `Unknown invalidation node: ${target}`);
  }
  const reached = new Set();
  const walk = current => {
    if (reached.has(current)) return;
    reached.add(current);
    const node = clean.find(x => x.id === current);
    for (const next of [node.next, node.reject, ...Object.values(node.routes ?? {})]) if (next) walk(next);
  };
  walk(start);
  assert(reached.size === ids.size, 'Workflow contains unreachable nodes');
  assert(clean.some(node => node.type === 'end'), 'Workflow needs an end node');
  return Object.freeze({ id, version, start, nodes: Object.freeze(clean) });
}

/** Registration is explicit; bindings can change without modifying workflows. */
export function createRegistry() {
  const implementations = new Map();
  const bindings = new Map();
  return {
    register(capability) {
      const checked = createCapability(capability);
      const key = JSON.stringify([checked.id, checked.version]);
      assert(!implementations.has(key), `Implementation already registered: ${checked.id}@${checked.version}`);
      implementations.set(key, checked);
      return this;
    },
    bind(name, { id, version }) {
      assert(typeof name === 'string' && name.length, 'Binding name is required');
      assert(implementations.has(JSON.stringify([id, version])), `Implementation not registered: ${id}@${version}`);
      bindings.set(name, Object.freeze({ id, version }));
      return this;
    },
    snapshot(names) {
      const result = {};
      for (const name of names) {
        const binding = bindings.get(name);
        if (!binding) throw new FrameworkError('MISSING_CAPABILITY', `No binding for ${name}`, { name });
        Object.defineProperty(result, name, { value: { ...binding, digest: implementations.get(JSON.stringify([binding.id,binding.version])).digest }, enumerable: true });
      }
      return assertJSON(result);
    },
    resolve(binding) {
      const implementation = implementations.get(JSON.stringify([binding.id, binding.version]));
      if (!implementation) throw new FrameworkError('MISSING_CAPABILITY',
        `Pinned implementation unavailable: ${binding.id}@${binding.version}`);
      if (binding.digest && binding.digest !== implementation.digest) throw new FrameworkError('PROVIDER_MISMATCH', 'Pinned provider implementation changed; use an explicit new revision');
      return implementation;
    },
    list() {
      return [...bindings].map(([name, binding]) => ({ name, ...binding }));
    }
  };
}
