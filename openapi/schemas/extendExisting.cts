/* eslint-disable @typescript-eslint/naming-convention */
import type * as Zod from 'zod';

type ExtendedShape<Base extends Zod.AnyZodObject, Augmentation extends Record<string, Zod.ZodTypeAny>> = Omit<Base['shape'], keyof Augmentation> &
  Augmentation;

/**
 * `.extend()` restricted to only keys that already exist on `base`'s own shape: a typo or a
 * well-intentioned new field fails to compile instead of silently widening what the schema validates -
 * every joint under `./schemas` exists only to swap in an OpenAPI-equivalent replacement for a field
 * `base` already declares (or, for an output entity reusing a write/input schema, to reinterpret one as
 * its output shape - e.g. `basemap.cts`'s `layers`), never to add a field of its own.
 *
 * `augmentation`'s declared parameter type (`Augmentation & Record<keys not in Base, never>`) is what
 * actually enforces this: a caller's extra key gets its value's type forced against `never`, which fails
 * to compile regardless of whether the call also spreads another object into the literal - ordinary
 * excess-property checking (an object-literal-only check) would otherwise be silently skipped the moment
 * a spread (e.g. `{ ...roleFlags, thumbnail, layers }`) is present.
 *
 * Only the key set is constrained, not field-by-field type compatibility: a reinterpretation like that
 * `layers` override genuinely does change the field's type, and `assertSchemasEquivalent` (not this
 * helper) is what proves the result is still a faithful *document* of the real Zod schema - this helper
 * only guards against the key set itself silently growing.
 */
function extendExisting<Base extends Zod.AnyZodObject, Augmentation extends Record<string, Zod.ZodTypeAny>>(
  base: Base,
  augmentation: Augmentation & Record<Exclude<keyof Augmentation, keyof Base['shape']>, never>
): Zod.ZodObject<ExtendedShape<Base, Augmentation>> {
  return base.extend(augmentation) as Zod.ZodObject<ExtendedShape<Base, Augmentation>>;
}

const extendExistingModule = { extendExisting };
module.exports = extendExistingModule;
export type ExtendExistingModule = typeof extendExistingModule;
