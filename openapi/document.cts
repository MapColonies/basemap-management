/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention */
/**
 * Builds openapi3.yaml from the Zod schemas that actually validate requests and persisted data
 * (`@map-colonies/app-shared`), using only the public API of `@asteasolutions/zod-to-openapi`.
 *
 * This is a CommonJS TypeScript module run by plain Node (native type stripping - no tsx, no build), as
 * are the one-file-per-component schema modules under `./schemas` that this one orchestrates. It must
 * stay CommonJS: `@map-colonies/app-shared` is CommonJS and therefore uses zod's CommonJS build. An ES
 * module here would import zod's ES build - a second, unpatched copy of every Zod class.
 *
 * How `$ref`s are produced without touching library internals:
 * `registry.register(name, schema)` returns a *copy* of `schema` that carries the component name. The
 * app-shared compositions (e.g. `BasemapWriteInputSchema.layers[].source`) were built from the
 * un-named originals, so they would be inlined. Each schema module under `./schemas` therefore re-composes
 * its one component with `.extend()` / `z.discriminatedUnion()`, replacing only the nested field with its
 * registered copy (received as a parameter, from whichever earlier module produced it) - `registerSchemas()`
 * below is the composition root that calls them bottom-up and threads the results through. Every
 * validation rule still comes from app-shared; `assertSchemasEquivalent` proves at generation time that
 * each composed schema is identical to the app-shared schema it stands for - `registerJoint()` (passed to
 * every schema module as part of `RegisterContext`) records that (composed, reference) pair itself, so a
 * new joint can't be added to the document without also being checked. Only genuine leaves (a registered
 * copy of an app-shared schema with no nested field replaced) skip this and use plain `register()`
 * instead, since there is nothing in them that could have drifted from what they're a copy of.
 */
import type * as ZodToOpenApi from '@asteasolutions/zod-to-openapi';
import type * as JsYaml from 'js-yaml';
import type * as Prettier from 'prettier';
import type * as Zod from 'zod';
import type { RegisterContext } from './schemas/types.cts';
import type { BasemapModule } from './schemas/basemap.cts';
import type { BasemapLayerInputModule } from './schemas/basemapLayerInput.cts';
import type { BasemapLayerOutputModule } from './schemas/basemapLayerOutput.cts';
import type { BasemapLayerSourceInputModule } from './schemas/basemapLayerSourceInput.cts';
import type { BasemapLayerSourceOutputModule } from './schemas/basemapLayerSourceOutput.cts';
import type { BasemapThumbnailModule } from './schemas/basemapThumbnail.cts';
import type { BasemapWriteInputModule } from './schemas/basemapWriteInput.cts';
import type { CapabilityModule } from './schemas/capability.cts';
import type { CatalogResourceLayerSourceModule } from './schemas/catalogResourceLayerSource.cts';
import type { ExternalLayerDetailsModule } from './schemas/externalLayerDetails.cts';
import type { ExternalLayerSourceModule } from './schemas/externalLayerSource.cts';
import type { LayerRasterRecordModule } from './schemas/layerRasterRecord.cts';
import type { RasterUniquenessModule } from './schemas/rasterUniqueness.cts';

type OpenAPIRegistryType = ZodToOpenApi.OpenAPIRegistry;
type RouteConfig = ZodToOpenApi.RouteConfig;
type ZodTypeAny = Zod.ZodTypeAny;

const { z } = require('zod') as typeof Zod;
const { extendZodWithOpenApi, OpenAPIRegistry, OpenApiGeneratorV3 } = require('@asteasolutions/zod-to-openapi') as typeof ZodToOpenApi;
const { registerCapability } = require('./schemas/capability.cts') as CapabilityModule;
const { registerProtocol, registerExternalLayerDetails } = require('./schemas/externalLayerDetails.cts') as ExternalLayerDetailsModule;
const { registerRasterUniqueness } = require('./schemas/rasterUniqueness.cts') as RasterUniquenessModule;
const { registerBasemapThumbnail } = require('./schemas/basemapThumbnail.cts') as BasemapThumbnailModule;
const { registerLayerRasterRecord } = require('./schemas/layerRasterRecord.cts') as LayerRasterRecordModule;
const { registerDomain, registerCatalogResourceLayerSource } =
  require('./schemas/catalogResourceLayerSource.cts') as CatalogResourceLayerSourceModule;
