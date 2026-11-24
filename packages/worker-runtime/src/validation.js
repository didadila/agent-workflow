import Ajv from 'ajv';
import { FrameworkError } from '@agent-workflow/core';

/** Structural stage checks; business lineage belongs to the selected flow pack. */
export function createStageValidator(resultSchema, policy = {}) {
  const ajv = new Ajv({ allErrors: true, strict: true });
  const resultValidator = ajv.compile(resultSchema);
  return function validate(stage, result, { mode }) {
    if (!resultValidator(result)) throw new FrameworkError('INVALID_STAGE_RESULT', ajv.errorsText(resultValidator.errors));
    if (mode !== 'demo' && result.simulated && policy.rejectSimulatedInProduction) throw new FrameworkError('SIMULATED_EVIDENCE', 'Production stages cannot use simulated evidence');
    if (result.status !== 'passed') {
      if (!result.gaps.length) throw new FrameworkError('MISSING_FAILURE_REASON', 'Failed or blocked result needs gaps');
      return;
    }
    const missing = (stage.checks ?? []).filter(name => result.checks[name] !== true);
    if (missing.length) throw new FrameworkError('GATE_FAILED', `Required checks not passed: ${missing.join(', ')}`);
    if (policy.requireEvidence && !result.evidenceRefs.length) throw new FrameworkError('MISSING_EVIDENCE', 'Stage completion needs evidence references');
    if (result.gaps.length) throw new FrameworkError('UNRESOLVED_GAPS', 'Passed stages cannot contain unresolved gaps');
    const checkArtifacts = ajv.compile(stage.artifactSchema ?? { type: 'object', required: stage.artifacts,
      properties: Object.fromEntries(stage.artifacts.map(type => [type, { type: 'object', minProperties: 1 }])), additionalProperties: false });
    if (!checkArtifacts(result.artifacts)) throw new FrameworkError('INVALID_ARTIFACT', ajv.errorsText(checkArtifacts.errors));
  };
}
