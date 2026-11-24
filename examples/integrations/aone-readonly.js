import { createAoneReadProvider } from '../../packages/adapters/tools/aone-mcp.js';

export async function configure() {
  return {
    providers: [
      createAoneReadProvider({ id: 'aone-km.document-read', server: 'aone-km', tool: 'fetchExternalContentByUrl' }),
      { id: 'supplied-requirement.read', version: '1', effect: 'read', execute: async input => {
        if (!input || (!input.url && !input.description)) throw new Error('Requirement URL or description required');
        return { source: 'user-input', ...input };
      } }
    ],
    bindings: {
      'document.read': { id: 'aone-km.document-read', version: '1' },
      'requirement.read': { id: 'supplied-requirement.read', version: '1' }
    }
  };
}