const { registerExternalLayerSource } = require('./schemas/externalLayerSource.cts') as ExternalLayerSourceModule;
const { registerBasemapLayerSourceInput } = require('./schemas/basemapLayerSourceInput.cts') as BasemapLayerSourceInputModule;
const { registerBasemapLayerInput } = require('./schemas/basemapLayerInput.cts') as BasemapLayerInputModule;
const { registerBasemapWriteInput } = require('./schemas/basemapWriteInput.cts') as BasemapWriteInputModule;
const { registerBasemapLayerSourceOutput } = require('./schemas/basemapLayerSourceOutput.cts') as BasemapLayerSourceOutputModule;
const { registerBasemapLayerOutput } = require('./schemas/basemapLayerOutput.cts') as BasemapLayerOutputModule;
const { registerBasemap } = require('./schemas/basemap.cts') as BasemapModule;

extendZodWithOpenApi(z);

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

const OPENAPI_VERSION = '3.0.1';
const GENERATED_FILE_HEADER = [
  '# GENERATED FILE - DO NOT EDIT.',
  '# Generated from the Zod schemas (@map-colonies/app-shared and src/basemaps/models) by openapi/document.cts.',
  '# Run `npm run generate:openapi` to regenerate it, then `npm run generate:openapi-types`.',
].join('\n');

/**
 * The service's own plain `.ts` model files (e.g. `catalogTypes.ts`) are loaded as ES modules (plain
 * Node, typeless package), so they use zod's ES build. Patch that copy too before registering anything
 * built from it.
 */
async function extendEsmZod(): Promise<void> {
  const esmZod = await import('zod');
  extendZodWithOpenApi(esmZod.z);
}

/** Registers the reusable components and returns the composed schemas used by the operations. */
function registerSchemas(registry: OpenAPIRegistryType): ComposedSchemas {
  const register = <T extends ZodTypeAny>(name: string, schema: T, description?: string): T =>
    registry.register(name, description === undefined ? schema : schema.openapi({ description }));

  // Every joint records its (composed, reference) pair here instead of a hand-maintained list at the end,
  // so a new named component can't be added to the document without also being proven faithful to the
  // Zod schema it stands for.
  const equivalences: SchemaEquivalence[] = [];
  const registerJoint = <T extends ZodTypeAny>(name: string, composed: T, reference: ZodTypeAny, description?: string): T => {
    equivalences.push({ name, composed, reference });
    return register(name, composed, description);
  };

  // Composition root: each call is one schema module's `register*()` function (see `./schemas`), given
  // only the `RegisterContext` and whichever earlier results it needs, bottom-up. The call order below
  // *is* the dependency graph - reading it top to bottom tells you how the document is built.
  const ctx: RegisterContext = { register, registerJoint };

  const capability = registerCapability(ctx);
  const protocol = registerProtocol(ctx);
  const domain = registerDomain(ctx);
  const uniqueness = registerRasterUniqueness(ctx);
  const thumbnail = registerBasemapThumbnail(ctx);
  const layerRasterRecord = registerLayerRasterRecord(ctx);

  const { catalogSource, catalogResourceLayerSourceShape } = registerCatalogResourceLayerSource(ctx, domain, uniqueness);
  const details = registerExternalLayerDetails(ctx, protocol);
  const { externalSource, externalLayerSourceShape } = registerExternalLayerSource(ctx, details);
  const sourceInput = registerBasemapLayerSourceInput(ctx, catalogSource, externalSource);
  const layerInput = registerBasemapLayerInput(ctx, sourceInput);
  const writeInput = registerBasemapWriteInput(ctx, thumbnail, layerInput);

  const sourceOutput = registerBasemapLayerSourceOutput(
    ctx,
    catalogResourceLayerSourceShape,
    externalLayerSourceShape,
    layerRasterRecord,
    capability
  );
  const { layerOutput } = registerBasemapLayerOutput(ctx, sourceOutput, capability);
  const basemap = registerBasemap(ctx, thumbnail, layerOutput);

  return { writeInput, basemap, equivalences };
}

