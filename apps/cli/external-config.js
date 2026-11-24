import { readFile, realpath } from 'node:fs/promises';
import { dirname, resolve, isAbsolute, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';

/** All executable modules are explicitly supplied by the environment owner. */
export async function loadExternalConfig(filename) {
  const base = dirname(resolve(filename));
  const config = parse(await readFile(filename, 'utf8'));
  const path = value => isAbsolute(value) ? value : resolve(base, value);
  const flowDefinition = config.workflow ? parse(await readFile(path(config.workflow), 'utf8')) : undefined;
  const injected = config.adapter ? await import(pathToFileURL(path(config.adapter)).href).then(module => module.configure(config.options ?? {})) : {};
  const methods = config.methods ? await Promise.all(config.methods.map(async method => {
    const entry = path(method.file), packageRoot = await realpath(dirname(entry));
    const source = (await readFile(entry, 'utf8')).trimEnd();
    const frontmatter = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
    const metadata = frontmatter ? parse(frontmatter[1]) ?? {} : {};
    const resources = method.resources ?? metadata.resources ?? [];
    if (!Array.isArray(resources) || resources.some(name => typeof name !== 'string')) throw new Error('Skill resources must be a list of relative filenames');
    const resourceContents = {};
    for (const name of resources) {
      if (isAbsolute(name)) throw new Error('Skill resources must be relative to their package');
      const resource = await realpath(resolve(packageRoot, name));
      if (relative(packageRoot, resource).startsWith('..')) throw new Error('Skill resource escapes package');
      resourceContents[name] = await readFile(resource, 'utf8');
    }
    return { id: method.id, version: method.version, instructions: frontmatter ? source.slice(frontmatter[0].length) : source,
      resources, resourceContents, requires: method.requires ?? metadata.requires ?? [], appliesTo: method.appliesTo ?? metadata.appliesTo ?? [] };
  })) : injected.methods;
  const inspectionRubrics = config.inspections ? Object.fromEntries(await Promise.all(Object.entries(config.inspections).map(async ([stage, filename]) => {
    const rubricPath = path(filename);
    const rubric = parse(await readFile(rubricPath, 'utf8'));
    return [stage, { ...rubric, prompt: await readFile(resolve(dirname(rubricPath), rubric.promptFile), 'utf8') }];
  }))) : injected.inspectionRubrics;
  return { ...injected, ...(flowDefinition ? { flowDefinition } : {}),...(config.collaboration?{collaboration:config.collaboration}:{}),...(config.humanGates?{humanGates:config.humanGates}:{}), ...(config.stageOverrides ? { stageOverrides: config.stageOverrides } : {}), ...(inspectionRubrics ? { inspectionRubrics } : {}), ...(methods ? { methods } : {}), ...(config.bindings ? { bindings: config.bindings } : {}),
    external: { filename: resolve(filename), auditDirectory: config.auditDirectory ? path(config.auditDirectory) : resolve(base, 'logs') } };
}
