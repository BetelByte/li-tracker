# Sluushi, installed frontend art

Run `python tests/browser/check-sluushi-dist.py` from a built checkout, or pass `--repo /path/to/built/checkout`. For the earlier embedded-PNG build, add `--before`. The `check-sluushi-host.py` entry point runs the same suite. Use `--captures /path/to/scratch` for actual painted crops. Requires Python, Bun, Chromium and matching chromedriver, and `~/Lumiverse/frontend` with the 1.3.0 source and dependencies. No scratch build scripts, log files or server credentials are inputs.

## Host path traced at `v1.3.0` (`97860421`)

- `src/spindle/manager.service.ts:getFrontendAssetsManifestInfo` only returns an asset entry if the bundle is inside the frontend asset directory. `src/routes/spindle.routes.ts` places this metadata on the returned manifest. The test replays those two layouts using only allowlisted files from `--repo` and a synthetic version token.
- `frontend/src/lib/spindle/loader.ts:doLoadFrontendExtension` selects the bundle and derives the versioned URL. If an asset entry exists, it imports that URL directly. Otherwise it fetches `/api/v1/spindle/:id/frontend?v=…`, imports a blob URL and revokes it. Both call the module's `setup(context)` in the host document. The test uses the host's `selectFrontendBundle`, `getFrontendAssetModuleUrl` and `createFrontendAssetsAPI`; it reproduces the import sequence rather than starting the full loader, which also loads permissions and account state.
- `ctx.ui.registerDrawerTab` calls `createDrawerTabHandle` in `placement-helper.ts`. It retains the options' `iconUrl` and `iconSvg`. `drawer-tab-registry.tsx:adaptExtensionTabs` binds them with `createDynamicExtensionIcon`. `ViewportDrawer.tsx:renderTabButton` renders that icon at 20px with stroke width 1.5 in a titled button.
- The test runs that **actual** `DynamicExtensionIcon.tsx`. It prefers a safe image URL (including a data PNG); otherwise it runs `sanitizeExtensionIconSvg` with the host's DOMPurify SVG profile. It uses Puzzle only when neither branch supplies art. The launch, header and reply portraits are extension-rendered DOM; they do not pass through the tab SVG sanitizer or `ctx.dom.inject`.

## Clean install observations

In a separate offline check, the v1.3.0 manager installed the extension from local checkout files in an empty data directory. It installed the locked dependencies with scripts disabled. No tracked `dist/` entries existed, so the manager built the source with its containment plugin, ESM output, `env: "disable"`, and Bun/browser targets. Both bundle safety scans passed. The scanner normalizes JavaScript with `Bun.Transpiler` for inspection; the route serves the original built file, not the normalized text.

At `318264d`, both the manager build and `bun run build` emitted complete `data:image/png;base64,` values for the `type: 'dataurl'` imports. The 64,798-character portrait and 15,470-character tab URLs decoded to the exact source PNGs. The browser test painted both. The old `S` appeared after `img.onerror` hid the portrait; the host Puzzle requires missing or unacceptable icon metadata, not merely an HTTP image load error. These observations identify the fallback branches, not what triggered them on the phone.

With the declared asset directory, `ctx.assets.url('sluushi.png')` resolved to the versioned route. The host's Hono handler returned `200 image/png`, `nosniff`, and 48,580 bytes identical to the supplied portrait. A matching ETag returned `304`. This route check used a synthetic viewer and an isolated database, not a live account.

## What the comparison covers

The prior build imports the versioned entry directly and embeds PNGs. The revised build imports the entry as a blob and gets its portrait from `ctx.assets.url('sluushi.png')`. Only the latter should request the versioned PNG. The fixture serves the install's bytes and MIME on loopback. It does not start Spindle routes or exercise server authentication, live installation, device CSP, or cache history.

At each width the test captures the visible tab, dock, header, and synthetic reply. It compares each crop to a separately painted source PNG and a blank crop at the same position. The score uses foreground-mask intersection over union and foreground color error. The tab threshold allows raster-to-vector edge differences. Chromium's accessibility tree, keyboard activation, real touch drag, bounds, storage, reset, and intentional image-error fallback are checked separately.