function registerPaths(registry: OpenAPIRegistryType, schemas: ComposedSchemas): void {
  const ERROR_COMPONENT = 'error';
  registry.register(ERROR_COMPONENT, z.object({ message: z.string() }));
  const json = (schema: ZodTypeAny): { content: { 'application/json': { schema: ZodTypeAny } } } => ({
    content: { 'application/json': { schema } },
  });
  // registerComponent() takes plain OpenAPI objects, so the error body is referenced by name
  const errorRef = { $ref: `#/components/schemas/${ERROR_COMPONENT}` };
  registry.registerComponent('responses', 'badRequest', { description: 'Bad Request', content: { 'application/json': { schema: errorRef } } });
  registry.registerComponent('responses', 'notFound', { description: 'Not Found', content: { 'application/json': { schema: errorRef } } });
  registry.registerComponent('responses', 'conflict', {
    description:
      "Conflict - a Basemap with the same id already exists (ids are derived from the Basemap's layer sources), or the Basemap is the current default and therefore cannot be deleted",
    content: { 'application/json': { schema: errorRef } },
  });
  registry.registerComponent('responses', 'badGateway', {
    description: 'Bad Gateway - a dependency (e.g. the Raster Catalog) could not be reached',
    content: { 'application/json': { schema: errorRef } },
  });
  const badRequest = { $ref: '#/components/responses/badRequest' };
  const notFound = { $ref: '#/components/responses/notFound' };
  const conflict = { $ref: '#/components/responses/conflict' };
  const badGateway = { $ref: '#/components/responses/badGateway' };

  const basemapId = registry.registerParameter('basemapId', z.string().openapi({ param: { name: 'basemapId', in: 'path' } }));
  const params = z.object({ basemapId });
  const tags = ['basemaps'];

  const routes: RouteConfig[] = [
    {
      method: 'get',
      path: '/basemaps',
      operationId: 'listBasemaps',
      tags,
      summary: 'List all Basemaps',
      responses: { 200: { description: 'OK', ...json(z.array(schemas.basemap)) }, 400: badRequest },
    },
    {
      method: 'post',
      path: '/basemaps',
      operationId: 'createBasemap',
      tags,
      summary:
        "Create a new Basemap. The thumbnail must be a ready URL - uploading the image itself is handled by catalog-web-app-bff (via data-service), not by this service. Every CATALOG_RESOURCE layer is resolved against the Raster Catalog before persisting; the request is rejected if any layer does not exist there. The id is not supplied by the caller: it is derived deterministically from the set of the Basemap's layer sources (catalog resources by productId + productType, external layers by url), so creating a Basemap whose layer sources match an existing one is rejected with 409.",
      request: { body: { required: true, ...json(schemas.writeInput) } },
      responses: { 201: { description: 'Created', ...json(schemas.basemap) }, 400: badRequest, 409: conflict, 502: badGateway },
    },
    {
      method: 'post',
      path: '/basemaps/import/validate',
      operationId: 'validateBasemapImport',
      tags,
      summary:
        "Parse and validate a Basemap export package (ZIP) without persisting anything. Returns the reviewed Basemap - its thumbnail as a data URL, not yet hosted, and its `id` set to the placeholder 'DUMMY' (never a real identity) - with every catalog layer resolved against this environment's catalog and MapProxy. Resolution failures are reported, never silently dropped.",
      request: {
        body: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: z.object({
                package: z.string().openapi({ format: 'binary', description: 'The Basemap export ZIP package (basemap.json + thumbnail binary).' }),
              }),
            },
          },
        },
      },
      responses: { 200: { description: 'OK', ...json(schemas.basemap) }, 400: badRequest },
    },
    {
      method: 'get',
      path: '/basemaps/{basemapId}',
      operationId: 'getBasemap',
      tags,
      summary: 'Get a single Basemap',
      request: { params },
      responses: { 200: { description: 'OK', ...json(schemas.basemap) }, 404: notFound },
    },
    {
      method: 'put',
      path: '/basemaps/{basemapId}',
      operationId: 'updateBasemap',
      tags,
      summary:
        'Fully replace a Basemap. The path identifies the Basemap being replaced; the id of the result is re-derived from the submitted layer sources, exactly as on create, so an update that adds, removes or re-sources a layer replaces the stored entry with one under a new id (changing the name, thumbnail, roles, layer order, opacity or layer ids does not change it). Every CATALOG_RESOURCE layer is resolved against the Raster Catalog before persisting; the request is rejected if any layer does not exist there. If the re-derived id already belongs to another Basemap, the update is rejected with 409 and nothing is changed.',
      request: { params, body: { required: true, ...json(schemas.writeInput) } },
      responses: { 200: { description: 'OK', ...json(schemas.basemap) }, 400: badRequest, 404: notFound, 409: conflict, 502: badGateway },
    },
    {
      method: 'delete',
      path: '/basemaps/{basemapId}',
      operationId: 'deleteBasemap',
      tags,
      summary: 'Delete a Basemap',
      description:
        'Delete a Basemap. A Basemap that is the current default (isCurrent) cannot be deleted: the request is rejected with 409 and nothing is changed; make another Basemap the default first. Neither role is reassigned automatically, and deleting the last remaining Basemap is allowed.',
      request: { params },
      responses: { 204: { description: 'No Content' }, 404: notFound, 409: conflict },
    },
    {
      method: 'get',
      path: '/basemaps/{basemapId}/export',
      operationId: 'exportBasemap',
      tags,
      summary: 'Export a Basemap as a self-contained, portable ZIP package (configuration + thumbnail binary; no Raster tiles/data).',
      request: { params },
      responses: {
        200: {
          description: 'OK',
          headers: {
            'Content-Disposition': {
              description:
                'An `attachment` disposition naming the package after the Basemap, so a browser downloads it under a meaningful name. Non-ASCII names (e.g. Hebrew) are carried by the RFC 5987 `filename*` form alongside an ASCII `filename` fallback.',
              schema: { type: 'string', example: `attachment; filename="World Imagery.zip"; filename*=UTF-8''World%20Imagery.zip` },
            },
          },
          content: { 'application/zip': { schema: z.string().openapi({ format: 'binary' }) } },
        },
        404: notFound,
      },
    },
  ];
  routes.forEach((route) => registry.registerPath(route));
}

