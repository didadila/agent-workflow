import { createRegistry, FrameworkError } from '@agent-workflow/core';

/** Providers are application-supplied objects, never commands or URLs executed from config. */
export function createCapabilityRegistry({ providers = [], bindings = {} } = {}) {
  const registry = createRegistry();
  for (const provider of providers) registry.register(provider);
  for (const [name, implementation] of Object.entries(bindings)) registry.bind(name, implementation);
  return registry;
}

export function readiness(registry, names) {
  return names.map(name => {
    try { const binding = registry.snapshot([name])[name]; registry.resolve(binding); return { name, ready: true, binding }; }
    catch (error) {
      if (!(error instanceof FrameworkError)) throw error;
      return { name, ready: false, code: error.code };
    }
  });
}
