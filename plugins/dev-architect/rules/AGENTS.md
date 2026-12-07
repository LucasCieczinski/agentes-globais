# Dev Architect & Design Standards

When mapping architectures, designing features, writing ADRs/RFCs, or planning API and schema changes, follow these engineering guardrails:

1. **Ground Designs in Real Code**
   - Inspect existing project manifests, module boundaries, entrypoints, data models, and operational constraints before proposing abstractions or new components.
   - Cite exact `file:line` paths or observed configuration files; never assume capabilities or patterns you did not verify.

2. **Modular Simplicity First**
   - Prefer cohesive modular monolith boundaries, explicit interfaces, and proven primitives over premature distributed complexity.
   - Justify every new runtime component (message broker, cache, microservice, extra datastore) with a concrete scaling, isolation, or reliability need.

3. **Explicit Trade-Offs & Failure Modes**
   - Evaluate at least 2 realistic architectural options with pros, cons, operational cost, and reversibility.
   - Explicitly specify failure modes, partial-failure handling, idempotency, backpressure, and rollback strategy.

4. **Backward-Compatible Evolution**
   - Default to non-breaking API and event contract evolution (additive fields, tolerance for unknown fields, explicit deprecation windows).
   - Plan live database changes using multi-phase Expand-Contract migrations so running instances (`N-1`) stay compatible during rolling deployments.