// ---------------------------------------------------------------------------------------------------
// Equivalence guard
// ---------------------------------------------------------------------------------------------------

// Keywords that only document a schema. `discriminator` is a hint derived from the oneOf branches
// (which are compared), and it can only be emitted when the branches are named components.
const DOCUMENTATION_KEYWORDS = new Set(['description', 'title', 'example', 'examples', 'externalDocs', 'discriminator']);

/**
 * `enum` is a real validation constraint almost everywhere (e.g. `domain`, `SourceType`), so it stays a
 * compared keyword by default - unlike `DOCUMENTATION_KEYWORDS`, which drops a keyword everywhere. These
 * two paths are the one deliberate exception: `protocol`/`productType` stay plain, unconstrained
 * `z.string()` in app-shared itself (and in every other direct caller of those schemas, e.g. the
 * standalone migration scripts) so their known-value list (`PROTOCOLS`/`RASTER_PRODUCT_TYPES` in
 * `src/basemaps/models/types.ts`) can keep growing without changing app-shared. The `.openapi({ enum })`
 * `registerProtocol`/`registerRasterUniqueness` add on top *is* enforced, though - this service's own
 * `POST`/`PUT /basemaps` requests go through `express-openapi-validator` against the generated
 * openapi3.yaml, so an out-of-list value is rejected there. That's an intentional, documented departure
 * from app-shared's own (enum-less) validation rather than a drift bug, so it's allowed to differ from
 * the reference here instead of being flagged - matched by suffix so it applies under every joint that
 * embeds `details.protocol`/`uniqueness.productType`, however deep its own path happens to be.
 */
const DOCUMENTATION_ENUM_PATH_SUFFIXES = [
  // `rasterUniqueness`'s own joint (the field is the subject itself) and every joint that embeds it
  // under a field named `uniqueness` (`catalogResourceLayerSource` and everything built from it).
  '/properties/productType/enum',
  '/properties/uniqueness/properties/productType/enum',
  // `externalLayerDetails`'s own joint (the field is the subject itself) and every joint that embeds it
  // under a field named `details` (`externalLayerSource` and everything built from it).
  '/properties/protocol/enum',
  '/properties/details/properties/protocol/enum',
];

