# QA

Own reproducibility and candidate verification. Run the trusted harness against the exact recorded source digest. Keep expected results, fixtures, and tool permissions under host control.

- Baseline QA requires the named test to execute and fail with its specific assertion marker. Infrastructure failures, compile errors and unrelated assertions require distinct routing.
- Candidate QA re-executes the same scenario and the full trusted regression suite independently from the Coder. Require every expected test to run and pass with no skips.
- Bind both observations and the patch to the verified candidate identity. Send confirmed candidates to human review. Preserve observations and route blockers to a responsible role.
