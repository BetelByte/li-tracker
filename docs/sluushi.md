# Sluushi companion

Tap the square slush-fox icon above the chat input, or choose **Open Sluushi** from Extras. This opens a separate out-of-character conversation. You can hide the square without removing the Extras action. Nothing from this conversation becomes an RP message, a tracker field, a macro, or input to the writer.

Drag the square to move it without opening the panel. Its position is saved on this browser, separately from the journal compass. To restore its starting position, focus the square and press **Home**, or choose **Reset Sluushi button position** in Companion settings. The lavender fox in the tab bar opens the same panel.

Ask an ordinary question without story context. To discuss the current scene, include story context and ask a question such as **Catch me up** or **Who knows what?** Sluushi is asked to cite `[turn N]`, distinguish witnessed events from guesses, and say when the available turns do not establish an answer. Turn numbers are the saved chat positions, starting at 1. An answer is generated text, not a new story fact.

**What leaves the host:** Each manual question makes at most 1 text generation request. The panel shows the tracker connection and model. Sluushi uses the configured text connection (otherwise the host default, or first available) and model override (otherwise that connection’s model). If that route changes, reopen the panel before sending. The request includes Sluushi’s short persona and evidence instructions, your question, and:

- With story context: public prose and speaker labels from up to 16 recent selected messages, limited to 1,200 characters per turn and 8,000 characters for the evidence array. The request can include up to 2 earlier companion questions for follow-up, but no earlier companion answers. It does not use the tracker database, character cards, hidden messages, reasoning, private tags, inactive swipes, or other chat metadata. Ambiguous passages are skipped. Recaps can therefore have gaps.
- Without story context: no RP text. Only the latest consecutive general conversation (up to 4 lines, 1,200 characters each) can accompany the question. Earlier story exchanges do not enter this context.

Each saved model answer includes a receipt with the route, turn numbers, and number of prior lines sent. A canceled or failed request is not retried. Cancellation cannot undo text already sent to a provider. A slow model request has a 90-second time limit. Read-only companion history and clearing do not require generation. Asking requires an available model, tracker enabled, and the host generation permission. Including RP turns also requires chat access, `chat_mutation` for the host’s bounded message reader, and the `chat-lean-messages-v1` capability. Sluushi does not use this permission to write messages.

**Local commentary:** Off by default, separately for each chat. When enabled, opening the companion can add a labeled, prewritten note after at least 6 additional public turns and 10 minutes. Nothing pops up in chat, and this makes no model request. Turn commentary off to pause it.

**History:** The latest 40 lines are stored under `sluushi/<chat-id>.json` in the extension’s per-user storage, never in the RP transcript. Clearing history after confirmation leaves other chats, accounts, RP messages, and tracker records unchanged. No API key is read or stored by Sluushi.

### Artwork in a Spindle install

Spindle serves the original 144×144 portrait from `src/assets/public/sluushi.png`. This is the only file in the manifest’s `frontend_assets_dir`. Keep that directory in the installed repository; copying just `dist/` is not a full install. The chat button, panel, replies and Extras use `ctx.assets.url('sluushi.png')`. The URL does not depend on the frontend bundle location.

The drawer uses a different image: an inline lavender SVG traced from `src/assets/sluushi-tab.png`. To update its paths, run `python3 scripts/generate-sluushi-tab.py` with FFmpeg installed. Commit the generated TypeScript so the installer does not need FFmpeg.
