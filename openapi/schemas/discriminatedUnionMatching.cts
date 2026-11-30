/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention */
import type * as Zod from 'zod';

const { z } = require('zod') as typeof Zod;

/**
 * `z.discriminatedUnion()` restricted to exactly as many branches as `reference` (the real app-shared/
 * service schema this joint stands for) has: a branch added straight into the array literal - without a
 * matching parameter actually sourced from a registered component - fails to compile right away, instead
 * of only being caught by `assertSchemasEquivalent` once the document is next generated or tested.
 * `{ [K in keyof Options]: ... }` maps over `reference.options`'s own (concrete, literal-length) tuple
 * type, so the `options` parameter here is a tuple of exactly that length - one element too many or too
 * few fails with "Source has N element(s) but target allows/requires M".
 *
 * Only the branch COUNT is enforced here; `assertSchemasEquivalent` is still what proves each branch's
 * shape (and the discriminant values themselves) is a faithful match - this only closes the gap where a
 * stray extra (or accidentally dropped) branch would otherwise compile cleanly.
 */
function discriminatedUnionMatching<
  Discriminator extends string,
  Options extends readonly [Zod.ZodDiscriminatedUnionOption<Discriminator>, ...Zod.ZodDiscriminatedUnionOption<Discriminator>[]],
>(
  discriminator: Discriminator,
  reference: { options: Options },
  options: { [K in keyof Options]: Zod.AnyZodObject }
): Zod.ZodDiscriminatedUnion<Discriminator, Options> {
  return z.discriminatedUnion(discriminator, options as unknown as Options);
}

const discriminatedUnionMatchingModule = { discriminatedUnionMatching };
module.exports = discriminatedUnionMatchingModule;
export type DiscriminatedUnionMatchingModule = typeof discriminatedUnionMatchingModule;
