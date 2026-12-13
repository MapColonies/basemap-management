#!/usr/bin/env node
/**
 * Migrates basemaps from the old `{ maps: [...] }` format to the PersistedBasemap[] format
 * consumed by config-server.
 *
 * Usage:
 *   node scripts/migrateBasemaps.js --input <oldFormat.json> --output <migrated.json> [--resolve-wmts-as-external[=true|false]]
 *
 * --resolve-wmts-as-external (optional, default: false; can also be set via the RESOLVE_WMTS_AS_EXTERNAL env var)
 *   Given alone (or followed by another option) it means true; an explicit value (`--resolve-wmts-as-external <value>`
 *   or `--resolve-wmts-as-external=<value>`, and the env var) must be `true` or `false`, case-insensitive - anything
 *   else is rejected with a usage error (exit code 1) instead of being guessed. The CLI argument wins over the env var.
 *   - true:  WMTS layers are migrated the same way as XYZ layers (source.type = EXTERNAL).
 *   - false: WMTS layers are migrated as CATALOG_RESOURCE sources, with productId/productType
 *            parsed out of the WMTS url's `{productId}-{productType}` path segment (the one
 *            immediately before the `{TileMatrixSet}` template token). When that segment can't
 *            be found/parsed, productId/productType are left null so the basemap shows up as an
 *            unresolved catalog layer for manual fixup in the UI, instead of failing migration.
 *
 * A basemap whose baseRasterLayers is empty (or missing) is omitted from the output entirely and
 * logged (with its id and title) instead of being migrated as a basemap with zero layers.
 *
 * The migrated basemap does NOT keep its legacy id: ids are derived from the migrated layers with
 * `generateBasemapId` from @map-colonies/app-shared/node, exactly as basemap-management derives them
 * when a basemap is created through the API, so a migrated basemap and an equivalent newly created
 * one get the same id. Two legacy basemaps that use the same set of layer sources therefore derive
 * the SAME id; since the collection requires unique ids, the first one is kept, every later one is
 * reported by name and legacy id and dropped from the output, and the migration exits with code 1.
 * Legacy ids are still used in all log messages, so the output can be traced back to the input.
 *
 * Malformed legacy entries are logged and skipped instead of crashing the migration: a `maps[N]` or
 * `baseRasterLayers[N]` entry that isn't an object (null, a primitive or an array) is skipped, a non-array
 * baseRasterLayers is treated as empty, and non-object layer `options` are ignored. A basemap left with no
 * layers this way is omitted like an empty one. An input whose top level isn't an object, or whose `maps`
 * isn't an array, is rejected with an error (exit code 1) and nothing is written.
 *
 * The legacy `isCurrent`/`isForPreview` flags are both carried over (missing means false). The old format
 * lets any number of basemaps claim either flag, while the collection allows at most one owner per flag,
 * so each flag is deduped on its own - the LAST basemap claiming it keeps it, every earlier one is reset
 * to false and the whole group is reported by legacy id. Because the flags are independent, one basemap
 * may keep both. A role owner dropped for having no layers or for failing schema validation takes its flag
 * with it, leaving the output with no owner for that flag, which the collection permits. A role owner
 * dropped as a DUPLICATE id is different: it is the same basemap as the entry kept in its place, so its
 * flags are transferred to that entry and the transfer is reported.
 *
 * baseRasterLayers[N].type may carry a `_LAYER` suffix (e.g. `XYZ_LAYER`) in the old format; it's
 * stripped before the WMTS check and before being used as the migrated layer's protocol. A layer with a missing,
 * non-string or blank type is logged (with its basemap and index) and migrated without a protocol, so its basemap
 * fails schema validation and is dropped from the output like any other invalid basemap.
 *
 * EXTERNAL layers keep `options.url` as `details.url`; every other option (e.g. WMTS `layer`/`style`/`format`/
 * `tileMatrixSetID`, XYZ `maximumLevel`) is kept as-is under `details.extras` - the only place the schema keeps
 * provider-specific keys (unknown keys directly under `details` are stripped).
 */

const fs = require('node:fs');
const path = require('node:path');
const { SourceType, PersistedBasemapSchema, BASEMAP_SUPPORTED_PROTOCOLS } = require('@map-colonies/app-shared');
const { generateBasemapId } = require('@map-colonies/app-shared/node');
const { Domain } = require('@map-colonies/types');

