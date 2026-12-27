# Changelog

## [1.2.10](https://github.com/MapColonies/basemap-management/compare/v1.2.9...v1.2.10) (2026-12-27)


### Bug Fixes

* error messages should show name instead of id (MAPCO-13246) ([#110](https://github.com/MapColonies/basemap-management/issues/110)) ([c2a294e](https://github.com/MapColonies/basemap-management/commit/c2a294ec3c683b18adf8d10589340748e25945e8))

## [1.2.9](https://github.com/MapColonies/basemap-management/compare/v1.2.8...v1.2.9) (2026-12-24)


### Bug Fixes

* log ([#108](https://github.com/MapColonies/basemap-management/issues/108)) ([d5c4314](https://github.com/MapColonies/basemap-management/commit/d5c4314648de217170a5917e98a6e1be4b93e73e))

## [1.2.8](https://github.com/MapColonies/basemap-management/compare/v1.2.7...v1.2.8) (2026-12-23)


### Bug Fixes

* nginx stripping token before upstreaming to bmm ([#106](https://github.com/MapColonies/basemap-management/issues/106)) ([9b00f36](https://github.com/MapColonies/basemap-management/commit/9b00f367f4fa49606688568edbb633742d8a5842))

## [1.2.7](https://github.com/MapColonies/basemap-management/compare/v1.2.6...v1.2.7) (2026-12-23)


### Bug Fixes

* add nginx (MAPCO-11721) ([#104](https://github.com/MapColonies/basemap-management/issues/104)) ([4145963](https://github.com/MapColonies/basemap-management/commit/41459635ca350e5c0ecf42293d091209934a53ce))

## [1.2.6](https://github.com/MapColonies/basemap-management/compare/v1.2.5...v1.2.6) (2026-12-21)


### Bug Fixes

* crash loop back off ([#102](https://github.com/MapColonies/basemap-management/issues/102)) ([f36e9c4](https://github.com/MapColonies/basemap-management/commit/f36e9c4cd3846cf235216fd3a78901dee349656e))

## [1.2.5](https://github.com/MapColonies/basemap-management/compare/v1.2.4...v1.2.5) (2026-12-21)


### Bug Fixes

* config server url ([#100](https://github.com/MapColonies/basemap-management/issues/100)) ([c78e0ad](https://github.com/MapColonies/basemap-management/commit/c78e0ad0653cd5372de986b8917b9aafa0aa7971))

## [1.2.4](https://github.com/MapColonies/basemap-management/compare/v1.2.3...v1.2.4) (2026-12-21)


### Bug Fixes

* npm run start-dev ([#88](https://github.com/MapColonies/basemap-management/issues/88)) ([b4d0891](https://github.com/MapColonies/basemap-management/commit/b4d0891bc02c11141d3cbc713a08c365415ad4b2))
* offline mode (MAPCO-11721) ([#91](https://github.com/MapColonies/basemap-management/issues/91)) ([3ec0b81](https://github.com/MapColonies/basemap-management/commit/3ec0b8193a6f6f4efa9230c61027bff4f9002379))
* revert image sniffing (MAPCO-11721) ([#93](https://github.com/MapColonies/basemap-management/issues/93)) ([cac2169](https://github.com/MapColonies/basemap-management/commit/cac2169e7bfd5ba7ebaaa37a1587118fe078abe7))
* set offline mode as default (MAPCO-11721) ([#90](https://github.com/MapColonies/basemap-management/issues/90)) ([cf44d78](https://github.com/MapColonies/basemap-management/commit/cf44d78818455f77ca642ebf208f51183f410b8f))
* should refuse to delete the current default basemap ([#92](https://github.com/MapColonies/basemap-management/issues/92)) ([f50b76b](https://github.com/MapColonies/basemap-management/commit/f50b76b9b826cc51112c46f4627d25ee1916afda))


### Dependency Updates

* bump @map-colonies/schemas from 1.29.0 to 1.30.0 ([#94](https://github.com/MapColonies/basemap-management/issues/94)) ([9ff8208](https://github.com/MapColonies/basemap-management/commit/9ff8208adc9194bb8fec655b571ed67966b49359))

## [1.2.3](https://github.com/MapColonies/basemap-management/compare/v1.2.2...v1.2.3) (2026-12-16)


### Bug Fixes

* basemap delete ([#86](https://github.com/MapColonies/basemap-management/issues/86)) ([6b44b08](https://github.com/MapColonies/basemap-management/commit/6b44b082b800f626b883813a547379195c56708c))

## [1.2.2](https://github.com/MapColonies/basemap-management/compare/v1.2.1...v1.2.2) (2026-12-14)


### Bug Fixes

* basemap upload limit should be declared only in BMM ([#80](https://github.com/MapColonies/basemap-management/issues/80)) ([74762a9](https://github.com/MapColonies/basemap-management/commit/74762a9f68791607ec28c0c5b8f71b5befd74ffe))

## [1.2.1](https://github.com/MapColonies/basemap-management/compare/v1.2.0...v1.2.1) (2026-12-13)


### Bug Fixes

* basemap update in case that basemapID changes (MAPCO-12995) ([#78](https://github.com/MapColonies/basemap-management/issues/78)) ([b47f9fd](https://github.com/MapColonies/basemap-management/commit/b47f9fd0229656ffb4aab0ee99b096d6289a8e2e))
* export ([#76](https://github.com/MapColonies/basemap-management/issues/76)) ([608b0fd](https://github.com/MapColonies/basemap-management/commit/608b0fd68123bd1b276732a266e3ffa0b5922a22))
* fallback mode (MAPCO-12816) ([#71](https://github.com/MapColonies/basemap-management/issues/71)) ([94035d0](https://github.com/MapColonies/basemap-management/commit/94035d0514fabaf0c42473a0b5f1f152dc03953f))
* isForPreview should be symetric to isCurrent in migration ([#74](https://github.com/MapColonies/basemap-management/issues/74)) ([b7ca214](https://github.com/MapColonies/basemap-management/commit/b7ca214bca32dfe5838aed213935cc4f42240719))
* move sniffing and basemapID generation to app-shared (MAPCO-12995) ([#73](https://github.com/MapColonies/basemap-management/issues/73)) ([8adc7f3](https://github.com/MapColonies/basemap-management/commit/8adc7f37e9612e09282ce85d6b0681b7e2d2607c))
* remove content length header and error cause ([#79](https://github.com/MapColonies/basemap-management/issues/79)) ([4bb7b77](https://github.com/MapColonies/basemap-management/commit/4bb7b772c3e270561bff7cb756715732e4b29953))
* role transfer and 409 mapping ([#75](https://github.com/MapColonies/basemap-management/issues/75)) ([e48b122](https://github.com/MapColonies/basemap-management/commit/e48b122f6bfde07aad2f2d6de63a1ea89a1f1e7b))
* upload limit (MAPCO-11731) ([#77](https://github.com/MapColonies/basemap-management/issues/77)) ([ba82235](https://github.com/MapColonies/basemap-management/commit/ba82235bc944dbd895fcabb7c162f0c4ed13bee0))

## [1.2.0](https://github.com/MapColonies/basemap-management/compare/v1.1.1...v1.2.0) (2026-12-02)


### Features

* validate catalog resource existence on basemap write ([#68](https://github.com/MapColonies/basemap-management/issues/68)) ([790647a](https://github.com/MapColonies/basemap-management/commit/790647afae174490cdee09767ede52ff8fe17ad0))


### Bug Fixes

* import ImageryProtocolType from types instead of removed catalogTypes export ([#69](https://github.com/MapColonies/basemap-management/issues/69)) ([f61969b](https://github.com/MapColonies/basemap-management/commit/f61969b4228e6e04c5a446f2412c37318383f49a))
* mock (MAPCO-12816) ([#54](https://github.com/MapColonies/basemap-management/issues/54)) ([b8008a2](https://github.com/MapColonies/basemap-management/commit/b8008a22d2991965145032b5999ae5e9615fb9f3))
* openapi generation (MAPCO-11724) ([#43](https://github.com/MapColonies/basemap-management/issues/43)) ([a41f118](https://github.com/MapColonies/basemap-management/commit/a41f1181c1991216e24784ebdb4dca102734776e))
* remove role conflict validation (MAPCO-11733) ([#65](https://github.com/MapColonies/basemap-management/issues/65)) ([7a4b0b7](https://github.com/MapColonies/basemap-management/commit/7a4b0b784961318d0b8cc47736046936b5c06a5f))
* stop release-please from rewriting openapi3.yaml's version ([#70](https://github.com/MapColonies/basemap-management/issues/70)) ([5306e27](https://github.com/MapColonies/basemap-management/commit/5306e275b2d0adcddd99496eb3c6b0aea0c372f1))
* synchronize basemap supported imagery protocols (MAPCO-11724) ([#67](https://github.com/MapColonies/basemap-management/issues/67)) ([895fe8c](https://github.com/MapColonies/basemap-management/commit/895fe8c5f53a1c28ab5118b56f38b31cb30c8bbf))
* uniquiness mandatory and enums guards  in generated schemas ( MAPCO-11743 ) ([#66](https://github.com/MapColonies/basemap-management/issues/66)) ([4b73425](https://github.com/MapColonies/basemap-management/commit/4b734250cd39acf261c991b67f123834fc3ba893))

## [1.1.1](https://github.com/MapColonies/basemap-management/compare/v1.1.0...v1.1.1) (2026-11-26)


### Bug Fixes

* migration bundle (MAPCO-11724) ([#52](https://github.com/MapColonies/basemap-management/issues/52)) ([adc3182](https://github.com/MapColonies/basemap-management/commit/adc318227653fdcf2f257bc433831ef54389ef8f))

## [1.1.0](https://github.com/MapColonies/basemap-management/compare/v1.0.0...v1.1.0) (2026-11-26)


### Features

* use wmts-client instead of local logic (MAPCO-11724) ([#26](https://github.com/MapColonies/basemap-management/issues/26)) ([5b7d892](https://github.com/MapColonies/basemap-management/commit/5b7d89277ab0511b019019e358e169a3cdb48f1b))


### Bug Fixes

* basemap management migration to zod (MAPCO-11724) ([#34](https://github.com/MapColonies/basemap-management/issues/34)) ([4434645](https://github.com/MapColonies/basemap-management/commit/44346456e2735404e65188d329b64bbbdd2d7402))
* **ci:** align release-please workflow with org standard ([#25](https://github.com/MapColonies/basemap-management/issues/25)) ([49dca7a](https://github.com/MapColonies/basemap-management/commit/49dca7a493c4d4b6f5106d92cbd5d3d49ecc752a))
* config server schema generation (MAPCO-11727) ([#48](https://github.com/MapColonies/basemap-management/issues/48)) ([232cace](https://github.com/MapColonies/basemap-management/commit/232cace5f3b4a360700f14c75488891266f50098))
* external layer with extras prop ([#50](https://github.com/MapColonies/basemap-management/issues/50)) ([cddad35](https://github.com/MapColonies/basemap-management/commit/cddad3507fe9030643cee9ad43a03935a8de6c3a))
* layer model schema and type ([#37](https://github.com/MapColonies/basemap-management/issues/37)) ([cc1dcf6](https://github.com/MapColonies/basemap-management/commit/cc1dcf6e9fdf6e763cf961887b39d0fce2e7ba3d))
* merge ([#41](https://github.com/MapColonies/basemap-management/issues/41)) ([297e15b](https://github.com/MapColonies/basemap-management/commit/297e15be5e596ece62329dbcfa547646e2340cdd))
* migration schema generation scripts ( MAPCO-12479 ) ([#49](https://github.com/MapColonies/basemap-management/issues/49)) ([cec9415](https://github.com/MapColonies/basemap-management/commit/cec94154b3a5ed9d9e516fe92d02ee60bd75f5ff))
* move thumbnails upload from BMM to BFF (MAPCO-11724) ([#42](https://github.com/MapColonies/basemap-management/issues/42)) ([ba6f4a4](https://github.com/MapColonies/basemap-management/commit/ba6f4a486ab20cc8c0ab00e6c61137e9774f4178))
* openapi generation (MAPCO-11724) ([#40](https://github.com/MapColonies/basemap-management/issues/40)) ([454219b](https://github.com/MapColonies/basemap-management/commit/454219bae2239d071630016c55d9fdb846f1d174))
* raster pycsw resolve (MAPCO-11724) ([#24](https://github.com/MapColonies/basemap-management/issues/24)) ([b1ba509](https://github.com/MapColonies/basemap-management/commit/b1ba50903faaf1c3fc00d189630b171c9e17a086))
* remove local pycsw mapping used  csw-client adapter with mc riles ([#36](https://github.com/MapColonies/basemap-management/issues/36)) ([0906203](https://github.com/MapColonies/basemap-management/commit/09062031038a067e5b087767a57bb4c32a2102aa))
* update model (MAPCO-11724) ([#22](https://github.com/MapColonies/basemap-management/issues/22)) ([e69e83c](https://github.com/MapColonies/basemap-management/commit/e69e83c7fe217959248eadc8fc6f3af7094e33e9))
* use simplify types ([#35](https://github.com/MapColonies/basemap-management/issues/35)) ([e7e9e82](https://github.com/MapColonies/basemap-management/commit/e7e9e82319aa590e7dfc2da34b80cf3b5d8a416f))
* use source type from mc types ([#23](https://github.com/MapColonies/basemap-management/issues/23)) ([faf05b7](https://github.com/MapColonies/basemap-management/commit/faf05b7701f4b9e3e7ab99679185123fcc7cf36b))

## 1.0.0 (2026-10-26)


### Features

* basemap management (MAPCO-11724) ([#10](https://github.com/MapColonies/basemap-management/issues/10)) ([da924f6](https://github.com/MapColonies/basemap-management/commit/da924f6193498a513121822ec711474c2d6680bc))


### Dependency Updates

* bump compression ([#8](https://github.com/MapColonies/basemap-management/issues/8)) ([cf43cde](https://github.com/MapColonies/basemap-management/commit/cf43cdea3f1ba21196146b9656e4b651c9f50f97))
