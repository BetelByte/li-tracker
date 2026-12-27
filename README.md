# Li-Tracker

Li-Tracker is a Spindle extension for Lumiverse. It tracks the scene, outfits, relationships, secrets, stats, NPCs, plots, motives, and choices. Open the Li-Tracker drawer to view the state, or use `{{li_tracker}}` and other `{{li_*}}` macros in a preset.

This release contains only the extension. It does not include a preset file.

Check **Li-Tracker → Settings → Preferences** for the installed build label.

## Install in Lumiverse

1. Sign in to Lumiverse as the instance owner. Open **Spindle → Install from Source** and enter `https://github.com/BetelByte/li-tracker`. Select `main` for stable releases or `staging` for staging builds. Use the repository URL, not a release ZIP URL.
2. Review the listed permissions. For tracking, grant `chats` and `chat_mutation` (the host requires the latter to read messages). Grant `ui_panels` for the floating widget and `interceptor` for auto-injection. Grant `generation` for side scans, and `characters` or `personas` to include the respective card context.
3. **Before enabling Li-Tracker**, decide whether to allow extra model calls. The default is **Both**, with **Enable tracking** on. To avoid side-model calls during setup, leave `generation` off until you select a scan mode and connection in **Li-Tracker → Settings**. Enable the extension in Spindle and open its drawer tab.
4. Use a disposable chat to check setup. Trigger a scan with a new reply or **Rescan recent messages**. Check the scan status and scene data. For Harvest, use a reply with a supported tag. If you enable prompt injection, check **Prompt Breakdown** for the tracker block.

Spindle installs locked dependencies, including Preact, and builds both bundles on the server. The server must be able to reach the Git repository and its configured package registry. No manual build or release attachment is required. The manifest requires Lumiverse 1.3.0 or later.

### Open the journal on a phone

In a chat, tap the compass or use **Extras → Open Li-Tracker journal** to open **Overview**. It shows only enabled trackers. Tap a tab, or swipe left or right across the journal page to change sections. You can also open the journal from the **Li-Tracker** drawer tab.

Drag the compass to move it without opening the drawer. Its position is saved on this device. To move it back, use **Settings → Reset compass position**, or focus the compass and press **Home**. Dismiss the keyboard if the compass is hidden. To show or hide it on this device, use **Settings → Floating journal button**.

### Talk to Sluushi

Tap the square slush-fox button above the chat input, or select **Extras → Open Sluushi**. Tap **Context** above the message box. Under **History scope**, choose **No story context** (default), **Recent messages** (1–100), or **Full current chat**. Tap **Apply context**. Check the confirmed scope, user and assistant message counts, and fit estimate before you go back and tap **Send**. These settings apply only to your account and this chat.

Opening Sluushi or changing scope does not call a model. Full uses all eligible public messages after tracking can start, including the first saved RP user turn. If the selection is too large, nothing is sent. A companion answer does not become an RP message or change the journal. See the [Sluushi guide](docs/sluushi.md) for privacy filters, limits, and model selection.

### Correct a tracker record

For a wrong persona stat, open **Stats → Edit records**, select **Persona stats**, and check the chat ID. Tap **Edit**, change the fields, then tap **Save**. To replace a wrong stat, use **Delete → Confirm delete**, then **Add record**. **Cancel** leaves the saved record unchanged. Other tracker tabs have the same editor. In **Ledger**, you can correct story flags but not the historical decision timeline.

Corrections change only Li-Tracker’s record for that account and chat. They do not change a Lumiverse card, persona, or message. By default, a rescan of the same selected history preserves the corrected records. New or edited history can update them again. If another update changed a record while its form was open, cancel and reopen the form before you save.

For a permanent correction, select **Lock this record until unlocked** before saving an edit, or **Keep removed until unlocked** before confirming a deletion. Clearing scene or weather also creates a permanent rule. The same editor lists locked and removed entries under **Permanent rules**. An existing lock survives a restart and new chat messages. **Unlock → Confirm unlock** lets future scans change the entry again. Unlocking a removed entry does not restore it.

### Use macros in any Lumiverse preset

**Full journal** is the default. Add `{{li_tracker}}` for the selected reply context, or turn on **Auto-inject tracker state** without adding a macro. In Full journal mode, you can instead select fields with macros such as `{{li_scene}}` and `{{li_relationships}}`. Turn auto-injection off when you want only those fields. `{{li_cyoa}}` requests choice cards independently. No preset import is needed.

### Give the next reply a Writer Brief

In **Settings → Injection**, open **Preview Writer Brief**. Select **Writer Brief** under **Reply context** to use it instead of the full journal. The preview and the reply use the same cached text for this chat. Changing the format does not edit the journal, start a scan, change auto-injection, or call a model. There is no preset token target.