const PROTOCOLS = new Set(BASEMAP_SUPPORTED_PROTOCOLS);
const TILE_MATRIX_SET_TOKEN = '{TileMatrixSet}';
const LAYER_TYPE_SUFFIX = '_LAYER';
const RESOLVE_WMTS_AS_EXTERNAL_ARG = '--resolve-wmts-as-external';
const ROLE_FLAGS = ['isCurrent', 'isForPreview'];
const BOOLEAN_VALUES = new Map([
  ['true', true],
  ['false', false],
]);
const USAGE = 'Usage: node scripts/migrateBasemaps.js --input <oldFormat.json> --output <migrated.json> [--resolve-wmts-as-external[=true|false]]';

/** The old format's baseRasterLayers[N].type may be suffixed with `_LAYER` (e.g. `XYZ_LAYER`); strip it. */
function normalizeLayerType(type) {
  if (typeof type !== 'string') {
    return undefined;
  }
  const normalized = type.endsWith(LAYER_TYPE_SUFFIX) ? type.slice(0, -LAYER_TYPE_SUFFIX.length) : type;
  return normalized.trim().length > 0 ? normalized : undefined;
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function describeValue(value) {
  if (value === null) {
    return 'null';
  }
  if (Array.isArray(value)) {
    return 'an array';
  }
  return `a ${typeof value} (${JSON.stringify(value)})`;
}

function safeDecodeURIComponent(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function parseBoolean(value, source) {
  const parsed = BOOLEAN_VALUES.get(value.trim().toLowerCase());
  if (parsed === undefined) {
    throw new Error(`${source} must be "true" or "false" (case-insensitive), got "${value}"`);
  }
  return parsed;
}

function parseArgs(argv) {
  const args = { input: undefined, output: undefined, resolveWmtsAsExternal: undefined };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--input' || arg === '-i') {
      args.input = argv[(i += 1)];
    } else if (arg.startsWith('--input=')) {
      args.input = arg.slice('--input='.length);
    } else if (arg === '--output' || arg === '-o') {
      args.output = argv[(i += 1)];
    } else if (arg.startsWith('--output=')) {
      args.output = arg.slice('--output='.length);
    } else if (arg === RESOLVE_WMTS_AS_EXTERNAL_ARG) {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('-')) {
        args.resolveWmtsAsExternal = true;
      } else {
        args.resolveWmtsAsExternal = parseBoolean(next, RESOLVE_WMTS_AS_EXTERNAL_ARG);
        i += 1;
      }
    } else if (arg.startsWith(`${RESOLVE_WMTS_AS_EXTERNAL_ARG}=`)) {
      args.resolveWmtsAsExternal = parseBoolean(arg.slice(`${RESOLVE_WMTS_AS_EXTERNAL_ARG}=`.length), RESOLVE_WMTS_AS_EXTERNAL_ARG);
    }
  }
  return args;
}

function parseBooleanEnv(name, defaultValue) {
  const value = process.env[name];
  if (value === undefined || value.trim().length === 0) {
    return defaultValue;
  }
  return parseBoolean(value, `the ${name} environment variable`);
}

/**
 * Pulls `{productId}-{productType}` out of the path segment that precedes the `{TileMatrixSet}`
 * template token, e.g. `.../wmts/CYPRUS_LOW_RES-Orthophoto/{TileMatrixSet}/...` -> CYPRUS_LOW_RES / Orthophoto.
 */
function parseProductFromWmtsUrl(url) {
  let pathname;
  try {
    pathname = new URL(url).pathname;
  } catch {
    pathname = url.split('?')[0];
  }
  // `new URL(...)` percent-encodes the literal `{`/`}` template braces, so decode each segment before matching.
  const segments = pathname
    .split('/')
    .filter((segment) => segment.length > 0)
    .map((segment) => safeDecodeURIComponent(segment));
  const tokenIndex = segments.indexOf(TILE_MATRIX_SET_TOKEN);
  const candidate = tokenIndex > 0 ? segments[tokenIndex - 1] : undefined;
  if (candidate === undefined) {
    return { productId: null, productType: null };
  }

  const splitIndex = candidate.lastIndexOf('-');
  if (splitIndex <= 0) {
    return { productId: candidate, productType: null };
  }
  return { productId: candidate.slice(0, splitIndex), productType: candidate.slice(splitIndex + 1) };
}

function migrateLayerAsExternal(oldLayer, options, protocol, warnings) {
  if (protocol !== undefined && !PROTOCOLS.has(protocol)) {
    warnings.push(`layer "${oldLayer.id}" has unrecognized protocol "${protocol}"`);
  }
  const { url, ...extras } = options;
  return {
    id: oldLayer.id,
    order: oldLayer.zIndex,
    opacity: oldLayer.opacity,
    shouldBeUsedInModelDraping: oldLayer.shouldBeUsedInModelDraping,
    source: {
      type: SourceType.EXTERNAL,
      details: { protocol, name: oldLayer.id, url, ...(Object.keys(extras).length > 0 ? { extras } : {}) },
    },
  };
}