function isJsonObject(value: JsonValue | undefined): value is { [key: string]: JsonValue } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Inlines every `$ref`, drops documentation-only keywords and unwraps single-element `allOf` wrappers. */
function resolveSchema(node: JsonValue, components: Record<string, JsonValue>, stack: string[] = []): JsonValue {
  if (Array.isArray(node)) {
    return node.map((item) => resolveSchema(item, components, stack));
  }
  if (!isJsonObject(node)) {
    return node;
  }
  const ref = node.$ref;
  if (typeof ref === 'string') {
    const name = ref.replace('#/components/schemas/', '');
    const target = components[name];
    if (target === undefined || stack.includes(name)) {
      throw new Error(`cannot resolve ${ref}`);
    }
    return resolveSchema(target, components, [...stack, name]);
  }
  const resolved: Record<string, JsonValue> = {};
  for (const [key, value] of Object.entries(node)) {
    if (DOCUMENTATION_KEYWORDS.has(key)) {
      continue;
    }
    if (key === 'properties' && isJsonObject(value)) {
      // property NAMES are data, not keywords: a property called "description" must be kept
      resolved[key] = Object.fromEntries(Object.entries(value).map(([name, schema]) => [name, resolveSchema(schema, components, stack)]));
      continue;
    }
    resolved[key] = resolveSchema(value, components, stack);
  }
  // `allOf: [{ $ref }, { description }]` is how a documented reference is emitted; once documentation is
  // dropped, the empty member and then a single-member wrapper mean nothing
  if (Array.isArray(resolved.allOf)) {
    resolved.allOf = resolved.allOf.filter((member) => !isJsonObject(member) || Object.keys(member).length > 0);
  }
  const allOf = resolved.allOf;
  if (Object.keys(resolved).length === 1 && Array.isArray(allOf) && allOf.length === 1 && allOf[0] !== undefined) {
    return allOf[0];
  }
  // JSON Schema/OpenAPI treat an absent `additionalProperties` as `true` - zod-to-openapi only ever emits
  // the key for `.strict()` (false) or `.catchall()` (a schema), never to spell out the "true" default, so
  // without this an explicit `additionalProperties: true` (needed to work around zod-to-openapi never
  // emitting it for `.passthrough()`) would look like a difference from a schema that simply omitted it.
  if (resolved.type === 'object' && isJsonObject(resolved.properties) && resolved.additionalProperties === undefined) {
    resolved.additionalProperties = true;
  }
  return resolved;
}

/** The fully resolved JSON schema a Zod schema produces, exactly as it would appear in openapi3.yaml. */
function toResolvedJsonSchema(schema: ZodTypeAny): JsonValue {
  const SUBJECT = '__subject';
  const registry = new OpenAPIRegistry();
  registry.register(SUBJECT, schema);
  const { components } = new OpenApiGeneratorV3(registry.definitions).generateComponents();
  const schemas = (components?.schemas ?? {}) as Record<string, JsonValue>;
  const subject = schemas[SUBJECT];
  if (subject === undefined) {
    throw new Error('zod-to-openapi did not emit the subject schema');
  }
  return resolveSchema(subject, schemas);
}

function describeValue(value: JsonValue | undefined): string {
  return value === undefined ? 'missing' : JSON.stringify(value);
}

function findFirstDifference(composed: JsonValue | undefined, reference: JsonValue | undefined, path: string): string | undefined {
  if (Array.isArray(composed) && Array.isArray(reference)) {
    if (composed.length !== reference.length) {
      return `${path}: ${composed.length} item(s) vs ${reference.length} in the reference`;
    }
    for (let index = 0; index < composed.length; index++) {
      const difference = findFirstDifference(composed[index], reference[index], `${path}/${index}`);
      if (difference !== undefined) {
        return difference;
      }
    }
    return undefined;
  }
  if (isJsonObject(composed) && isJsonObject(reference)) {
    const keys = [...new Set([...Object.keys(composed), ...Object.keys(reference)])].sort();
    for (const key of keys) {
      const difference = findFirstDifference(composed[key], reference[key], `${path}/${key}`);
      if (difference !== undefined) {
        return difference;
      }
    }
    return undefined;
  }
  if (JSON.stringify(composed) === JSON.stringify(reference)) {
    return undefined;
  }
  if (DOCUMENTATION_ENUM_PATH_SUFFIXES.some((suffix) => path.endsWith(suffix))) {
    return undefined;
  }
  return `${path}: ${describeValue(composed)} vs ${describeValue(reference)} in the reference`;
}

/**
 * Throws unless every composed schema produces exactly the same (resolved) JSON schema as the schema it
 * stands for: same properties, required fields, types, enums, bounds, patterns, nested schemas and union
 * branches. Only documentation keywords may differ.
 */
function assertSchemasEquivalent(equivalences: readonly SchemaEquivalence[]): void {
  for (const { name, composed, reference } of equivalences) {
    const difference = findFirstDifference(toResolvedJsonSchema(composed), toResolvedJsonSchema(reference), '');
    if (difference !== undefined) {
      throw new Error(
        `OpenAPI schema "${name}" no longer matches the Zod schema it documents (${difference || '/'}). ` +
          'Update the composition in openapi/document.cts to follow the app-shared schema.'
      );
    }
  }
}

// ---------------------------------------------------------------------------------------------------
// Document
// ---------------------------------------------------------------------------------------------------

