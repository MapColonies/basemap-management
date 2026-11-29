/* eslint-disable @typescript-eslint/naming-convention */
/**
 * Shared, type-only contract between `document.cts` (the orchestrator) and the one-file-per-component
 * schema modules under this directory. Type-only, so it compiles away entirely - every schema module
 * imports it with `import type`, never `require()`.
 */
import type * as Zod from 'zod';

type ZodTypeAny = Zod.ZodTypeAny;

/**
 * The two ways a schema module registers a component: `register` for a leaf (a registered copy of an
 * app-shared schema with no nested field replaced, so there is nothing in it that could have drifted)
 * and `registerJoint` for anything built by substituting another registered component into a nested
 * field - its (composed, reference) pair is recorded for `assertSchemasEquivalent` to check.
 */
export interface RegisterContext {
  register: <T extends ZodTypeAny>(name: string, schema: T, description?: string) => T;
  registerJoint: <T extends ZodTypeAny>(name: string, composed: T, reference: ZodTypeAny, description?: string) => T;
}
