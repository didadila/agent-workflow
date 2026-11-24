import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve, join } from 'node:path';
import { createDelivery } from '../../flow-packs/delivery/index.js';
import { createFileStore } from '@agent-workflow/storage/file';
import { loadExternalConfig } from './external-config.js';

export const root = fileURLToPath(new URL('../../', import.meta.url));
export async function bootstrap(adapterPath, configPath = process.env.AGENT_WORKFLOW_CONFIG) {
  const injected = configPath ? await loadExternalConfig(configPath) : adapterPath ? await import(pathToFileURL(resolve(adapterPath)).href).then(module => module.configure()) : {};
  const create = injected.createProject ?? createDelivery;
  return create({ root, ...injected, mode: 'production', store: injected.store ?? createFileStore(join(root, '.local/runs')) });
}