function migrateLayer(oldLayer, location, { resolveWmtsAsExternal }, warnings) {
  let options = oldLayer.options ?? {};
  if (!isRecord(options)) {
    warnings.push(`layer "${oldLayer.id}" (${location}) has options that are ${describeValue(options)}, not an object - ignored`);
    options = {};
  }
  const layerType = normalizeLayerType(oldLayer.type);
  if (layerType === undefined) {
    const typeDescription = oldLayer.type === undefined ? 'no type' : `an invalid type ${JSON.stringify(oldLayer.type)}`;
    warnings.push(
      `layer "${oldLayer.id}" (${location}) has ${typeDescription} - migrated without a protocol, so its basemap fails schema validation`
    );
    return migrateLayerAsExternal(oldLayer, options, undefined, warnings);
  }
  if (layerType === 'WMTS' && !resolveWmtsAsExternal) {
    const { productId, productType } = parseProductFromWmtsUrl(typeof options.url === 'string' ? options.url : '');
    if (productId === null || productType === null) {
      warnings.push(`layer "${oldLayer.id}" has a WMTS url that could not be parsed into productId/productType - left unresolved`);
    }
    return {
      id: oldLayer.id,
      order: oldLayer.zIndex,
      opacity: oldLayer.opacity,
      shouldBeUsedInModelDraping: oldLayer.shouldBeUsedInModelDraping,
      source: {
        type: SourceType.CATALOG_RESOURCE,
        domain: Domain.RASTER,
        uniqueness: { productId, productType },
      },
    };
  }

  return migrateLayerAsExternal(oldLayer, options, layerType, warnings);
}

function getLayerEntries(oldBasemap, warnings) {
  const label = `basemap "${oldBasemap.title}" (${oldBasemap.id})`;
  const oldLayers = oldBasemap.baseRasterLayers ?? [];
  if (!Array.isArray(oldLayers)) {
    warnings.push(`${label} has baseRasterLayers that are ${describeValue(oldLayers)}, not an array - treated as empty`);
    return [];
  }
  const entries = [];
  oldLayers.forEach((oldLayer, index) => {
    const location = `${label}, baseRasterLayers[${index}]`;
    if (isRecord(oldLayer)) {
      entries.push({ oldLayer, location });
    } else {
      warnings.push(`${location} is ${describeValue(oldLayer)}, not a layer object - skipped`);
    }
  });
  return entries;
}

function migrateBasemap({ oldBasemap, layerEntries }, options, warnings) {
  const layers = layerEntries.map(({ oldLayer, location }) => migrateLayer(oldLayer, location, options, warnings));
  return {
    legacyId: oldBasemap.id,
    title: oldBasemap.title,
    basemap: {
      id: generateBasemapId(layers),
      name: oldBasemap.title,
      isCurrent: oldBasemap.isCurrent ?? false,
      isForPreview: oldBasemap.isForPreview ?? false,
      thumbnail: { url: oldBasemap.thumbnail },
      layers,
    },
  };
}

/**
 * Mirrors `applyDefaultRoles`, where the newest assignment wins: only the LAST basemap carrying
 * the flag keeps it. The two role flags are deduped independently, so the same basemap can keep
 * both, and a collection with no owner for either flag is left alone (zero owners is valid).
 */
function dedupeRoleOwner(entries, flag, warnings) {
  const owners = entries.filter((entry) => entry.basemap[flag]);
  if (owners.length > 1) {
    warnings.push(`${owners.length} basemaps had ${flag}=true (${owners.map((entry) => entry.legacyId).join(', ')}) - keeping only the last one`);
  }
  const lastOwner = owners.at(-1);
  return entries.map((entry) => (entry.basemap[flag] && entry !== lastOwner ? { ...entry, basemap: { ...entry.basemap, [flag]: false } } : entry));
}

function dedupeRoleOwners(entries, warnings) {
  return ROLE_FLAGS.reduce((current, flag) => dedupeRoleOwner(current, flag, warnings), entries);
}

function transferRolesFromDuplicates(kept, duplicates) {
  const transfers = [];
  const overrides = new Map();
  for (const { entry, original } of duplicates) {
    for (const flag of ROLE_FLAGS) {
      if (entry.basemap[flag]) {
        overrides.set(original, { ...overrides.get(original), [flag]: true });
        transfers.push({ entry, original, flag });
      }
    }
  }
  const updated = kept.map((entry) => {
    const override = overrides.get(entry);
    return override === undefined ? entry : { ...entry, basemap: { ...entry.basemap, ...override } };
  });
  return { kept: updated, transfers };
}