/**
 * OpenAPI 3.0 has no `null` type. zod-to-openapi@7 renders `z.null()` as a bare `{ nullable: true }`,
 * which Ajv (express-openapi-validator) refuses to compile ("nullable" cannot be used without "type").
 * Rewrites exactly that shape into a schema that only admits `null`.
 *
 * A `$ref`'d schema wrapped in `.nullable()` (e.g. a nullable thumbnail) renders as
 * `allOf: [{ $ref }, { nullable: true }]` instead - two members that, taken together, demand a value be
 * both the referenced object shape and exactly `null`, which no value can satisfy (and which Ajv refuses
 * to compile for the same "nullable without type" reason as the bare case above, since the `allOf` wrapper
 * itself carries no `type`). That shape is rewritten into `oneOf: [{ $ref }, <the bare-null schema above>]`
 * - the reference's own fields, or exactly `null`, same as the bare case re-expressed as a union.
 */
function rewriteNullSchemas(node: JsonValue): JsonValue {
  if (Array.isArray(node)) {
    return node.map(rewriteNullSchemas);
  }
  if (!isJsonObject(node)) {
    return node;
  }
  const keys = Object.keys(node);
  if (keys.length === 1 && node.nullable === true) {
    return { type: 'object', nullable: true, enum: [null] };
  }
  const NULLABLE_REF_ALLOF_SIZE = 2;
  if (keys.length === 1 && Array.isArray(node.allOf) && node.allOf.length === NULLABLE_REF_ALLOF_SIZE) {
    const [reference, nullMarker] = node.allOf;
    if (isJsonObject(nullMarker) && Object.keys(nullMarker).length === 1 && nullMarker.nullable === true) {
      return { oneOf: [rewriteNullSchemas(reference as JsonValue), { type: 'object', nullable: true, enum: [null] }] };
    }
  }
  return Object.fromEntries(keys.map((key) => [key, rewriteNullSchemas(node[key] as JsonValue)]));
}

async function buildOpenApiDocument(): Promise<OpenApiDocument> {
  await extendEsmZod();
  const registry = new OpenAPIRegistry();
  const schemas = registerSchemas(registry);
  assertSchemasEquivalent(schemas.equivalences);
  registerPaths(registry, schemas);

  const document = new OpenApiGeneratorV3(registry.definitions).generateDocument({
    openapi: OPENAPI_VERSION,
    info: {
      title: 'basemap-management',
      description:
        'Persistence and domain operations for Basemaps (ordered compositions of map layers) consumed by the MapColonies Main App and other REST clients.',
      // deliberately not package.json's version: release bumps must not invalidate the committed artifact
      version: '1.1.1',
      license: { name: 'MIT', url: 'https://opensource.org/licenses/MIT' },
    },
    security: [{}],
  });
  return rewriteNullSchemas(document as unknown as JsonValue) as unknown as OpenApiDocument;
}

/** Deterministic YAML text of the document, formatted with the repository's prettier settings. */
async function serializeOpenApiDocument(document: OpenApiDocument, filePath: string): Promise<string> {
  const yaml = require('js-yaml') as typeof JsYaml;
  const prettier = require('prettier') as typeof Prettier;
  const body = yaml.dump(document, { noRefs: true, lineWidth: -1, sortKeys: false });
  const options = (await prettier.resolveConfig(filePath)) ?? {};
  return prettier.format(`${GENERATED_FILE_HEADER}\n${body}`, { ...options, parser: 'yaml', filepath: filePath });
}

const documentModule = {
  OPENAPI_VERSION,
  GENERATED_FILE_HEADER,
  extendEsmZod,
  registerSchemas,
  toResolvedJsonSchema,
  assertSchemasEquivalent,
  rewriteNullSchemas,
  buildOpenApiDocument,
  serializeOpenApiDocument,
};
module.exports = documentModule;

/** Type of `require('openapi/document.cts')`: this file is CommonJS, so it exports through `module.exports`. */
export type DocumentModule = typeof documentModule;
export type OpenApiDocument = ReturnType<InstanceType<typeof OpenApiGeneratorV3>['generateDocument']>;

/** A composed (OpenAPI-only) schema and the app-shared / service schema it must be identical to. */
export interface SchemaEquivalence {
  name: string;
  composed: ZodTypeAny;
  reference: ZodTypeAny;
}

export interface ComposedSchemas {
  writeInput: ZodTypeAny;
  basemap: ZodTypeAny;
  equivalences: SchemaEquivalence[];
}
