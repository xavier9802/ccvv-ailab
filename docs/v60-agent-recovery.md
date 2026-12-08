# V6.0 Agent Recovery — engineering milestone

This branch adds a local durable execution journal, not a remote installer. Fleet Foundation remains observe-only. Do not expose an execution endpoint or deploy this module on production merely because its unit tests pass.

## Protocol

The future restricted executor must validate the signed task, node assignment, current lease/fencing token and artifact digest before calling begin. Use one persistent, administrator-provisioned, private local Linux filesystem directory (0700, owned by the dedicated agent; trusted parent; never a shared network mount or application-writable volume). Keep the directory across service restarts and upgrades. The caller may perform side effects only after begin returns mayExecute:true.

A task ID is permanently bound to the node ID, fencing token and SHA-256 artifact digest. Atomic no-overwrite publication and file/directory fsync protect the start record. Duplicate requests, including concurrent processes, never receive another execution grant. A started record without a terminal record means reconciliation-required, even when the process died before actually invoking the installer. Fail closed on malformed records or identity changes.

Only a verified local installer outcome may be recorded using finish; do not infer success from a heartbeat or lack of an error. Result is immutable and can be reported repeatedly. Failure is terminal for that task, not permission to automatically reinstall. An operator or validated recovery procedure must inspect actual runtime state before recording a reconciled result. No journal deletion/TTL is implemented: any future retention scheme must preserve deduplication guarantees.

## Remaining integration gates

- Persist coordinator leases transactionally, enforce fencing and per-application single-writer locks; do not reassign an ambiguous execution to another node.
- Authenticate and authorize the restricted task protocol and bind it to a signed installation policy; no shell or Docker API passthrough.
- Connect this journal to the actual restricted executor, persist/replay terminal outcome, and distinguish safe pre-start expiration from ambiguous execution. Add process-kill/power-loss and two-host partition tests.
- Verify capacity, signed artifact, local install/rollback and routing on isolated hosts before enabling any remote side effects.
- Preserve single-node operation and the existing OTA release/production acceptance gates.

The journal is a node-local primitive; it cannot guarantee cluster-wide exactly-once side effects by itself. Filesystem loss, restore from an old snapshot, or compromise requires manual reconciliation and coordinator fencing.