The brief includes recorded place, time, and weather when their trackers are on. It names an NPC only if its status places it at the current location (for example, `at East Ferry`). Old encounters, outfits, and bonds do not establish presence. A narrow exception for commitments uses the last message-linked Crossroads selection if it matches the last recorded choice and explicitly says the commitment was public (for example, `I publicly promise to pay the fare.`). It reports the choice, not a predicted consequence. This requires Ledger, CYOA, and Crossroads to be on. The journal has no general field for public commitments. When evidence is missing, the brief omits the line. With no eligible facts it returns no text.

**Give the writer one public plot cue.** In **Plots**, use **Approve public title for writer** on a revealed thread the player already knows. Approval applies to that title in that chat only. Without an approved title, the extension can use the recorded public commitment described above. Neither a spoiler tap nor a progress score approves a thread. **Settings → Injection → Preview public plot cue** shows the exact cue, its source, and its last known placement. A cue offers a possible connection; it does not establish a new event or tell the player what to do. Turn off **Public plot cue** or the Plots tracker to omit it. No model call is needed.

The brief does not export private knowledge, motives, unapproved plots, flags, or the complete ledger. It drops a candidate field that repeats a recorded secret topic or detail, plot title, detail or unlock condition, or motive text. The drawer spoiler guard does not change this rule. This is a selection of recorded fields, not a semantic privacy filter for the entire prompt. Incorrect source facts, paraphrases in free-text fields, raw chat history, other extensions, or other preset blocks can still disclose information. Check the preview and the host's Prompt Breakdown.

| Preset in Writer Brief mode | Auto-injection off | Auto-injection on (with `interceptor` permission) |
| --- | --- | --- |
| v5 full or a custom block with `{{li_tracker}}` | The macro supplies the brief. | The interceptor recognizes the brief and does not add another state block. |
| v5 compact, v5 detail off, no macros, or a custom preset with only detail macros | No tracker facts. Detail macros and `{{li_state_json}}` return no text in Brief mode. | The interceptor supplies the brief when it has facts. |
| A custom block with `{{li_brief}}` | The macro supplies the brief. | The interceptor does not add another state block. |

`{{li_brief}}` also works in Full journal mode. Use only one block macro; the interceptor does not remove duplicates you explicitly place. Select Writer Brief for brief-only automatic output. In Full journal mode, an empty brief leaves no marker and auto-injection can still add the full journal. Without auto-injection, use `{{li_cyoa}}` if you want card instructions. Multi-pick still requires auto-injection to deliver staged preparations as a separate note. A disabled tracker, a missing chat, or a cold cache does not supply another chat's facts.

**Full journal and v5:** With auto-injection off, v5 full gets the full journal (including enabled plots), compact gets scene, relationships, secrets, and ledger, and detail off gets no state from that block. With injection on, detail off does **not** disable the independent extension output. In compact mode the extension adds the missing full sections and the cue, not another copy of exact sections already placed. Full journal can still send private plot details: turning off the public cue does not make Full journal private. In either format a custom block can place `{{li_plot_cue}}` alone. Turn off auto-injection for cue-only placement. Without `interceptor` access, the extension can preview macro values but cannot confirm placement. Check the host's Prompt Breakdown. See [the offline v5 placement check](tests/probes/preset.md).

Concept credit: Prolix's **Lumiverse-SimTracker** inspired the separation of a detailed journal from a short writer-facing view. This projection and its wording were written for Li-Tracker.

### Use Scene Pulse when the story starts to repeat

In **Settings → Scene Pulse**, choose **Observe** to see a pacing check in Overview, or **Nudge** to also allow one short private direction in the next normal writer prompt. **Off** is the default. Observe needs `chats` and `chat_mutation` to read saved turns. Nudge delivery also needs **Auto-inject tracker state** and `interceptor`. No sidecar, `generation` permission, extra model request, or preset edit is required for Pulse.

Overview shows **Learning**, **Steady**, or **Repeating**, the reason, the proposed direction (if any), and its delivery status. For example, three similar descriptions and three brief acknowledgments after longer replies can suggest: *Show one small consequence of an action already taken, leaving the player’s response open.* A short answer alone does not trigger a nudge. This is an English-language pattern check, not a measure of anyone’s interest.

