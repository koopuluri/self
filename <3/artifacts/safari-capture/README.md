# Safari capture

A local Safari Web Extension for macOS. Stream shows one URL row per foreground visit. Clicking it opens Safari. π’s Chrome work and X layout changes are separate.

## Enable on this Mac

Run `./build.sh` from this directory, then copy `build/Stream Browsing.app` to `~/Applications` and open it. Choose **Safari Extensions…**, enable **Stream Browsing**, and grant website access to the sites you want recorded. Keep **Allow in Private Browsing** off. Reload any already-open test tab. This local build is ad-hoc signed, not App Store or Developer ID signed. If it isn’t listed, enable Safari’s developer features in Settings → Advanced, then allow unsigned extensions under the developer settings/menu. Safari can require that again after restarting. No system-wide security setting or Full Disk Access is needed. Turn the extension off in the same settings to stop recording.

The embedded native handler writes only to the existing `<3/data/browsing/` in the workspace used at build time (rebuild after moving it). If macOS requests Desktop access, decide whether to allow that access yourself. No HTTP listener, background daemon, model, cloud, or public site integration. Stream does not have to be running to record.

For an installation that can stay enabled when Safari quits, use a Developer ID Application certificate and its private key in the login keychain. Run `security find-identity -v -p codesigning` to find the full identity name. Set `DEVELOPER_ID_APPLICATION` to that name when running `./build.sh`. The signed app and extension are in `build/developer-id/Stream Browsing.app`. For distribution outside the Mac App Store, follow [Apple’s notarization instructions](https://developer.apple.com/documentation/safariservices/distributing-your-safari-web-extension). Install the signed app in the same location, enable it in Safari, and grant website access. Quit and reopen Safari with unsigned extensions disabled, visit an allowed page, and verify a new record in `<3/data/browsing/`.

## Record

One atomically replaced `<start-ms>-<uuid>.jsonl` file per visit: line one is a stable v1 header (ID, start time, cleaned HTTP(S) URL); line two contains foreground milliseconds, stripped HTML, clicks and a size-limit flag. Stream reads only headers. Background tabs don’t start visits. Return visits and full/SPA navigations start a new record. Page focus, visibility, native Safari frontmost status and macOS session state gate sampling. Heartbeats estimate foreground time; after a crash the last checkpoint may be missing.

The extractor takes visible text blocks from main, article or body, preserving small markup such as headings, paragraphs, links and table cells. Scrolling and mutations add new blocks once per visit. No screenshots, subframes, media bytes, offscreen feed fetches or arbitrary DOM attributes. Sampling can miss a fast scroll; seeing text is not proof of reading. Per visit, content is capped at 480 KB / 5,000 blocks and clicks at 1,000. Clicks record time, visible link/button label if available, and cleaned destination. No typed text, editors, form values, password fields, keystroke/clipboard listeners, cookies, requests or browser storage. URL queries and fragments are stripped; recognized credential routes and token-like paths are rejected. Password/OTP fields suppress a document, including discarding the current visit if a credential form appears later. Mercury’s normal dashboard is eligible. These rules cannot recognize every secret displayed as ordinary text. Capture is not publication.

## Verify

`tests/run.sh` runs native persistence and real WebKit extraction on local fixtures, plus JS lifecycle and private-mode message tests. `build.sh` compiles the app and native extension using Command Line Tools and verifies their code signatures. Stream has its own fixture tests for header-only projection and external URL opening.

For the first actual Safari check: open an ordinary essay, scroll, follow a link, switch to Stream, and return to the essay. Expect distinct visit rows, useful text, and no background duration. Check a harmless local login fixture and a Private window: neither should create a record. Check screen lock/unlock, and that capture survives closing Stream. Only then use it for an ordinary browsing day. To remove a visit, disable the extension and delete its local `.jsonl` file; the corresponding Stream row disappears on refresh. Deleting local data does not remove anything previously published.
