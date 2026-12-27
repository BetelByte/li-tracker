# Which v5 settings reach the main prompt?

Run `sh tests/probes/preset.sh` with Bun, `~/Lumiverse` tag `v1.3.0` and its installed dependencies, and `~/sluushi-li-suite-pages/downloads/li-prompt-modular-v5.json`. The launcher takes a read-only copy of that preset. Tested SHA-256: `2fed424ebe80e9052339c7515f1204e55ae3918e453203679cd3fdb9dd172be8`.

The fixture calls the host's `dryRunGeneration`, not a replacement macro parser. It sets the block variable in synthetic presets in memory. It runs the actual tracker in a separate Spindle worker, registers its macros and interceptor with `WorkerHost`, and compares the resolved preset messages to the final request. Tracker storage and the selected chat are fixtures; the host uses an in-memory database, a new empty home directory, no provider and no network fetch. The fixture checks the story mode gates in the default RP configuration, not every custom mode or provider serializer.

| v5 detail | Auto off · Full journal | Auto off · Writer Brief | Auto on (either format) |
| --- | --- | --- | --- |
| Full | Full state and public cue in preset block | Brief and public cue in preset block | Same block; one cue |
| Compact | Scene, relationships, secrets, ledger. No plot rows or public cue from this block. | No state or cue | Selected state and one cue before history. In Full journal, exact compact sections are not copied again. |
| Off | No state or cue | No state or cue | Selected state and one cue before history |

These results require an enabled tracker, verified saved user input, an eligible public source, and (for auto) interceptor access. The fixture checks that the cue references the public promise and excludes the hidden thread. The *separate* Full journal intentionally includes private enabled sections. The tested CYOA configuration supplies one card instruction in all 12 cases. v5's detail switch does not control CYOA or auto-injection. `li_emit_plots` requests output tags; it does not place the journal's plot rows in the input. The plot instruction and state blocks also have mode gates (for example they skip CHAT MODE).

Before these changes, `li_tracker` already included tracked plots in Full journal mode. The brief did not include plot rows, and its restricted public choice line did not tell the writer how to use it. The original interceptor recognized the full and brief sentinels, but not individual compact sections. The public cue now travels with either block or by itself through `{{li_plot_cue}}`. No preset edit is necessary. For **macro-only compact delivery** of the new cue, the smallest optional preset edit is adding `{{li_plot_cue}}` to the compact branch only; do not add a second cue to the full branch.

The host supplies the saved chat ID, the caller in `env.extra.userId`, and a live/preview flag named `dryRun`. A dry run proves assembly, placement and count. It does not prove that a provider saw the prompt or that a writer acted on it. Pulse is deliberately absent in previews; `tests/scene-pulse-events.test.ts` exercises its live flag, source-row match, one-shot delivery and races without calling a model.