- **Chat pace** is saved per chat. **Auto** only intervenes on detected repetition. **Hold the moment** asks for one immediate detail without a time jump. **Advance one beat** asks for one visible consequence of an action already taken. **Neutral** sends no automatic direction. All use the same delivery checks and cooldown.
- **Pause 3 sends** pauses automatic nudges in this chat now and for the next 3 saved user sends. Edits and swipes do not use them up. The same cooldown follows an automatic or requested nudge.
- **Direct next reply** requests one direction without sending a message. It can override the automatic cooldown. A recent explicit limit, a staged choice, or an unverified chat takes priority. Cancel with **Pause 3 sends**, **Observe**, or **Off**.
- In **Overview → Scene Pulse**, compare **Suggestion** (a possible direction) with **Queued note** (the exact text planned for an eligible prompt). Neither means the text was added. **Last added to prompt** records the text actually added and the matching saved user row. It does not prove the model received or followed the note. A stopped request does not repeat it. Request another for a future normal reply if you want one. A preview or regeneration does not spend a nudge.

Pulse keeps a small window of text-free features in memory. It writes no transcript, assessment, or pause counter to storage. Restarting clears the pause and pending requests. See [Scene Pulse: evidence and delivery limits](docs/scene-pulse.md).

## Scan modes and provider data

| Mode | Work done | Extra model use |
| --- | --- | --- |
| **Sidecar** | Ask a separate text model to update state from chat context. | Yes. |
| **Harvest** | Read `<scene>`, `<dashboard>`, `<hiddenplots>`, and legacy `<json>` tags already in replies. Untagged prose does not fill trackers. | No extra scan call. Output tags use tokens in the main reply. |
| **Both** (default) | Harvest tags first, then ask the side model to update the result. | Yes, even when harvesting succeeds. |

**A greeting does not start tracking.** You can open the journal and change your persona before your first text send. Li-Tracker waits for a stored user message and starts scanning at the next committed assistant reply. Rescan does not scan a greeting. On restart, the extension checks stored roles locally; this check never calls a model. It does not erase saved facts or manual edits. Enabled CYOA instructions and staged preparations remain available while the tracker waits. If an older version saved incorrect facts, review them in the journal.

For a side scan, Li-Tracker takes the speaker name and persona ID from the last saved user message before the assistant reply in that chat. A later selector change does not change the message author. If the message has no persona ID, or that card is unavailable, the scan uses only the saved name. It does not look up a card by name or use the account’s active persona. The worker reads base card fields only; it does not recreate the host’s prompt-time add-ons. See [Tracker activation](docs/activation.md) for the host contracts.

The default scan uses up to 24 recent messages, runs after each assistant reply, and attempts a full scan every 10 scans. Li-Tracker asks for plain JSON in the prompt and checks the response locally. It makes at most one side-model request per batch and does not retry rejected requests. Full scans can make several requests. **Rescan recent messages** uses the recent-message window and sends at most one request. **Full rescan** reads the full history and saves after the last batch. To reduce cost, increase **Scan every N replies**, reduce **Recent messages**, turn off **Scan on edit**, or set periodic full scans to `0`. The context token budget is per batch, not a bill limit. Choose Harvest for no separate scan calls, or turn off **Enable tracking** to stop tracker scans and injection.

**Tracker switches pause tracking; they do not erase data.** Turn off a section to stop its updates and omit its stored facts from macros (including `{{li_state_json}}`), injection, and side-model snapshots. Scene and weather are independent, as are character and persona stats. Turn a section back on to see its saved data. With all sections off, no scan runs; CYOA can still work independently. To clear this chat’s tracker record, use **Reset state**. Neither pausing nor resetting rewrites old replies, cards, images, or past requests. Raw history and card text sent for an enabled section can still mention a paused topic.

**Text sent to providers:** Sidecar and Both can send selected chat text, excerpts of character/persona fields, and previous tracker state to the selected text provider through Lumiverse. A full scan can cover the entire chat. Macros and auto-injection can send tracker state to the main reply provider, even in Harvest mode. This can include unrevealed secrets; the drawer spoiler guard only affects display. Do not enable these features for content you do not want to send. Tracker state is stored by the extension on the Lumiverse server. Settings changes are now per Lumiverse account. On upgrade from shared installation settings, tracking and injection start off. Review the migrated preferences, then enable only what you need. Connection selections and model overrides migrate only if the host verifies ownership of the corresponding connection. Existing story state is read only after the host verifies chat ownership.

### Select a scan connection

Configure a text connection and its model in Lumiverse. In **Li-Tracker → Settings → Scanning**, select the profile under **Scan connection**. Leave **Model override ID** blank to use the profile model. Select **Sidecar** or **Both** and grant `generation`. Test in a disposable chat first. No provider or model access is included.

**Settings → Scanning → Model response timeout (seconds)** sets a deadline, not a delay. Choose a whole number from **15 to 900** (default **90**). This is elapsed time per model request, including the full stream. Tokens do not restart the timer. The whole scan, from reading the chat through saving the journal, has twice that time (**180 seconds** by default), shared across all batches. For example, `300` allows 5 minutes per request and 10 minutes for the whole scan. A host or provider limit can end the request sooner.