function splitDuplicateIds(entries) {
  const kept = [];
  const duplicates = [];
  const byId = new Map();
  for (const entry of entries) {
    const original = byId.get(entry.basemap.id);
    if (original === undefined) {
      byId.set(entry.basemap.id, entry);
      kept.push(entry);
    } else {
      duplicates.push({ entry, original });
    }
  }
  return { kept, duplicates };
}

function failWithUsage(message) {
  if (message !== undefined) {
    console.error(`error: ${message}`);
  }
  console.error(USAGE);
  process.exitCode = 1;
}

function main() {
  let input;
  let output;
  let resolveWmtsAsExternal;
  try {
    let resolveWmtsAsExternalArg;
    ({ input, output, resolveWmtsAsExternal: resolveWmtsAsExternalArg } = parseArgs(process.argv.slice(2)));
    if (!input || !output) {
      failWithUsage();
      return;
    }
    resolveWmtsAsExternal = resolveWmtsAsExternalArg ?? parseBooleanEnv('RESOLVE_WMTS_AS_EXTERNAL', false);
  } catch (error) {
    failWithUsage(error.message);
    return;
  }

  const oldDocument = JSON.parse(fs.readFileSync(path.resolve(input), 'utf8'));
  const oldBasemaps = isRecord(oldDocument) ? (oldDocument.maps ?? []) : undefined;
  if (!Array.isArray(oldBasemaps)) {
    console.error(`error: ${input} must contain a JSON object with a "maps" array`);
    process.exitCode = 1;
    return;
  }

  const warnings = [];
  const emptyBasemaps = [];
  const migratableBasemaps = [];
  oldBasemaps.forEach((oldBasemap, index) => {
    if (!isRecord(oldBasemap)) {
      warnings.push(`maps[${index}] is ${describeValue(oldBasemap)}, not a basemap object - skipped`);
      return;
    }
    const layerEntries = getLayerEntries(oldBasemap, warnings);
    if (layerEntries.length === 0) {
      emptyBasemaps.push(oldBasemap);
    } else {
      migratableBasemaps.push({ oldBasemap, layerEntries });
    }
  });

  let migrated = migratableBasemaps.map((oldBasemap) => migrateBasemap(oldBasemap, { resolveWmtsAsExternal }, warnings));
  migrated = dedupeRoleOwners(migrated, warnings);

  const parsed = [];
  const failed = [];
  for (const entry of migrated) {
    const result = PersistedBasemapSchema.safeParse(entry.basemap);
    if (result.success) {
      parsed.push({ ...entry, basemap: result.data });
    } else {
      failed.push({ legacyId: entry.legacyId, name: entry.title, issues: result.error.issues });
    }
  }
  const { kept: deduped, duplicates } = splitDuplicateIds(parsed);
  const { kept, transfers } = transferRolesFromDuplicates(deduped, duplicates);
  const valid = kept.map((entry) => entry.basemap);

  fs.writeFileSync(path.resolve(output), JSON.stringify({ basemaps: valid }, null, 2));

  for (const oldBasemap of emptyBasemaps) {
    console.warn(`warning: basemap "${oldBasemap.title}" (${oldBasemap.id}) has no baseRasterLayers - omitted from output`);
  }
  for (const warning of warnings) {
    console.warn(`warning: ${warning}`);
  }
  for (const failure of failed) {
    console.error(`error: basemap "${failure.name}" (${failure.legacyId}) failed schema validation and was dropped from the output:`);
    for (const issue of failure.issues) {
      console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
    }
  }
  for (const { entry, original } of duplicates) {
    console.error(
      `error: basemap "${entry.title}" (${entry.legacyId}) has the same set of layer sources as basemap "${original.title}" (${original.legacyId}), so both derive the id "${entry.basemap.id}" - kept "${original.title}" and dropped "${entry.title}" from the output`
    );
  }
  for (const { entry, original, flag } of transfers) {
    console.warn(
      `warning: dropped duplicate "${entry.title}" (${entry.legacyId}) had ${flag}=true - transferred to the basemap kept in its place, "${original.title}" (${original.legacyId})`
    );
  }
  const duplicatesClause = duplicates.length > 0 ? `, ${duplicates.length} dropped as duplicate ids` : '';
  console.log(
    `migrated ${valid.length}/${oldBasemaps.length} basemaps (${emptyBasemaps.length} omitted for having no baseRasterLayers${duplicatesClause}, resolveWmtsAsExternal=${resolveWmtsAsExternal}) -> ${output}`
  );

  if (failed.length > 0 || duplicates.length > 0) {
    process.exitCode = 1;
  }
}

main();
