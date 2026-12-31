# basemap-management

REST service that manages **Basemaps** for the MapColonies ecosystem. A Basemap is a named, ordered composition of map layers, with a thumbnail and two "default role" flags (`isCurrent`, `isForPreview`). Clients such as the Main App consume it to decide which layers to render.

The service owns Basemap *configuration* only. It stores no tiles and no raster data.

- [Architecture](#architecture)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [API](#api)
- [Data models](#data-models)
- [Basemap migration utility](#basemap-migration-utility)
- [Fallback mode](#fallback-mode)
- [Testing](#testing)
- [Build and deployment](#build-and-deployment)
- [Development notes](#development-notes)

## Architecture

```mermaid
flowchart LR
  client[REST client] -->|/basemaps| svc[basemap-management]
  svc -->|read / write basemaps document| cs[(config-server)]
  svc -->|resolve catalog record| rc[Raster PyCSW]
  svc -->|WMTSCapabilities.xml| ms[MapProxy / map server]
  bff[catalog-web-app-bff] -.->|thumbnail upload| ds[data-service]
  bff -->|basemap CRUD with ready thumbnail URL| svc
```

Three concerns are kept separate:

1. **Configuration storage.** The whole Basemap list is one JSON document (`{ "basemaps": [...] }`) held in config-server under `CONFIG_BASEMAPS_NAME`. Catalog layers are stored only as *references* (`domain` + `uniqueness`), never as resolved data.
2. **Catalog resource resolution.** On every read, `CatalogResourceResolver` turns each stored catalog reference into a resolved one: it asks the Raster Catalog for the record, finds the record's `WMTS` link, and matches the link name against the layers in the map server's WMTS capabilities. If any step fails, the layer's source is returned with `status: 'UNRESOLVED'` (`layer` and `capabilities` both `null`). It is never dropped and never fails the request.
3. **External resources.** `EXTERNAL` layers are stored and returned as-is (`protocol`, `name`, `url`, plus any extra keys). They are not fetched or validated beyond those three fields.

| Integration | Client | Status |
| --- | --- | --- |
| config-server | `HttpConfigServerClient` | Implemented. `GET/POST {CONFIG_SERVER_URL}/config`. |
| Map server (Raster MapProxy) | `HttpMapServerCapabilitiesClient` | Implemented. Fetches `{MAP_SERVER_URL}/wmts/1.0.0/WMTSCapabilities.xml` once per request. |
| Raster Catalog | `HttpRasterCatalogClient` | Implemented. Queries Raster PyCSW via `@map-colonies/csw-client`, asking for all the distinct `mc:productId`s of an operation together (in batches of 15), matching the records locally by `productId` + `productType` (case-insensitive), and mapping them with `@map-colonies/mc-model-types`' `PycswLayerCatalogRecord.getPyCSWMappings()`. If a batch fails while PyCSW is up, its product ids are looked up individually once. If PyCSW is not configured or unreachable, the catalog layer's source comes back with `status: 'UNRESOLVED'`. |
| Thumbnail storage | - | **Not this service's job.** Thumbnail images are uploaded by `catalog-web-app-bff` to data-service; this service only stores and returns the ready `thumbnail.url`. The one exception is `/basemaps/import/validate`, which still extracts the thumbnail binary from the ZIP and returns it base64-encoded. |

Source layout:

```
src/
  basemaps/
    controllers/   HTTP handlers (CRUD, import/export)
    routes/        Express router mounted at /basemaps
    models/        manager, catalog resolver, validation, default-role policy, types
    packaging/     export/import ZIP reader and writer, thumbnail media-type resolution
  clients/         configServer, mapServer, rasterCatalog
  common/          config, env, errors, tracing, multipart helper
openapi/           OpenAPI generator: builds openapi3.yaml from the Zod schemas
openapi3.yaml      API contract - GENERATED, do not edit (also used for request validation)
config/            node-config defaults
helm/              Helm chart
tests/             unit and integration tests
```

## Getting started

### Prerequisites

- Node.js 24 (see [.nvmrc](.nvmrc))
- npm
- A reachable config-server. It is required for every `/basemaps` call in regular mode, because all state lives there. [Fallback mode](#fallback-mode) removes this requirement for basemap persistence specifically (boilerplate settings still need `@map-colonies/config`, see `CONFIG_OFFLINE_MODE` below).
- A reachable Raster Catalog (PyCSW) and MapProxy, to get resolved catalog layers - in both regular and [fallback mode](#fallback-mode). Without them catalog layers come back `UNRESOLVED`.
- Optional: Docker and Helm, for container and cluster deployment.

### Install

```bash
npm install
```

`npm install` also runs the `prepare` script, which installs the Husky git hooks (commitlint, pre-commit).

### Run locally

`start:dev` builds the project with source maps and starts the server on port 8080 (`server.port` in `config/default.json`, you can change it so it does not clash with the BFF on 8080 locally; set `SERVER_PORT` to change it). Configuration initialization is offline by default, so no config-server is needed:

```bash
npm run start:dev
```

To initialize the configuration from a config-server instead, export the two variables - no source or `package.json` change is involved:

```bash
CONFIG_OFFLINE_MODE=false CONFIG_SERVER_URL=http://config-server/api npm run start:dev
```

Service settings (MapProxy, Raster Catalog, config-server, access token) are read from `config/default.json`, so edit them there - or, for anything you don't want tracked (e.g. a MapProxy token), in a git-ignored `config/local-development.json` (see [Configuration](#configuration)). Environment variables still override both. `CONFIG_SERVER_URL` defaults to `http://config-server/api`, so point it at a reachable config-server API base - see [Config-server URL](#config-server-url).

Then open the Swagger UI at <http://localhost:8080/docs/api/> (raw spec: `/docs/api.json`).

`npm start` is the same without source maps, and takes the same two variables. The VS Code **Server** launch configuration behaves identically: it does not set `CONFIG_OFFLINE_MODE` and inherits it from the environment VS Code was started in, so exporting `CONFIG_OFFLINE_MODE=false` there switches it to online initialization without editing `.vscode/launch.json`. It sets `CONFIG_SERVER_URL` to the development config-server.

Online initialization needs the `basemap-management` document to exist in that config-server; if it does not, startup fails with `Failed to initialize configuration from the config server at "..." - httpResponseError: Config with given name and version was not found (status=404, ...)`.

### Scripts

| Script | Purpose |
| --- | --- |
| `npm run start:dev` | Build and run with source maps. Offline config by default; `CONFIG_OFFLINE_MODE=false` + `CONFIG_SERVER_URL` switch it to online |
| `npm start` | Build and run. Same two variables |
| `npm run start:fallback` | Build and run in [fallback mode](#running-fallback-mode-locally), persisting basemaps to `config/local-fallback-basemaps.json`. Sets `FALLBACK_MODE` only, so the config mode is still yours to choose |
| `npm run reset:fallback` | Delete that local fallback file, so the next fallback start reinitializes from `BASE_MAPS`. Stop the service first |
| `npm run build` | Clean, regenerate `openapi3.yaml` and the OpenAPI types, compile to `dist/`, copy assets |
| `npm run generate:openapi` | Regenerate `openapi3.yaml` from the Zod schemas ([OpenAPI contract](#openapi-contract)). Run after any schema or route-documentation change. |
| `npm run generate:openapi:check` | Fail if the committed `openapi3.yaml` is out of date |
| `npm run generate:openapi-types` | Regenerate `src/openapi.d.ts` from `openapi3.yaml`. Run after `generate:openapi`. |
| `npm run generate:config-server-schema` | Regenerate the config-server JSON Schema `schemas/v1.schema.json` from the Zod schemas (`node scripts/generateConfigServerSchema.js [--output <file>] [--schema-id <uri>]`; invalid arguments exit with code `2`), see [Config-server schema](#config-server-schema) |
| `npm run migrate:basemaps -- --input <old.json> --output <new.json>` | Migrate old-format basemaps, see [Basemap migration utility](#basemap-migration-utility) |
| `npm run build:migration` | Build the standalone migration bundle `dist/migration/migrateBasemaps.js` (Node.js only, no npm packages needed to run it) |
| `npm run lint` / `lint:fix` | ESLint (runs Prettier check/fix first) |
| `npm run format` / `format:fix` | Prettier check / write |
| `npm run lint:openapi` | Lint `openapi3.yaml` with Redocly |
| `npm test`, `test:unit`, `test:integration`, `test:watch`, `test:ui` | Vitest, see [Testing](#testing) |
| `npm run helm-update` / `helm-install` / `helm-uninstall` | Helm helpers, see [Build and deployment](#build-and-deployment) |

Commits follow Conventional Commits (enforced by commitlint). Releases are managed by release-please.

## Configuration

Settings come from two places.

### 1. Service settings (`config/*.json` + environment overrides)

Read in [src/common/env.ts](src/common/env.ts) from the `@map-colonies/config` instance and validated with zod; invalid values fail startup with the offending paths (values, including the token, are never echoed). `@map-colonies/config` loads the local files through node-config, so the layering is the same as in `catalog-web-app-bff`:

1. `config/default.json` - the defaults, used in every environment. The MapProxy and PyCSW URLs are placeholders (`http://mapproxy`, `http://raster-catalog`) and there is no token.
2. `config/{NODE_ENV}.json` - `production.json` (the Docker image sets `NODE_ENV=production`) and `test.json` are empty (`{}`), so they override nothing.
3. `config/local.json` / `config/local-{NODE_ENV}.json` - **git-ignored** (and excluded from the Docker build context) personal overrides; put a MapProxy token here, e.g. `config/local-development.json` for `npm run start:dev`.
4. Environment variables, mapped in `config/custom-environment-variables.json` (names below; unchanged for Helm, plus the BFF's `ACCESS_TOKEN_*`). An **empty** variable does not override (node-config semantics), so `RASTER_CATALOG_URL=''` or `MAP_SERVER_URL=''` (the Helm defaults) leaves the `default.json` placeholder in effect. The placeholders do not normally lead to a real service, so catalog layers come back `UNRESOLVED`. The service still starts, and external layers are not affected.

`CONFIG_OFFLINE_MODE` only decides whether the boilerplate settings are *also* fetched from a remote config server; the local files and env overrides above apply in both modes. It defaults to `true`, and nothing (start script, launch configuration or Helm template) forces it - exporting `CONFIG_OFFLINE_MODE=false` is enough to switch a local run or a deployment to online initialization. See [Configuration modes](#configuration-modes).

| Config path | Variable | Default (`default.json`) | Description |
| --- | --- | --- | --- |
| `configServer.url` | `CONFIG_SERVER_URL` | `http://config-server/api` | Config manager API base, **including `/api`** (the service appends `/config`). See [Config-server URL](#config-server-url). |
| `configServer.configName` | `CONFIG_BASEMAPS_NAME` | `basemaps` | `configName` of the Basemaps document in config-server. |
| `configServer.schemaId` | `CONFIG_BASEMAPS_SCHEMA_ID` | `https://mapcolonies.com/common/basemaps/v1` | config-server `schemaId` for that document, defined in `@map-colonies/schemas` (see [Config-server schema](#config-server-schema)). |
| `mapServer.url` | `MAP_SERVER_URL` | `http://mapproxy` (placeholder) | Raster MapProxy base URL. `/wmts/1.0.0/WMTSCapabilities.xml` is appended unless already present; an existing query string is kept. While it is not set to a reachable MapProxy, catalog layers come back `UNRESOLVED` on reads and import validation, and creating or updating a basemap that has any returns `502`. The request times out after 8 seconds. |
| `mapServer.exposureType` | - | `ROUTE` | `ROUTE` or `SERVICE`, as the BFF's `mapServices.raster.exposureType`. The token is only sent to a `ROUTE`. |
| `rasterCatalog.exposureType` | - | `ROUTE` | `ROUTE` or `SERVICE`, as the BFF's `csw.raster.exposureType`. The token is only sent to a `ROUTE`. |
| `accessToken.attributeName` | `ACCESS_TOKEN_ATTRIBUTE_NAME` | `token` | Same as the BFF. |
| `accessToken.injectionType` | `ACCESS_TOKEN_INJECTION_TYPE` | `queryParam` | `queryParam` or `header` (case-insensitive), same as the BFF. As in the BFF, PyCSW requests support both; WMTS capabilities requests support only `queryParam` (`header` logs a warning and sends no token to MapProxy). |
| `accessToken.tokenValue` | `ACCESS_TOKEN_TOKEN_VALUE` | `''` | MapProxy token. Empty = unauthenticated requests. Never commit it; it is redacted from MapProxy and PyCSW client logs and errors. |
| `rasterCatalog.url` | `RASTER_CATALOG_URL` | `http://raster-catalog` (placeholder) | Raster PyCSW base URL. While it is not set to a reachable PyCSW, catalog layers come back `UNRESOLVED` on reads and import validation, and creating or updating a basemap that has any returns `502`. Each request times out after 8 seconds. |
| `uploadLimits.maxSizeBytes` | `UPLOAD_MAX_SIZE_BYTES` | `2097152` (2 MiB) | Max import package size, enforced by the multipart parser on `POST /basemaps/import/validate`. This service is the only one that enforces it. |
| - | `FALLBACK_MODE` | unset (off) | **Raw environment variable only (not a config file key).** `true` turns on [fallback mode](#fallback-mode). Only the exact values `true` and `false` are accepted; any other value fails startup. Exposed in the Helm chart, disabled by default. Unrelated to `CONFIG_OFFLINE_MODE`. |
| `fallback.storagePath` | `FALLBACK_STORAGE_PATH` | none | Where [fallback mode](#fallback-mode) persists its local JSON file. The whole `fallback` section is optional and absent from `default.json`: it is only needed (and only read) when `FALLBACK_MODE=true`. If you do provide it, both `storagePath` and `basemaps` are required. |
| `fallback.basemaps` | `BASE_MAPS` (JSON array, `[...]`) | none | Seeds [fallback mode](#fallback-mode)'s storage file the first time it starts (`[]` is valid). Ignored once that file exists, and never read in regular mode. Part of the optional `fallback` section above. |

Example git-ignored `config/local-development.json`:

```json
{
  "rasterCatalog": { "url": "https://<pycsw-route>/api/raster/v1", "exposureType": "ROUTE" },
  "mapServer": { "url": "https://<mapproxy-route>/api/raster/v1", "exposureType": "ROUTE" },
  "accessToken": { "attributeName": "token", "injectionType": "queryParam", "tokenValue": "<YOUR_MAPPROXY_TOKEN>" },
  "fallback": { "storagePath": "./config/local-fallback-basemaps.json", "basemaps": [] }
}
```

The sample basemap collection used by `npm run start:fallback` lives in that same file, under `fallback.basemaps`, and only there: `config/default.json` has no `fallback` section at all, so no deployed environment (which runs with `NODE_ENV=production`) can be seeded with sample data by accident. `npm run start:fallback` and the VS Code **Server (fallback mode)** configuration set `FALLBACK_STORAGE_PATH` only, so `fallback.basemaps` must come from `local-development.json` (or `BASE_MAPS`); without it, startup fails with `fallback.basemaps: Required`. With `FALLBACK_MODE=true` and no `fallback` configuration at all, startup fails with `FALLBACK_MODE=true requires the fallback configuration, which is missing`. A `fallback` section that sets only one of the two keys fails startup in either mode. node-config loads `local-development.json` whenever `NODE_ENV` is unset. The file is git-ignored, so a fresh clone has no sample basemaps: copy them from a colleague or generate them with [`migrateBasemaps.js`](#basemap-migration-utility). The tests that assert on that collection skip themselves when it is absent.

The multipart parser limit is `UPLOAD_MAX_SIZE_BYTES` (import is the only multipart route). The import ZIP reader separately caps the archive at 10 entries and 10 MiB uncompressed.

`UPLOAD_MAX_SIZE_BYTES` is the **only** place the import package limit is configured or checked.
The BFF streams the multipart body here without reading it and carries no copy of the number;
catalog-app does not check the file size at all. Changing it here changes it end to end, with no
other repository to keep in step. An oversized package is refused here with `413`, which the BFF
forwards verbatim and catalog-app turns into its own localized message.

The limit is enforced twice here, for two different reasons:

- **On the declared `content-length`**, by a middleware in [serverBuilder](src/serverBuilder.ts) that
  runs before the body is read. The multipart parser only reports `LIMIT_FILE_SIZE` *after* reading
  the request to its end, so without this a 10 GB body would be transferred in full - and relayed in
  full by the BFF - just to be thrown away. The body is allowed to exceed the file limit by 64 KiB,
  which covers the multipart envelope, so a file exactly at the limit is never refused here.
- **On the file itself**, by the multipart parser, which is authoritative: it measures the extracted
  file rather than the envelope, and it is the only check left for a chunked request that declares
  no length.

A chunked upload that declares no length is therefore still read in full before it is refused. That
is the same exposure a client gets by calling this service directly, and browsers always declare a
length for a `FormData` upload.

The BFF has a separate `UPLOAD_MAX_SIZE_BYTES` of its own, which caps **thumbnail** uploads only -
thumbnails never reach this service as bytes, so the two numbers are independent limits on
different uploads and do not have to match.

### 2. Boilerplate settings (`@map-colonies/config`)

Validated against `commonBoilerplateV3` from `@map-colonies/schemas`. Defaults are in [config/default.json](config/default.json) (`config/production.json` and `config/test.json` are empty). Common environment overrides:

| Variable | Default | Description |
| --- | --- | --- |
| `SERVER_PORT` | `8080` (`config/default.json`, local runs) | HTTP port. Deployments always run on `8080`: the Dockerfile sets `SERVER_PORT=8080`, and the Helm chart sets it from `configValues.containerPorts.http` (`8080`). |
| `LOG_LEVEL` | `info` | Log level. |
| `LOG_PRETTY_PRINT_ENABLED` | `false` | Pretty logs for local reading. |
| `OPENTELEMETRY_LOGGING_ENABLED` / `OTLP_LOGGER_ENDPOINT_URL` | `false` / unset | OpenTelemetry log export. |
| `TELEMETRY_TRACING_ENABLED` / `TELEMETRY_TRACING_URL` | `false` / unset | Tracing export. |
| `CONFIG_OFFLINE_MODE` | `true` | Use local `config/` files only. Only the exact values `true` and `false` are accepted; any other value, including an empty one, fails startup. Set it to `false` (with `CONFIG_SERVER_URL`) to initialize from config-server instead. |
| `CONFIG_SERVER_URL` | `http://config-server/api` | Config manager API base, **including `/api`**. Used for basemap persistence (`configServer.url` above) and, when `CONFIG_OFFLINE_MODE=false`, by `@map-colonies/config`, which then requires it to be set. See [Config-server URL](#config-server-url). |
| `CONFIG_NAME`, `CONFIG_VERSION` | package name, `latest` | Which document `@map-colonies/config` fetches for itself in online mode. Distinct from the Basemaps document above. |

Request body limit (`server.request.payload.limit`, `1mb`) and response compression are set in `config/default.json`. The Helm chart maps `env.requestPayloadLimit` and `env.responseCompressionEnabled` to `REQUEST_PAYLOAD_LIMIT` and `RESPONSE_COMPRESSION_ENABLED`.

> Note: `@map-colonies/config` and the service settings are intentionally separate. The shared boilerplate schema has no extension point for domain settings, so those are read straight from the environment.

### Config-server URL

BMM talks to config-server for two independent reasons, through the one variable `CONFIG_SERVER_URL`: the config
manager API base, **including `/api`** (e.g. `http://config-server/api`). Each consumer appends its own path:

| Purpose | Consumer | When | Requests |
| --- | --- | --- | --- |
| Basemap persistence (the `basemaps` document) | `HttpConfigServerClient` (`configServer.url`) | Unless `FALLBACK_MODE=true` | `{url}/config` |
| Application configuration | `@map-colonies/config` | Only when `CONFIG_OFFLINE_MODE=false` | `{url}/capabilities`, `{url}/config/{CONFIG_NAME}/{CONFIG_VERSION}` |

Without `/api` the URL reaches the config-server's HTML redirect instead of the API (`answered with a non-JSON body`
at startup in online mode; `/basemaps` calls fail, because persistence receives the config-server UI's HTML). With `/api` doubled, config-server answers `404`, which basemap
persistence reads as "no basemaps document yet", so `GET /basemaps` silently returns an empty list and writes fail
with `502`. The Helm chart sets it from `global.configManagment.url`, trimming a trailing `/`.

### Configuration modes

`CONFIG_OFFLINE_MODE` and `FALLBACK_MODE` answer two different questions and are fully independent -
neither one switches the other, and neither flips automatically when the other's backend is unreachable. All
four combinations are supported:

| `CONFIG_OFFLINE_MODE` | `FALLBACK_MODE` | Application configuration | Basemap persistence |
| --- | --- | --- | --- |
| `true` (default) | `false` (default) | Local `config/` files + environment | config-server (`CONFIG_SERVER_URL`) |
| `true` | `true` | Local `config/` files + environment | Local file ([fallback mode](#fallback-mode)) |
| `false` | `false` | config-server (`CONFIG_SERVER_URL`) | config-server (`CONFIG_SERVER_URL`) |
| `false` | `true` | config-server (`CONFIG_SERVER_URL`) | Local file ([fallback mode](#fallback-mode)) |

How `CONFIG_OFFLINE_MODE` is resolved, in [src/common/config.ts](src/common/config.ts): the service passes
`offlineMode: true` to `@map-colonies/config`, which lets `CONFIG_OFFLINE_MODE` override it and validates the value
itself (only `true` and `false`; anything else fails with `optionValidationError`). This is the same pattern as
`ts-server-boilerplate`. The service never writes to `process.env`; it only rejects an **empty** value up front,
because the package would coerce it to `false` and silently initialize online:
`Invalid CONFIG_OFFLINE_MODE value ""`.

The package reads the `CONFIG_*` variables once, when it is loaded, so they must be set before the process starts
(shell, VS Code, container or Helm configmap) - not changed at runtime.

Online mode additionally requires `CONFIG_SERVER_URL`, the config manager API base **including `/api`** (see
[Config-server URL](#config-server-url)); the Helm chart renders it from `global.configManagment.url`.
Starting online without it fails immediately with
`Cannot initialize configuration: CONFIG_OFFLINE_MODE is "false" but CONFIG_SERVER_URL is not set`.

## API

Full contract: [openapi3.yaml](openapi3.yaml), served at `/docs/api/`. All routes are mounted under `/basemaps`. There is no authentication or authorization in this service (`security: - {}`); protect it at the gateway or network level.

| Method | Path | Description | Success |
| --- | --- | --- | --- |
| `GET` | `/basemaps` | List all Basemaps (catalog layers resolved) | `200` |
| `POST` | `/basemaps` | Create a Basemap | `201` |
| `GET` | `/basemaps/{basemapId}` | Get one Basemap | `200` |
| `PUT` | `/basemaps/{basemapId}` | Fully replace a Basemap | `200` |
| `DELETE` | `/basemaps/{basemapId}` | Delete a Basemap | `204` |
| `GET` | `/basemaps/{basemapId}/export` | Download a portable ZIP (`basemap.json` + thumbnail) | `200` |
| `POST` | `/basemaps/import/validate` | Validate an export ZIP (`multipart/form-data`, field `package`). Persists nothing. | `200` |

Errors are JSON `{ "message": "..." }`: `400` validation (including a catalog layer that is missing from the raster catalog or has no matching layer in MapProxy), `404` unknown id, `502` config-server, PyCSW, MapProxy or thumbnail download failure (`UpstreamServiceError`). With `NODE_ENV=production`, 5xx messages are replaced by `Internal Server Error`, except the MapProxy one on create and update, which names the problem and the affected layers. Request shape is validated by `express-openapi-validator` before any handler runs.

Liveness: `GET /liveness` (served at the root, outside `/basemaps`).

### Create flow

1. Get a ready thumbnail URL. This service does not accept image uploads: `catalog-web-app-bff` checks the image (any image media type except SVG, within its configured byte limit - any pixel size), uploads it to data-service unconverted and passes the resulting URL here.

2. Create the Basemap with that reference as `thumbnail`:

   ```bash
   curl -X POST http://localhost:8080/basemaps \
     -H 'content-type: application/json' \
     -d '{
       "name": "Default",
       "thumbnail": { "url": "https://data-service/pvc/files/basemaps/thumbnails/<uuid>.png" },
       "isCurrent": true,
       "isForPreview": false,
       "layers": [
         {
           "id": "orthophoto",
           "order": 0,
           "opacity": 1,
           "source": {
             "type": "CATALOG_RESOURCE",
             "domain": "RASTER",
             "uniqueness": { "productId": "MY_PRODUCT", "productType": "Orthophoto" }
           }
         },
         {
           "id": "osm",
           "order": 1,
           "opacity": 0.5,
           "source": {
             "type": "EXTERNAL",
             "details": { "protocol": "XYZ", "name": "osm", "url": "https://tile.example.com/{z}/{x}/{y}.png" }
           }
         }
       ]
     }'
   ```

### Write rules

- `name` non-empty; `thumbnail.url` non-empty (not blank; its form is not validated - rule owned by `@map-colonies/app-shared`, a `.refine()` that `openapi3.yaml` cannot express, so a blank url is rejected by the service's Zod validation, not by the OpenAPI validator); `opacity` between 0 and 1; `order` integer >= 0.
- Layer `id` and `order` must each be unique within a Basemap (the same values in different Basemaps are fine). A violation is a `400` naming the values and layers, e.g. `duplicate layer order 2 (layers "a", "b")`. The same check applies to an import package (`basemap.json has conflicting layers: ...`).
- Catalog layers need a non-empty `uniqueness.productId` and a known `productType` (`Orthophoto`, `OrthophotoHistory`, `OrthophotoBest`, `RasterMap`, `RasterMapBest`, `RasterAid`, `RasterAidBest`, `RasterVector`, `RasterVectorBest`).
- External layers need `protocol` (`XYZ`, `WMTS`, `WMS`, `OSM`), `name` and `url`.
- **Default roles:** at most one Basemap has `isCurrent=true` and at most one has `isForPreview=true`. Setting a flag to `true` on create or update clears it from the previous owner in the same write. The two flags are independent.
- **Identity:** `id` is server-assigned and never part of the body. It is derived deterministically from the set of the Basemap's layer sources (catalog resources by `productId` + `productType`, external layers by `url`), through `generateBasemapId` in `@map-colonies/app-shared/node`; layer ids, order, opacity, name, thumbnail and roles play no part in it.
- `PUT` replaces the whole Basemap. The path names the Basemap being replaced; the id of the result is re-derived from the submitted layers, so an update that adds, removes or re-sources a layer replaces that entry with one under a new id, in place and within the same write - the collection never holds both. A Basemap stored under a legacy UUID id moves to a derived id the first time it is updated. If the re-derived id already belongs to another Basemap, the update is rejected with `409` and nothing is written; `catalog-web-app-bff` owns the thumbnail file that follows the new id.
- Writes accept only the input shape (`CATALOG_RESOURCE` with `uniqueness`, or `EXTERNAL` with `details`) - the output-only `status`, `layer`, and `capabilities` fields are not part of the write contract.

### Layer source types

Input (accepted by `POST`/`PUT`, and what is persisted/exported) and output (returned by every read and write response, and the import review) are different types.

| Type | Direction | Shape | Meaning |
| --- | --- | --- | --- |
| `CATALOG_RESOURCE` | input | `domain`, `uniqueness` | Reference to a catalog product. Environment independent. |
| `EXTERNAL` | input and output | `details` | Externally served layer, returned unchanged. |
|

A catalog layer is resolved only when all of these hold:

1. The Raster Catalog returns a record for `uniqueness` (a real PyCSW lookup via `HttpRasterCatalogClient`; the lookup fails if PyCSW is not configured or unreachable).
2. The record has a `WMTS` link with a `name`.
3. The map server's WMTS capabilities contain a layer whose `ows:Identifier` equals that link name.

`capabilities` follows `CapabilityModelType`: `id`, `style[]`, `format[]`, `tileMatrixSet[]` (`tileMatrixSetID`, `tileMatrixLabels`), `url[]` (`format`, `resourceType`, `template`). Example resolved source (abridged):

```json
{
  "type": "CATALOG_RESOURCE",
  "domain": "RASTER",
  "uniqueness": { "productId": "MY_PRODUCT", "productType": "Orthophoto" },
  "status": "RESOLVED",
  "layer": { "id": "<record-id>", "productId": "MY_PRODUCT", "productType": "Orthophoto", "links": [{ "protocol": "WMTS", "name": "my-layer" }] },
  "capabilities": {
    "id": "my-layer",
    "format": ["image/png"],
    "tileMatrixSet": [{ "tileMatrixSetID": "WorldCRS84", "tileMatrixLabels": ["0", "1"] }],
    "url": [{ "format": "image/png", "resourceType": "tile", "template": "https://.../{TileMatrix}/{TileCol}/{TileRow}.png" }]
  }
}
```

### Export and import

`GET /basemaps/{id}/export` returns a ZIP with `basemap.json` (name, flags, thumbnail file name, layers as stored input) and the thumbnail binary, byte for byte as it was fetched - no image is ever converted. The packed name is `thumbnail.<ext>`, and the extension comes from the metadata around the bytes, which are never inspected: the `content-type` the thumbnail URL answers with when it names an image type, otherwise the extension of the URL itself - data-service answers `application/octet-stream` for everything it hosts, and the URL it serves was named after the media type the uploader declared. Export fails with `502` when the thumbnail cannot be retrieved (e.g. an unreachable data-service URL), and also when neither the header nor the URL names an image type other than SVG.

`POST /basemaps/import/validate` reads such a ZIP and returns a review: each layer resolved like a normal read with `status` `RESOLVED` or `UNRESOLVED`, the thumbnail as base64, and `currentRoleConflict` / `previewRoleConflict` naming the Basemap that currently owns a role the package wants. The review is a draft; to import, the client posts the Basemap through the normal create endpoint. A malformed ZIP, unsafe entry names, a missing thumbnail, a `thumbnail.file` whose extension is not that of an image format other than SVG, or invalid `basemap.json` return `400`. The packed bytes are not inspected: the file name in `basemap.json` is what gives the review's data URL its media type, so the thumbnail keeps its original format across an export/import round trip. Thumbnails may be of any pixel size; packages written before the manifest dropped `thumbnail.width`/`thumbnail.height` still import, the obsolete keys being ignored.

## Data models

Types live in [src/basemaps/models/types.ts](src/basemaps/models/types.ts) and [catalogTypes.ts](src/basemaps/models/catalogTypes.ts).

```ts
interface Basemap {                     // API output
  id: string; name: string;
  thumbnail: { url: string };
  isCurrent: boolean; isForPreview: boolean;
  layers: BasemapLayerOutput[];
}
interface BasemapLayerBase {
  id: string; order: number; opacity: number;   // opacity 0..1
  shouldBeUsedInModelDraping?: boolean;
}
```

- **`domain`**: catalog domain of a catalog source. The API accepts only `RASTER` (the enum also lists `3D`, `DEM`, `VECTOR`, but they are not supported by the API schema or resolver).
- **`uniqueness`**: identity of a catalog product, `{ productId, productType }`. It is the only persisted identity of a catalog layer, so Basemaps stay portable across environments (no environment-specific record ids).
- **Source types**: see [Layer source types](#layer-source-types).

**Persisted vs. returned.** What is stored in config-server (`PersistedBasemap`) is the input shape: catalog layers as `CATALOG_RESOURCE` references. Responses are built on every request by resolving those references (`Basemap`). Resolved data is never written back, so catalog or MapProxy changes show up without touching stored Basemaps.

```jsonc
// config-server document for CONFIG_BASEMAPS_NAME
{ "basemaps": [ { "id": "<uuid>", "name": "...", "thumbnail": {...}, "isCurrent": true, "isForPreview": false, "layers": [ /* input-shaped layers */ ] } ] }
```

### Invalid persisted entries

Every read validates each stored Basemap with the app-shared schema, one entry at a time. An entry that fails (for example one written before a stricter app-shared rule) is logged as `skipping invalid persisted basemap entry` with its id and issues, and then:

- it is left out of `GET /basemaps`, export and the import review's role-conflict check (the other Basemaps are unaffected);
- `GET /basemaps/{id}` returns `500` ("could not be loaded"); `PUT`/`DELETE` return `404`, so it cannot be repaired or removed through this API;
- every write keeps it in the document unchanged, but the single-owner role check does not see it: if it owns `isCurrent`/`isForPreview`, another Basemap can take the role, and the document then has two owners.

Before deploying a stricter app-shared rule, find such entries in the config-server document and fix or delete them while the previous version is still running.

### Persistence and concurrency

Each write reads the latest document, applies the change, checks the collection invariants on the exact document it is about to send (see [Stored-document invariants](#stored-document-invariants)), and POSTs it with the version it was read at (`1` for a new document); config-server stores it as the next version and rejects a stale base version with `409`. A `404` from config-server on read is treated as an empty list. Writes within one process are serialized by an in-memory queue. There is no cross-replica lock: concurrent writes from different replicas rely on that `409` (any non-2xx reply becomes a `502`). Treat the Helm default of one replica as the safe setting.

[Fallback mode](#fallback-mode) implements the same `IConfigServerClient` interface (read-latest-version, write-with-expected-base-version) against a local file instead of config-server, so this same optimistic-concurrency contract and the same in-memory write queue apply there too - with no cross-replica coordination at all, which is why the Helm chart refuses to render a multi-replica deployment with fallback mode enabled, and pins it to the `Recreate` update strategy so that not even a rolling update puts two pods on the storage file at once.

### Stored-document invariants

Defined once in `src/basemaps/models/basemapInvariants.ts` (`findLayerConflicts`, `findCollectionConflicts`) and reused by the write, read and import flows:

| Invariant | Client input / import package | Stored document on read | Before every save | config-server JSON Schema |
| --- | --- | --- | --- | --- |
| Unique layer `id` / `order` within a Basemap | `400` | Basemap treated as corrupt: skipped by list, `500` on get | `500`, not saved | Not expressible |
| Unique Basemap `id` | Server-assigned, cannot conflict | Logged; get / update / delete of the duplicated id fail with `500` (ambiguous) | `500`, not saved | Not expressible |
| At most one `isCurrent=true` / `isForPreview=true` (independently) | Resolved automatically (previous owner cleared) | Logged | `500`, not saved | `contains` + `minContains: 0` + `maxContains: 1` |

The pre-save check runs on the complete outgoing document, including stored entries that fail structural validation (they are kept and re-sent, never repaired or dropped). A stored document that already breaks an invariant therefore blocks writes with `CorruptPersistedDataError` (`500`) naming the conflicting ids, until it is fixed in config-server - except a write that claims the conflicting role on a valid Basemap, which the automatic role reassignment resolves.

### Config-server schema

config-server validates every write against the JSON Schema registered for `configServer.schemaId` in the [`@map-colonies/schemas`](https://github.com/MapColonies/schemas) package it has installed (`https://mapcolonies.com/common/basemaps/v1` = `schemas/common/basemaps/v1.schema.json` there). The schema describes the stored document above - `{ "basemaps": PersistedBasemap[] }`, the `config` field of the config-server request, not the request envelope.

This service owns the schema: `npm run generate:config-server-schema` (`scripts/generateConfigServerSchema.js`, CommonJS) converts the `@map-colonies/app-shared` Zod schemas (`PersistedBasemapSchema`) with [`zod-to-json-schema`](https://github.com/StefanTerdell/zod-to-json-schema) (draft 2019-09, fully inlined) and writes `schemas/v1.schema.json` in this repository (wherever it is run from), which is committed. `--output <file>` (`-o`, or `--output=<file>`) writes elsewhere, resolved against the current working directory. `$id` defaults to `configServer.schemaId` and `title` is `configServer.configName`, both read from `config/default.json`; `--schema-id <uri>` (or `--schema-id=<uri>`) overrides `$id`. Unknown arguments and missing or empty values are rejected. The output is formatted with this repository's Prettier configuration (the same `@map-colonies/prettier-config` the `schemas` repository uses), so it passes `npm run format` and can be copied byte for byte. The generator fails if the converted schema contains a `$ref`. A unit test (`tests/unit/scripts/generateConfigServerSchema.spec.ts`) fails when the committed file no longer matches the Zod schemas, when its `$id` differs from `configServer.schemaId` in `config/default.json` / `helm/values.yaml`, or when config-server's validator (Ajv, draft 2019-09, same options) would accept or reject a fixture differently from what is described below.

- **Unknown keys:** every object is closed (`additionalProperties: false`) except an external layer's `details.extras`, which is `.passthrough()` in Zod and keeps provider-specific keys (`additionalProperties: true`). Zod's default objects _strip_ unknown keys rather than reject them, so the schema is stricter than Zod's input check but matches what this service stores: writes persist Zod's parsed output (`validateBasemapWriteInput`), never the raw request body.

- **Publish a change:** copy the generated file to `schemas/common/basemaps/v1.schema.json` in the `schemas` repository unchanged, run `npm run validate` there and release it; config-server picks it up when it is upgraded to that `@map-colonies/schemas` version.
- **Versioning:** a released schema file must not change (the `schemas` repository enforces this). If the persisted model changes after `v1` is released, bump the version in `configServer.schemaId` (`config/default.json`) and `helm/values.yaml`, change the output file name (`DEFAULT_OUTPUT` in `scripts/generateConfigServerSchema.js`) to match, and add the new file to `schemas`. config-server keeps configs per `schemaId`: the `basemaps` document stored under `v1` is not returned for `v2`, so the switch needs a migration step (write the current document, converted, as version 1 under the new `schemaId`). A config name cannot move to a schema with a different path, only to a new version of the same one.
- **Cross-item rule added by the generator** (Zod refinements are not translated by `zod-to-json-schema`): `allOf` on `basemaps`, one `{ contains: { type: "object", properties: { isCurrent|isForPreview: { const: true } }, required: [...] }, minContains: 0, maxContains: 1 }` branch per flag - at most one owner each, independently; zero owners, an empty list and one basemap holding both flags are valid. It uses only standard draft 2019-09 keywords, so it compiles in config-server's Ajv (`ajv/dist/2019`, strict mode) and the `schemas` repository's `npm run validate` without warnings.
- **Not in the schema:** rules JSON Schema cannot express - Zod refinements (non-blank `name`, `thumbnail.url`, external `details.name` / `details.url`) and uniqueness by property (Basemap ids, layer ids, layer orders; `uniqueItems` compares whole items, and keywords such as ajv-keywords' `uniqueItemProperties` are not registered by config-server). They are enforced only by this service; a document written directly to config-server that breaks them is accepted there and handled as described in [Stored-document invariants](#stored-document-invariants).

## Basemap migration utility

`scripts/migrateBasemaps.js` converts basemaps from the old `{ "maps": [...] }` format into the `{ "basemaps": PersistedBasemap[] }` document stored in config-server. It is a standalone tool, not part of the service: the service never loads it and the Helm chart doesn't reference it. Every BMM image carries a prebuilt copy for distribution, see [From a running BMM pod](#from-a-running-bmm-pod).

Its output is a `{ "basemaps": [...] }` document: that is exactly what config-server stores, and its `basemaps` array is what [fallback mode](#fallback-mode)'s `BASE_MAPS` (`fallback.basemaps`) expects, so the same migrated file can seed either, see [Enabling it in a deployment](#enabling-it-in-a-deployment).

Inside this repository (dependencies installed) run it directly: `npm run migrate:basemaps -- --input <old.json> --output <migrated.json>`. For machines without this repository, npm or internet access, build the standalone bundle.

### Build the standalone bundle

```bash
npm ci                    # once, in this repository
npm run build:migration
```

This writes `dist/migration/migrateBasemaps.js` (~340 KiB) and `dist/migration/migrateBasemaps.js.sha256`. The bundle is `scripts/migrateBasemaps.js`, unchanged, plus everything it loads at runtime - `@map-colonies/app-shared` (the real `PersistedBasemapSchema`), `@map-colonies/types`, `zod`, `mime-types` and `mime-db` - in one CommonJS file built by [`rolldown`](https://rolldown.rs/) (`scripts/buildMigrationBundle.js`). Its header lists the bundled package versions; their license texts are appended at the end of the file.

- The build fails if anything other than a Node.js built-in module is still `require`d, so a built bundle is always standalone. The output is deterministic: the same lockfile gives a byte-identical file.
- One unused module is left out: the 8.6 MB EPSG database behind `EPSGDATA` in `@map-colonies/types` (loaded by its index, never read by the migration). It is replaced by a stub that throws if read, so a future migration change that needs it fails loudly - remove it from `OMITTED_MODULES` in `scripts/buildMigrationBundle.js` in that case.
- `npm run build` cleans `dist/`, including a locally built bundle. The bundle is built separately from the service: the [Dockerfile](Dockerfile) runs `npm run build:migration` as its own step (output outside `dist/`) and copies the result to `/opt/basemap-migration/` in the image.
- **Rebuild** after any change to `scripts/migrateBasemaps.js` or to the `@map-colonies/app-shared` / `@map-colonies/types` / `zod` versions in `package-lock.json` (the schema is embedded, not loaded at run time).

`tests/unit/scripts/migrateBasemapsBundle.spec.ts` builds the bundle, copies it alone to an empty temporary directory and checks that it gives the same output file, stdout, stderr and exit code as `scripts/migrateBasemaps.js` for every option form.

### Run it in an isolated network

Requirements: Node.js 18 or newer (24 recommended), any OS and CPU architecture. Nothing else: no `npm install`, no `node_modules`, no network access.

1. Copy `migrateBasemaps.js` (and optionally `migrateBasemaps.js.sha256`) to the target machine. Check it with `sha256sum -c migrateBasemaps.js.sha256`.
2. Run:

   ```bash
   node migrateBasemaps.js --input oldFormat.json --output migrated.json
   ```

| Argument | Meaning |
| --- | --- |
| `--input <file>`, `-i <file>`, `--input=<file>` | Old-format JSON (`{ "maps": [...] }`). Required. |
| `--output <file>`, `-o <file>`, `--output=<file>` | Where to write `{ "basemaps": [...] }`. Required; overwritten if it exists. |
| `--resolve-wmts-as-external` | Optional. Alone (or followed by another option) means `true`. `--resolve-wmts-as-external <value>` or `--resolve-wmts-as-external=<value>` sets it explicitly; `<value>` must be `true` or `false`, case-insensitive - anything else is a usage error. |
| `RESOLVE_WMTS_AS_EXTERNAL` env var | Used when the argument is not given: `true` or `false`, case-insensitive; unset or blank means `false`; anything else is a usage error. The argument wins over the variable (the variable is not checked then). |

- `false` (default): WMTS layers become `CATALOG_RESOURCE` sources; `productId`/`productType` are parsed from the `{productId}-{productType}` URL segment before `{TileMatrixSet}`. If that fails they are left `null` (an unresolved catalog layer to fix in the UI) and a warning is printed.
- `true`: WMTS layers become `EXTERNAL` sources, like XYZ layers.
- `EXTERNAL` layers: `options.url` becomes `details.url`; every other option (WMTS `layer`/`style`/`format`/`tileMatrixSetID`, XYZ `maximumLevel`, ...) is kept unchanged under `details.extras`, the only place the schema keeps provider-specific keys.
- A layer with a missing, non-string or blank `type` gets a warning naming its basemap and index; its basemap then fails validation and is left out (exit code `1`).

```bash
node migrateBasemaps.js -i oldFormat.json -o migrated.json --resolve-wmts-as-external
RESOLVE_WMTS_AS_EXTERNAL=true node migrateBasemaps.js -i oldFormat.json -o migrated.json
```

Output: warnings (`warning: ...` - basemaps omitted for having no layers, unparsable WMTS URLs, unrecognized protocols, missing layer types, several `isCurrent` basemaps, malformed `maps`/`baseRasterLayers` entries or `options` that are skipped or ignored) and validation failures (`error: basemap "<name>" (<id>) failed schema validation ...` with one `  - <path>: <message>` line per issue) go to stderr; the summary `migrated <valid>/<total> basemaps (...) -> <output>` goes to stdout. An input that isn't a JSON object with a `maps` array is rejected (`error: ...`, exit code `1`, nothing written). Basemaps that fail validation are left out of the output file.

| Exit code | Meaning |
| --- | --- |
| `0` | All basemaps with layers were migrated and are valid. |
| `1` | Missing `--input`/`--output` or an invalid `true`/`false` value (`error: ...` and usage printed, nothing written), unreadable or invalid input JSON, or at least one basemap failed validation (the output file is still written with the valid ones). |

### From a running BMM pod

Every BMM image ships the bundle built from the same commit, so it reaches each environment with the matching BMM version - nothing to build or transfer separately:

```text
/opt/basemap-migration/migrateBasemaps.js
/opt/basemap-migration/migrateBasemaps.js.sha256
```

The files are owned by root and readable/executable by any user, so they work under any runtime UID (including OpenShift's arbitrary UIDs) but can't be modified from the pod. The service never loads them.

Find the pod (add `-n <namespace>`, and `-c <container>` to `exec`/`cp` if the pod has sidecars):

```bash
POD=$(kubectl get pods -l app.kubernetes.io/name=basemap-management -o jsonpath='{.items[0].metadata.name}')
POD=$(oc get pods -l app.kubernetes.io/name=basemap-management -o jsonpath='{.items[0].metadata.name}')
```

Inspect and verify it:

```bash
kubectl exec "$POD" -- sh -c 'cd /opt/basemap-migration && ls -l && sha256sum -c migrateBasemaps.js.sha256'
oc exec "$POD" -- sh -c 'cd /opt/basemap-migration && ls -l && sha256sum -c migrateBasemaps.js.sha256'
```

Run it in the pod (input and output in `/tmp`):

```bash
kubectl cp oldFormat.json "$POD":/tmp/oldFormat.json
kubectl exec "$POD" -- node /opt/basemap-migration/migrateBasemaps.js -i /tmp/oldFormat.json -o /tmp/migrated.json
kubectl cp "$POD":/tmp/migrated.json ./migrated.json

oc cp oldFormat.json "$POD":/tmp/oldFormat.json
oc exec "$POD" -- node /opt/basemap-migration/migrateBasemaps.js -i /tmp/oldFormat.json -o /tmp/migrated.json
oc cp "$POD":/tmp/migrated.json ./migrated.json
```

Extract it to run elsewhere (it stays fully standalone - see [Run it in an isolated network](#run-it-in-an-isolated-network)):

```bash
kubectl cp "$POD":/opt/basemap-migration/ ./basemap-migration/
oc cp "$POD":/opt/basemap-migration/ ./basemap-migration/
cd basemap-migration && sha256sum -c migrateBasemaps.js.sha256
```

`kubectl cp` / `oc cp` need `tar` in the container (the alpine image has it); without it, `kubectl exec "$POD" -- cat /opt/basemap-migration/migrateBasemaps.js > migrateBasemaps.js` works too. If the pod's root filesystem is read-only (`readOnlyRootFilesystem`), `/tmp` isn't writable: use a writable mounted path, or extract the bundle and run it elsewhere.

## Testing

Tests use [Vitest](https://vitest.dev/) with `supertest` and `jest-openapi` (responses are checked against `openapi3.yaml`). They need no external services: config-server, MapProxy and catalog are replaced by test doubles.

```bash
npm test                  # unit + integration, with coverage (80% thresholds)
npm run test:unit         # tests/unit, no coverage
npm run test:integration  # tests/integration, no coverage
npm run test:watch        # watch mode
npm run test:ui           # Vitest UI
```

Coverage reports (text, html, json) are written to `coverage/`.

## Build and deployment

### Docker

Multi-stage [Dockerfile](Dockerfile): builds on `node:24`, runs on `node:24.10.0-alpine3.22` as the non-root `node` user with `dumb-init`, `NODE_ENV=production`, `SERVER_PORT=8080`.

```bash
docker build -t basemap-management .
docker run --rm -p 8080:8080 \
  -e CONFIG_SERVER_URL=http://config-server/api \
  -e MAP_SERVER_URL=http://mapproxy \
  basemap-management
```

Configuration initialization is offline by default. For online initialization add
`-e CONFIG_OFFLINE_MODE=false` (and `CONFIG_NAME` /
`CONFIG_VERSION` if the defaults don't fit), see [Configuration modes](#configuration-modes).

The image also contains the standalone migration bundle in `/opt/basemap-migration/`, built by a separate `npm run build:migration` step; the service doesn't use it, see [From a running BMM pod](#from-a-running-bmm-pod).

### Helm

Chart in [helm/](helm/) (depends on `helm-common` from the MapColonies OCI registry). Deployment settings are in [helm/values.yaml](helm/values.yaml) and [helm/global.yaml](helm/global.yaml).

```bash
npm run helm-update    # helm dependency update helm
npm run helm-install   # helm install with global.yaml + values.yaml
npm run helm-uninstall
```

| Value | Maps to | Notes |
| --- | --- | --- |
| `global.configManagment.url` | `CONFIG_SERVER_URL` | Config manager API base **including `/api`**, used as-is apart from trimming a trailing `/` (site-values passes `infraServices.config.url`). The key is spelled `configManagment` in the chart. |
| `env.accessToken.{attributeName,injectionType,tokenValue}` | `ACCESS_TOKEN_ATTRIBUTE_NAME`, `ACCESS_TOKEN_INJECTION_TYPE`, `ACCESS_TOKEN_TOKEN_VALUE` | Defined locally. |
| `env.{configName,configVersion,configOfflineMode}` | `CONFIG_NAME`, `CONFIG_VERSION`, `CONFIG_OFFLINE_MODE` | `@map-colonies/config` bootstrap. `configOfflineMode` defaults to `true`; `--set env.configOfflineMode=false` (or the same key in a values file) renders `CONFIG_OFFLINE_MODE: "false"` and initializes from config-server, which then needs the `basemap-management` document to exist there. The template quotes the value as-is - no `default` function, which would swallow an explicit `false`. |
| `env.{basemapsConfigName,basemapsConfigSchemaId}` | `CONFIG_BASEMAPS_NAME`, `CONFIG_BASEMAPS_SCHEMA_ID` | Basemaps document. |
| `env.mapServerUrl` | `MAP_SERVER_URL` | Set it, or catalog layers stay unresolved. |
| `env.rasterCatalogUrl` | `RASTER_CATALOG_URL` | Set to the Raster PyCSW endpoint to resolve real catalog layers. Empty keeps the `default.json` placeholder, which leaves them unresolved. |
| `env.uploadMaxSizeBytes` | `UPLOAD_MAX_SIZE_BYTES` | |
| `env.{requestPayloadLimit,responseCompressionEnabled}` | `REQUEST_PAYLOAD_LIMIT`, `RESPONSE_COMPRESSION_ENABLED` | Rendered only when `global.configManagment.enabled` is false. |
| `env.{logLevel,logPrettyPrintEnabled}` | `LOG_LEVEL`, `LOG_PRETTY_PRINT_ENABLED` | Rendered by `helm-common`. |
| `env.{opentelemetryLoggingEnabled,otlpLoggerEndpointUrl}` | `OPENTELEMETRY_LOGGING_ENABLED`, `OTLP_LOGGER_ENDPOINT_URL` | |
| `env.fallbackMode` | `FALLBACK_MODE` | Disabled by default. See [Fallback mode](#fallback-mode) before enabling - it is what mounts the shared NFS claim, and it requires exactly one replica. |
| `env.fallbackStoragePath` | `FALLBACK_STORAGE_PATH` | Must fall under `persistence.mountPath` so it survives a pod restart. Rendered into the ConfigMap only when `env.fallbackMode` is `true`. |
| `env.fallbackBasemaps` | `BASE_MAPS` (rendered with `toJson`, only when `env.fallbackMode` is `true`) | Seeds fallback storage on its first start. `[]` by default - populate from `scripts/migrateBasemaps.js`'s output before enabling fallback mode. |
| `persistence.{existingClaim,subPath,mountPath}` | - | Where fallback mode's storage file lives: the shared `internal-pvc-nfs` claim, under the BMM-only directory `/basemaps` at the volume root, mounted at `/data/basemaps`. This chart never creates, modifies or deletes a PVC - it only references one that already exists in the namespace. Unused in regular mode; `persistence.enabled` is derived from `env.fallbackMode` in `helm/templates/deployment.yaml` and is not an operator knob. |

Chart defaults: 1 replica, container port 8080, service port 80, OpenShift route enabled, ingress disabled (`/basemap-management` path if enabled), liveness/readiness probes on, 100m CPU / 128Mi memory. The placeholder `<CONFIG_SERVER_URL>` in `global.yaml` must be replaced with the config manager API base, including `/api`.

Deployment considerations:

- The service is stateless in regular mode; thumbnails are stored by data-service (uploaded via `catalog-web-app-bff`), and only their URLs live in the Basemaps document. [Fallback mode](#fallback-mode) is the deliberate exception - it persists to a JSON file in its own directory on the project's shared NFS claim, `internal-pvc-nfs`.
- Run a single replica until write conflicts across replicas are handled (see [Persistence and concurrency](#persistence-and-concurrency)); fallback mode enforces this (the chart refuses to render with more than one replica while it is enabled) and additionally pins the deployment to the `Recreate` update strategy, so a rolling update cannot briefly run two pods against the same storage file - which the shared claim's `ReadWriteMany` access mode would otherwise allow.
- CI ([.github/workflows](.github/workflows)) runs lint, OpenAPI lint, Helm lint, Snyk, tests, and a Docker build on pull requests; tagged releases (`v*`) push the image.

## Fallback mode

`FALLBACK_MODE=true` lets the service run basemap persistence with no config-server - an operational escape hatch for when config-server is broken or unreachable in a deployed environment (e.g. a newly-stood-up isolated network) and redeploying a new image is too slow. Unlike the in-memory mock mode it replaced, **it is deployment-grade: changes survive a restart, a pod replacement, or a Helm upgrade**, because they are persisted to a JSON file on a mounted volume instead of memory.

It replaces **only basemap persistence**, exactly like the mock mode it replaced: Raster Catalog records and MapProxy capabilities are fetched from the real services, and everything else is the real pipeline (basemap manager, write validation, role policy, `CatalogResourceResolver`, import/export) - so a consumer (e.g. `catalog-web-app-bff`) cannot tell the modes apart.

| Data source | Regular mode | Fallback mode |
| --- | --- | --- |
| Basemap persistence | `HttpConfigServerClient` | `FileConfigServerClient`, a local JSON file at `FALLBACK_STORAGE_PATH` |
| Raster Catalog | `HttpRasterCatalogClient` | **Real service** - the same `HttpRasterCatalogClient`, using `rasterCatalog.url` |
| MapProxy capabilities | `HttpMapServerCapabilitiesClient` | **Real service** - the same `HttpMapServerCapabilitiesClient`, using `mapServer.url` |

`CONFIG_OFFLINE_MODE` is unrelated and independent - it only decides where *boilerplate* settings come from (see [Configuration](#configuration)). If config-server is completely unreachable (both the basemaps document and the boilerplate settings), set both `FALLBACK_MODE=true` and `CONFIG_OFFLINE_MODE=true`.

### Initialization and restart semantics

- **No persisted file yet** (first start with fallback mode enabled): the service parses `BASE_MAPS` (`fallback.basemaps`: a JSON array of persisted basemaps, the same entry format config-server stores) and writes it to `FALLBACK_STORAGE_PATH` as the initial state (`{ "version": 1, "basemaps": [...] }`). An empty `[]` is valid initial data, not an error.
- **A persisted file already exists**: it is loaded and `BASE_MAPS` is ignored entirely - a later change to `BASE_MAPS`, or leaving it set across restarts, never resets or overwrites existing data. This is the only precedence rule; there is no merge.
- **Invalid `BASE_MAPS`** (not valid JSON, or not an array): startup fails explicitly with the offending detail, the same as any other invalid configuration (see [Configuration](#configuration)) - nothing is silently defaulted.
- **A corrupted persisted file** (not valid JSON, or the wrong shape): startup fails explicitly naming the file; it is never silently discarded or reinitialized from `BASE_MAPS`.
- **Missing or unwritable storage directory**: startup fails explicitly naming the directory, instead of silently falling back to in-memory or ephemeral storage - this is deliberate: if the persistent volume isn't actually mounted, the service must not start and quietly "work" on storage that disappears on the next restart.
- Every write is atomic (write a temp file, then rename it into place in the same directory), so a crash or power loss mid-write leaves either the previous valid file or the new one, never a half-written one. A write is only acknowledged to the caller after the file is durably renamed. The temp file is created in the same directory on the same NFS share, so the rename stays a single-filesystem rename - atomic on NFSv4 too - and its name carries a UUID, so concurrent writers can never pick the same temp path.
- Optimistic concurrency works exactly as with config-server: each write is tagged with the version it read, and a stale write is rejected (`502`, `UpstreamServiceError`) instead of silently overwritten.

**Resetting fallback storage** is manual and explicit - there is no automatic or destructive reset. Nothing in the chart deletes it either: turning `fallbackMode` off, turning it back on, redeploying, or a `helm upgrade` all leave the file untouched, because the chart never owns the claim. To reset, stop the pod, delete or rename `/basemaps/basemaps.json` on the share, and start it again; it reinitializes from the current `BASE_MAPS`.

### Where fallback storage lives

Fallback mode does **not** get a PVC of its own. It mounts the shared NFS claim that every
domain already has, `internal-pvc-nfs` - provisioned per namespace by the `global` chart
(`global.persistences[]`, `ReadWriteMany`, storage class `nfs`), the same claim raster, 3d,
dem and automation mount. This chart only *references* it: it never creates, modifies or
deletes that claim, and `helm template` emits no `PersistentVolumeClaim` object in either
mode.

| | |
| --- | --- |
| Claim | `internal-pvc-nfs` (must already exist in the release namespace) |
| `subPath` | `basemaps` - BMM's own directory at the volume root. The kubelet creates it on first mount if it does not exist, and never touches it or its contents if it does. |
| Mount path in the container | `/data/basemaps` |
| Storage file | `/data/basemaps/basemaps.json` in the container = **`/basemaps/basemaps.json`** relative to the NFS root |

Because the volume is mounted with a `subPath`, the container sees nothing but that one
directory - BMM cannot read or write any other service's files on the shared volume, and
nothing it does there can collide with them. The directory itself is created by the kubelet
on first mount if it isn't there yet.

The mount is tied to `env.fallbackMode`: `persistence.enabled` is derived from it in
`helm/templates/deployment.yaml`, so regular mode renders with no PVC volume and no extra
`volumeMount` at all, and the two can never drift apart.

### Enabling it in a deployment

1. Prepare `BASE_MAPS` - see [Basemap migration utility](#basemap-migration-utility): run `migrateBasemaps.js` against the environment's legacy or current basemap data to get a `{ "basemaps": [...] }` document (the exact same one config-server would store); `BASE_MAPS` takes its `basemaps` array.
2. Set `env.fallbackBasemaps` (the `basemaps` array of the migrated document) in that environment's Helm values; this leaves regular mode running - `env.fallbackMode` stays `false` until you are ready to switch. No storage preparation is needed, because the shared claim already exists.
3. When needed, set `env.fallbackMode: true` and upgrade. **This requires exactly one replica and `persistence.existingClaim` set** - the chart refuses to render otherwise (see [Persistence and concurrency](#persistence-and-concurrency)). No new image or chart version is needed for this switch; it is a values-only change.

Because the storage is the already-provisioned shared claim, the only thing an operator does *at the moment of the config-server incident* is flip `fallbackMode` to `true` and upgrade - no new preparation at that point.

**Operational prerequisites**

- `internal-pvc-nfs` must exist in the release namespace. It is deployed by the `global`
  chart, not by this one; if it is missing, the pod stays `Pending` on an unbound claim.
- The share must be writable by the pod's (OpenShift-assigned, arbitrary) UID. The service
  probes the directory at startup and refuses to start with an explicit error if it is not
  writable, rather than running on storage that silently loses data - see
  [Initialization and restart semantics](#initialization-and-restart-semantics).
- Nothing else must write to `/basemaps/` on the share. It is BMM's directory.

### Switching back to regular mode, and recovering fallback data

Switching `fallbackMode` back to `false` only changes where the service looks for data; it does **not** touch the fallback storage file, and it does **not** automatically write anything back to config-server - the two stores may have diverged (writes made in fallback mode are not in config-server yet), and an automatic sync in either direction could silently discard real changes.

To carry changes made during fallback mode over to config-server once it is available again:

1. Fetch the fallback storage file - `/data/basemaps/basemaps.json` in the pod, `/basemaps/basemaps.json` on the shared NFS share (e.g. `kubectl cp` while the pod is still running, or straight off the share) - it is the plain JSON `{ "version": ..., "basemaps": [...] }` written by `FileConfigServerClient`; the `basemaps` array is already a `{ "basemaps": [...] }` persisted-basemap document, no conversion needed.
2. Write that `{ "basemaps": [...] }` document to config-server directly (the same shape `migrateBasemaps.js` produces and `HttpConfigServerClient` posts), or re-`POST` the individual basemaps through the normal `/basemaps` API if you'd rather review them one at a time.
3. Only then set `fallbackMode: false` and upgrade.

If you don't need to keep the fallback-mode changes (e.g. it was only ever serving the pre-populated `BASE_MAPS` data), skip straight to step 3.

### Running fallback mode locally

```bash
npm run start:fallback
```

It persists to `config/local-fallback-basemaps.json` - git-ignored (`config/local*.json`) and outside `dist/`, so `npm run build`, which cleans `dist/`, cannot wipe it. The VS Code launch configuration **Server (fallback mode)** ([.vscode/launch.json](.vscode/launch.json)) points at that same file, so a terminal run and a debug session share one store and data survives switching between them. An existing file always wins over `BASE_MAPS`; delete it to reinitialize from `fallback.basemaps` in `config/local-development.json`:

```bash
npm run reset:fallback
```

**Stop the running service first.** The reset discards every locally persisted basemap change - everything created, edited or deleted through the API since the file was written - and it cannot be undone. A service still running keeps its state in memory and writes it back on the next change, so resetting underneath it either resurrects the old data or leaves the two out of step. The script only ever touches `config/local-fallback-basemaps.json`; deployed fallback storage (`FALLBACK_STORAGE_PATH`, `/data/basemaps/basemaps.json` under Helm) is a different path and is never involved. It exits successfully when the file is already gone.

## Development notes

- Dependency injection via `tsyringe`; clients are bound to interface tokens in [src/containerConfig.ts](src/containerConfig.ts), which is the place to swap a stub for a real client.
- `openapi3.yaml` and `src/openapi.d.ts` are generated - never edit them by hand. See [OpenAPI contract](#openapi-contract).
- Domain errors extend `AppHttpError` ([src/common/errors.ts](src/common/errors.ts)) and are translated to HTTP responses by `@map-colonies/error-express-handler`. Logging uses `@map-colonies/js-logger`; metrics are collected by `@map-colonies/prometheus`; tracing is initialised in `src/instrumentation.mts` before the app starts.

### OpenAPI contract

The Zod schemas are the single source of truth; `openapi3.yaml` is generated from them and committed.

- Request/persisted shapes come from `@map-colonies/app-shared` (the same schemas the service validates with); the capability from `@map-colonies/wmts-client`; the import review from `src/basemaps/models/importReview.schema.ts`.
- [openapi/document.cts](openapi/document.cts) registers those schemas and the seven operations with `@asteasolutions/zod-to-openapi` (public API only) and renders the document. It is CommonJS TypeScript run by plain Node 24 (native type stripping), matching the CommonJS build of zod that app-shared uses.
- Reusable `$ref` components: `registry.register()` returns a *named copy* of a schema, while app-shared's compositions nest the un-named originals. At each composition joint the generator re-composes with `.extend()` / `z.discriminatedUnion()`, replacing only the nested field with its named copy. No validation rule is restated.
- Equivalence guard: before writing, every composed schema is rendered and compared - `$ref`s resolved, documentation keywords ignored - with the app-shared schema it stands for. Any difference (required fields, types, enums, bounds, patterns, nested schemas, union branches) aborts generation with the JSON pointer of the first difference. If app-shared changes shape, update the composition in `openapi/document.cts`.
- OpenAPI 3.0.1 is kept (`jest-openapi` does not support 3.1). zod-to-openapi renders `z.null()` as a type-less `{ nullable: true }`, which Ajv rejects; the generator rewrites exactly that shape to `{ type: object, nullable: true, enum: [null] }`.
- `express-openapi-validator` still validates requests against the generated file (multipart upload, path parameters, unknown routes/methods, early shape rejection). The service's own Zod validation and business rules remain authoritative for what OpenAPI cannot express (e.g. blank names and thumbnail urls, the external-layer protocol list, duplicate layer ids and orders).
- The guard compares what OpenAPI can express. Refinements (`.refine`/`.superRefine`) are invisible to both sides, so they are not checked by the guard and are not part of the contract; they are enforced only by the service's Zod validation.

Workflow after changing a schema (in app-shared or here) or an operation's documentation:

```bash
npm run generate:openapi && npm run generate:openapi-types
```

CI regenerates both files and fails if either differs from the committed version.

Troubleshooting:

| Symptom | Likely cause |
| --- | --- |
| `502` on every `/basemaps` call | config-server unreachable or returned an error. Check `CONFIG_SERVER_URL` (must end in `/api`). |
| `GET /basemaps` unexpectedly returns an empty list and writes fail with `502` | `CONFIG_SERVER_URL` ends in `/api/api`, so BMM requests `/api/api/config`, which answers `404`. Use a single `/api`, see [Config-server URL](#config-server-url). |
| All catalog layers have `status: 'UNRESOLVED'` | Expected if `RASTER_CATALOG_URL` or `MAP_SERVER_URL` is not set. Otherwise check `RASTER_CATALOG_URL`, `MAP_SERVER_URL`, and the warn/error logs from `CatalogResourceResolver`/`HttpRasterCatalogClient`. |
| Export returns `502` | The stored thumbnail URL cannot be fetched (e.g. data-service unreachable). |
| `config not initialized` / config schema errors at startup | Run with `npm run start:dev`, or provide `CONFIG_SERVER_URL`, `CONFIG_NAME`, `CONFIG_VERSION`. |
