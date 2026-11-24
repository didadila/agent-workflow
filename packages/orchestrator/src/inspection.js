import { FrameworkError } from '@agent-workflow/core';
import {validateAssessment} from '@agent-workflow/worker-runtime/assessment';

export function validateInspection(report, rubric, {requireDetails=false}={}) {
  const invalid = message => { throw new FrameworkError('INVALID_INSPECTION', message); };
  if (!rubric?.criteria?.length || !rubric.prompt || !rubric.version) invalid('Versioned stage rubric and prompt required');
  if (!Array.isArray(report?.criteria)) invalid('Inspector must return criterion-level decisions');
  const expected = new Map(rubric.criteria.map(item => [item.id, item]));
  const seen = new Set();
  for (const item of report.criteria) {
    if (!expected.has(item.id) || seen.has(item.id)) invalid(`Unknown or duplicate criterion ${item.id}`);
    seen.add(item.id);
    if (!['pass','fail','blocked','not_applicable'].includes(item.verdict)) invalid(`Invalid verdict ${item.id}`);
    if (typeof item.reason !== 'string' || !item.reason.trim()) invalid(`Reason required ${item.id}`);
    if(requireDetails)validateAssessment(item.assessment,{verdict:item.verdict});
    if (!['blocker','major','minor','none'].includes(item.severity)) invalid(`Severity required ${item.id}`);
    if (typeof item.finding !== 'string') invalid(`Finding field required ${item.id}`);
    if (!Array.isArray(item.evidenceRefs) || item.evidenceRefs.some(ref => typeof ref !== 'string' || !ref.trim())) invalid(`Invalid evidence ${item.id}`);
    if (item.verdict === 'pass' && !item.evidenceRefs.length) invalid(`Passing criterion requires evidence ${item.id}`);
    if (item.verdict === 'not_applicable' && (!expected.get(item.id).allowNotApplicable || !item.evidenceRefs.length)) invalid(`Unapproved N/A ${item.id}`);
    if (item.verdict === 'fail' && (typeof item.finding !== 'string' || !item.finding.trim())) invalid(`Concrete finding required ${item.id}`);
  }
  if (seen.size !== expected.size) invalid('Missing criteria');
  const status = report.criteria.some(item => item.verdict === 'fail') ? 'failed'
    : report.criteria.some(item => item.verdict === 'blocked') ? 'blocked' : 'passed';
  if (report.status !== status) invalid('Overall status does not match criterion decisions');
  return { ...report, evidenceRefs: [...new Set(report.criteria.flatMap(item => item.evidenceRefs))] };
}
