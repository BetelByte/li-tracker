# Li-Tracker 0.1.0

Li-Tracker is a Spindle extension for Lumiverse. It tracks the scene, outfits, relationships, secrets, stats, NPCs, plots, motives, and choices. Open the Li-Tracker drawer to view the state, or use `{{li_tracker}}` and other `{{li_*}}` macros in a preset.

This release contains only the extension. It does not include a preset file.

## Install in Lumiverse

1. Sign in to Lumiverse as the instance owner. Open **Spindle → Install from Source** and enter `https://github.com/BetelByte/li-tracker`. Select `main`. Use the repository URL, not a release ZIP URL.
2. Review the listed permissions. For tracking, grant `chats` and `chat_mutation` (the host requires the latter to read messages). Grant `ui_panels` for the floating widget and `interceptor` for auto-injection. Grant `generation` for side scans and prompt enhancement, and `characters` or `personas` to include the respective card context. Image features use `image_gen` and `images`.
3. **Before enabling Li-Tracker**, decide whether to allow extra model calls. The default is **Both**, with **Enable tracking** on. To avoid side-model calls during setup, leave `generation` off until you select a scan mode and connection in **Li-Tracker → Settings**. Enable the extension in Spindle and open its drawer tab.
4. Use a disposable chat to check setup. Trigger a scan with a new reply or **Rescan now**. Check the scan status and scene data. For Harvest, use a reply with a supported tag. If you enable prompt injection, check **Prompt Breakdown** for the tracker block.

Spindle installs locked dependencies, including Preact, and builds both bundles on the server. The server must be able to reach the Git repository and its configured package registry. No manual build or release attachment is required. The manifest requires Lumiverse 1.2.5 or later. The source installer was checked on Lumiverse 1.2.5 with a clean local Git clone. This check does not verify a GitHub installation, other host versions, or a live model scan.

### Use macros in any Lumiverse preset

Add `{{li_tracker}}` where you want the full tracker block, or turn on **Auto-inject tracker state** without adding the macro. Use one method to avoid duplicate context. For selected fields only, use macros such as `{{li_scene}}`, `{{li_weather}}`, or `{{li_relationships}}` instead of the full block. Add `{{li_cyoa}}` to request choice cards when CYOA is enabled. No preset import is needed.

## Scan modes and provider data

| Mode | Work done | Extra model use |
| --- | --- | --- |
| **Sidecar** | Ask a separate text model to update state from chat context. | Yes. |
| **Harvest** | Read `<scene>`, `<dashboard>`, `<hiddenplots>`, and legacy `<json>` tags already in replies. Untagged prose does not fill trackers. | No extra scan call. Output tags use tokens in the main reply. |
| **Both** (default) | Harvest tags first, then ask the side model to update the result. | Yes, even when harvesting succeeds. |

The default scan uses up to 24 recent messages, runs after each assistant reply, and attempts a full scan every 10 scans. Li-Tracker asks for plain JSON in the prompt and checks the response locally. It makes at most one side-model request per batch and does not retry rejected requests. Full scans can make several requests. In 0.1.0, **Rescan now** and **Full rescan** both request a full scan. To reduce cost, increase **Scan every N replies**, reduce **Recent messages**, turn off **Scan on edit**, or set periodic full scans to `0`. The context token budget is per batch, not a bill limit. Choose Harvest for no separate scan calls, or turn off **Enable tracking** to stop tracker scans and injection.

**Text sent to providers:** Sidecar and Both can send selected chat text, excerpts of character/persona fields, and previous tracker state to the selected text provider through Lumiverse. A full scan can cover the entire chat. Macros and auto-injection can send tracker state to the main reply provider, even in Harvest mode. This can include unrevealed secrets; the drawer spoiler guard only affects display. Do not enable these features for content you do not want to send. Tracker state is stored by the extension on the Lumiverse server. In 0.1.0, Li-Tracker settings are shared within one extension installation; they are not separate for each user.

### Select a scan connection

Configure a text connection and its model in Lumiverse. In **Li-Tracker → Settings → Scanning**, select the profile under **Scan connection**. Leave **Model override ID** blank to use the profile model. Select **Sidecar** or **Both** and grant `generation`. Test in a disposable chat first. No provider or model access is included.

## Choice cards and image limits

- **CYOA is off by default.** When enabled, the extension renders `<cyoa>`, `<cyoa-multi>`, and `<cyoa-major>` tags emitted by the reply model. Instructions in your preset or the `{{li_cyoa}}` macro can request them, but the model may omit them. Multi-pick stages up to 3 points for the next normal reply and needs prompt injection. Single and Crossroads buttons require the host composer API to send; Lumiverse 1.2.5 does not expose it. On 1.2.5, type those choices manually. Manual text does not record the Crossroads card selection in the ledger.
- **Images are optional.** Set up an image connection in Lumiverse and select it under **Image generation**. Model availability, options, billing, and whether an image URL can be displayed depend on the provider and host. The drawer shows the returned image URL and keeps recent entries in browser storage. It is not a synced or complete image archive.
- **Image provider data:** Generate sends the image prompt to the image provider. **Enhance** and **Enhance prompt on generate** also send the prompt and a tracker-state excerpt to the scan text provider. Enhancement on generate defaults to on; this is a separate model call even in Harvest mode. Turn it off for direct image requests. Review prompts from **Use current scene** before sending.

## Rebuild and verify

From a clean checkout, use Bun (verified with 1.5.0):

```sh
bun install --frozen-lockfile --ignore-scripts
bun run typecheck
bun run build
bun test
```

`bun run build` uses the same entry files, output paths, and targets as the Lumiverse 1.2.5 installer: `src/backend.ts` → `dist/backend.js` (`bun`) and `src/frontend.ts` → `dist/frontend.js` (`browser`). Preact is bundled in the frontend. Keep `dist/` and `node_modules/` out of Git. Spindle 1.2.5 installs dependencies even if it finds tracked bundles, so prebuilt bundles do not remove the package registry requirement.
