# Inventory Bug repair

PostgreSQL is the source of truth for inventory quantities. Redis serves short-lived cached reads. The HTTP API supports GET and PUT for an item ID. PUT accepts a nonnegative integer and creates or updates a record. A missing item returns HTTP 404. After a successful update, the next read must observe the new quantity.

Case workspaces already contain the assigned defect. Each case is independent and has its own immutable baseline. Candidate edits are isolated. The run ends at human review with the candidate and QA evidence.