Changing the limit applies to the next scan or manual retry. It does not restart a scan, send a request, or change RP time limits. A separate 15-second limit applies to each host token count. A token-count timeout stops the scan before it sends that batch to the model.

If a scan stalls, select **Stop scan** in the journal header. This stops local work for this chat and drops its queued scan inputs. It does not erase the journal or undo a save already sent to storage. The provider can still finish and bill an accepted request. Select **Retry scan** to start a new job with the same scope. There is no automatic retry. After 15 seconds with no progress, the open journal checks the backend snapshot. This check does not call the model.

### Sluushi’s tracker model picks

For Sidecar and Both scans, the tracker sends its own extraction prompt, not the RP preset’s jailbreak. Sluushi favors fast scans and models less likely to refuse to summarize mature fictional scenes. These are personal picks, not requirements:

- **GLM 5.3 Flash — Recommended**
- **DeepSeek V4.1 Flash**
- **Any abliterated model**. This is a category, not a model ID. Choose a specific model your connection offers.

No pick is applied automatically. Selecting a tracker model does not change your RP model. Clear the override to use the scan connection’s model again.

### Preview a side scan

During a Sidecar or Both scan, select **View Live Response** beside the scan progress. The preview is hidden by default: model output can reveal secrets and plots. It shows the start of the current batch’s visible JSON, not a saved journal update. Only the completed, validated scan can update the journal from the model response.

The status line identifies the scan scope, batch and route. **Waiting for model** means the tracker has not received answer text for that request. **Answer started · waiting for completion** means the host delivered answer text, but the tracker has not yet received a completed response. Even a complete-looking JSON preview is not a completion signal. If a scan stalls, report the status line, batch and route only; do not share the preview or chat. See the [local scan timing probe](tests/probes/README.md).

Some providers buffer the response. You may see no text until the batch ends. **Reconnect preview** watches the same scan; it does not send another model request. Select **Close preview** to hide the output. The preview is temporary and has no saved transcript.

## Choice cards

- When the latest reply has an enabled choice card, tap the floating **Choices** button above the composer to see the same options as the inline card. Tap **Close choices** to collapse it without sending. For a single or Crossroads choice, select the option, then tap **Send choice** in either view. Clear or send an existing draft first.
- **CYOA is off by default.** When enabled, the extension renders `<cyoa>`, `<cyoa-multi>`, and `<cyoa-major>` tags emitted by the reply model. Instructions in your preset or the `{{li_cyoa}}` macro can request them, but the model may omit them. Multi-pick stages up to 3 points for the next normal reply and needs prompt injection. Single and Crossroads buttons require the host composer API to send. If the composer API is unavailable, type those choices manually. Manual text does not record the Crossroads card selection in the ledger.

## Generate images in Lumiverse

1. Open a chat. In the **Lumiverse drawer**, open **ImgGen** (**Image Generation**), not Li-Tracker. Enable image generation there and select a host image connection.
2. For manual use, turn off **Auto-Generate On Reply** before the next reply. Select **Custom prompt**, enter your prompt, and select **Generate Now**. The host controls the provider request and any cost.

Li-Tracker no longer has Image Studio, Gallery, or inline illustrations. It does not enhance image prompts, resume old image jobs, or send old prompts, references, or images to ImgGen. Your host ImgGen settings do not change. Native image attachments remain in their chat; an image-only result does not replace the latest story reply’s choice card.

**Earlier results:** The update does not delete or move host image files, server gallery records, or browser-only result links. If you have an existing result link, you can still use it on the original instance while the host retains the file. On Lumiverse 1.3.0, anyone with that link can view the image; keep private links private. If you relied on the old Gallery, bookmark the links you need before updating. There is no automatic import into ImgGen and no replacement viewer for extension-only entries. Browser-only links stay on the original browser and device.

## Build numbers for maintainers

Use the same SemVer in `package.json` and `spindle.json`. For staging, use the target stable version plus `-staging.N`. Settings shows `0.<release>.<bugfix>.<N>`; for example, `0.4.1-staging.1` appears as `0.4.1.1 (staging)`. Increment `N` for each published staging build, not for each commit. Start at `1` for each new target. For stable releases, use only the first 3 numbers.

## Rebuild and verify

From a clean checkout, use Bun (verified with 1.5.0):

```sh
bun install --frozen-lockfile --ignore-scripts
bun run typecheck
bun run build
# Optional layout regression (requires Python 3 and Chromium)
python3 tests/browser/check-reply-layout.py
bun test
```

`bun run build` produces the 2 bundles declared in `spindle.json`: `src/backend.ts` → `dist/backend.js` (`bun`) and `src/frontend.ts` → `dist/frontend.js` (`browser`). Preact is bundled in the frontend. Keep `dist/` and `node_modules/` out of Git.
