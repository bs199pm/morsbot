# Morsbot

## Automatic Windows updates

Installed Morsbot checks stable releases in
[`bs199pm/morsbot`](https://github.com/bs199pm/morsbot/releases) at startup and
every 15 minutes while the app is running, including in the tray. It downloads
and verifies the update, stops its bot and AI workers, then installs silently and
relaunches. A bot that was running resumes after the update without changing the
saved auto-start preference. Settings, communities and account files are retained;
the bot is briefly offline during installation. Prereleases and downgrades are
disabled, and development launches do not check for updates.

Existing installations need one manual installation of an updater-enabled
release. After that, publish new stable releases through `release.py` or
`npm run release`; publishing source commits alone does not update installed apps.
The publisher uploads the installer, its blockmap and `latest.yml`, verifies them,
and only then publishes the release. No GitHub login is required on clients.
Failed downloads or worker shutdowns leave installation pending for a later check;
errors appear in Morsbot's logs. A closed app checks when next launched.

Updater tests: `node --test test/auto-update.test.mjs`. Real Windows installer
acceptance: `npm run test:desktop-updates` after packaging (or set
`MORSBOT_TEST_EXE` to a packaged `Morsbot.exe`). It uses an isolated installation,
separate data and a local HTTP update feed, with no GitHub publication.

## Central SDK migration

In Morsbot, open **Add community**, paste the invitation and choose **Join community**. In the community's join requests, the owner reviews the named permissions Morsbot requested and confirms the decision. Morsbot accepts the matching installation using its own device. The owner can see the installation in **API & Bots**. An automatic invitation still requires this review for a bot. A pending request survives stopping and starting Morsbot.

For local development, set `PULCHRA_V2_BINARY` to the host executable pinned in the installed SDK and `PULCHRA_SERVER_URL` to the deployment's HTTPS origin. Alternatively, `MORSBOT_HOST_CONFIG` selects an explicit host config, including an approved private CA or disposable loopback test server. The packaged desktop looks for `bin/pulchra-host-v2.exe`. Windows protects the new local bot credential for the current user.

After approval, Morsbot publishes its signed menu encrypted with the community epoch key. New members can open the menu once their host receives the community key. Each invocation and its private reply use an addressed exchange. The server checks the installation and the caller's current permissions on invocation.

The profile editor publishes custom display names, styles, bios and pictures in the central directory. Saving while the bot is stopped applies the change on its next start. Profile pictures use the bundled host media tools and encrypted blob storage. The running bot handles image-key requests from directory readers.

Fresh installations register the 25 non-music commands plus `/music`, `/music join` and `/music leave`. With SDK 0.2.156 the Windows package passed a real `/morsbot clear` invocation. The inviting owner opened the catalog in a public channel they created, and their host delivered the encrypted channel key automatically. Deletion required a separate moderation grant. A private-channel denial preserved the command offer. The bot also received a key for a public channel created while it was online. Run the command in the channel to be moderated. `/levels view` returned a private card with 123 total XP in a real channel invocation. `/morsbot ping` edits the same private reply after the caller acknowledges display. After the bot has been offline for five minutes, a command can report that the bot is unavailable. Start the bot and submit the command again. The initial catalog accepts up to eight addressed recipient devices. On startup, Morsbot upgrades changed command definitions when active readers have supplied fresh keys. Unchanged definitions keep the existing revision. An online bot renews addressed command offers before expiration. In the real five-minute idle check, the owner invoked the bot successfully without restarting it. The server keeps at most 256 live offers per device, limits new issuance to 256 per rolling five minutes, and retains compact replay receipts. Adding later catalog readers, the remaining modules and their event and embed interactions remain open. The isolated Windows installer passed installation, real commands, inference and uninstall. The Music section below covers central voice playback. The older feature and release descriptions below describe the previous implementation.

For an ordinary private channel, select Morsbot by name in the existing channel permissions editor and allow **View channel**. When Morsbot offers its key, the server wakes the inviting owner's host to deliver the encrypted grant. Saving the permission is sufficient in the tested setup where the inviter created the channel. Clearing View blocks subsequent access. Deleting members' messages requires its own permission. This workflow passed against SDK 0.2.158 with the desktop worker, two local hosts and the central server.

## Windows desktop app

**Module settings → Reaction roles:** Edit the app's active `config/roles/reaction_roles.json`. Import loads a validated draft; Save validates the groups using the same rules as `/roles` and persists them without restarting the bot. Export writes the current draft, and Reload saved retrieves the file (including edits made through `/roles`). Use `/roles` to review and publish updated pickers in each community. New groups receive stable IDs when imported or saved. `npm run test:desktop-roles` verifies editing, validation, import/export and persistence in Electron.

### GitHub releases

The workspace `python release.py` now releases Morsbot when it or its SDK changes. To release Morsbot alone, commit and push the source, then run `npm.cmd run release` from this folder with authenticated GitHub CLI access. Releases require Windows x64, installed npm dependencies, and the Vulkan inference runtime prepared by `prepare-ai.mjs`.

Like Pulchra Desktop, release versions advance beyond the package baseline, the last completed local build, and GitHub releases/tags without editing package.json. Packaging receives the chosen version explicitly. The release command builds Setup, runs the actual install/UI/uninstall acceptance test and a packaged-app real-community join/catalog-update test, and uploads only that installer, `release.json`, and `SHA256SUMS`. The installer test requires that Morsbot is not already installed on the build machine.

Successful installer packaging removes superseded local installers, blockmaps, and AI archives from the current `dist/vVERSION/` folder, keeping the current installer and blockmap. It also removes older version folders and known legacy flat output (including `win-unpacked` and builder metadata) from `dist`. Unrelated files, such as locally stored models, and newer version folders are preserved. Release runs defer cleanup until installer acceptance passes and new release metadata is written. Standalone packaging removes previous release metadata so it cannot describe a different build; `--dir` builds do not prune installers. Failed packaging does not run cleanup.

Uploads go to a draft and their SHA-256 digests must match before publication. Only after verification does retention remove stable releases older than the newest five and their tags; drafts, prereleases, and unrelated releases are preserved. If an upload is interrupted, use `npm.cmd run publish` to resume the verified local build without rebuilding or changing its version. Keep the same source commit and output files when retrying. Do not run packaging and release commands concurrently. A crash may leave `.morsbot-release.lock`; remove it only after confirming no release is running.


Build the standalone installer with `npm.cmd ci`, `node scripts/build.mjs`, and `npm.cmd run package:desktop`. All application sources, dependencies, native host binaries, tests, and packaging tools come from this repository. Intermediate compiled code is stored in `.build/`. The installer output is `dist/vVERSION/Morsbot-VERSION-Windows-x64-Setup.exe`. Each version folder also contains its unpacked app, (for verified release builds) `release.json` and `SHA256SUMS`. Older version folders are removed only after a successful build; `npm run publish` selects the newest completed local release. The inference runtime is included in Setup; no model or separate AI archives are distributed. Users run the setup executable and launch **Morsbot** from Windows; Node.js, npm, Pulchra Desktop, sibling repositories, are not required to run the installed bot; the GPU runtime is included. The installer is currently unsigned.

The Overview page shows joined communities with online status and add/remove controls, and colored activity logs with severity filters and follow mode. The sidebar Start/Stop button and uptime describe the bot worker process, including time spent joining. Community approval appears on a separate pending row and does not change the process status. Logs are saved to `logs/activity.jsonl` in the app data folder and survive restarts. The table shows the latest 250 entries. Filters apply to the displayed entries; export includes matches across all retained logs. Entries older than seven days are purged on startup, hourly while the app is open, and before export. **Export logs** saves a CSV containing all retained entries matching the current filters, in the selected sort order, including older pages. Exports include UTC timestamps and full structured details. Reset also clears saved logs. Preferences has its own navigation view. In **Preferences > AI model**, choose a locally downloaded `.gguf` file before enabling AI replies. The file stays in place and its path is remembered. Choosing another model while running restarts only the AI server on the same local endpoint; the bot stays connected, though in-flight AI replies may fail during the switch. If loading fails, Morsbot tries to restore the previous model and keeps its saved selection. Models must be compatible with the included llama.cpp runtime and fit the available Vulkan GPU memory. Disable the AI replies module to run without a model. Music is managed through community commands. Adding a community restarts the bot; removing one stops it and invokes the native leave operation. Start the bot afterward to reconnect to remaining communities. Preferences includes startup settings, data access, and account reset. Closing a running bot's window keeps it in the system tray; **Quit Morsbot** stops its worker and native host. Community administrators still configure modules and grant permissions using Morsbot commands inside their communities.

Verified with an actual temporary Windows installation: first-launch UI, preference persistence, reset, real community approval, command-catalog visibility, stop/reconnect with the same account, and uninstall. The bundled native host can reject initial command registration with HTTP 403 immediately after approval; the installed acceptance test verified recovery by pressing **Start bot** again with the saved account. Persistent 403 errors require checking community permissions. Local GPU inference can be verified with `MORSBOT_TEST_MODEL` set to a downloaded GGUF file through the production reply module, including full layer offload and a generated reply. Build-time runtime downloads are checksum-verified.

Installed data lives in `%APPDATA%/Morsbot`: `account/` contains credentials, membership history, native community storage, and module state; `config/` contains editable module configuration; `preferences.json` contains control-panel preferences; `music/` contains user-supplied audio; `ai/` contains the persistent model and GPU runtime. Setup reuses matching files from older bundled installations before upgrading the app. Installer updates do not overwrite these directories. Explicit Windows uninstall permanently removes the installed application and its local AppData, including saved communities, account credentials and vault, settings, logs, caches, and any files stored in its music/AI folders. Reinstalling after uninstall starts fresh; installing an update preserves local data. User-selected model files and exported files outside Morsbot's own folders are not owned by the installation. Development CLI data under `.morsbot` is separate and is never silently imported. Desktop reset clears `account/`, `config/`, preferences and saved logs; downloaded AI and user music are retained. Local reset and uninstall do not remove membership records stored by remote communities; community administrators manage those separately.

**Global module controls:** Open **Modules** to enable or disable whole modules or individual slash commands for all communities. Save changes applies live without restarting the bot or native host. Disabled commands are removed from connected communities' catalogs, and old controls are blocked. Module switches also stop event handling and background jobs; already-running operations may finish. Community-specific settings remain intact. Disabling AI replies stops its GPU server; enabling it starts the server when the bot is running. Controls persist in `config/global-controls.json` and desktop reset clears them. The table includes rolling 24-hour slash-command invocation counts, attributed log error/warning percentages, and mean command-handler latency, including expanded command rows. Column filters support numeric ranges and missing samples. Timing starts with this version; older activity cannot supply historical invocation counts or latency. Live catalog updates use the shared SDK updateCommands API introduced in 0.1.180. Morsbot uses the standard SDK package without application-specific patches.

**Community profile:** Open **Profile** to edit the bot's display name, description, picture and display-name style for all communities. Paste the complete `pns3:` code copied from Pulchra's display name editor; leave it blank to remove styling. PNG, JPEG and WebP pictures up to 8 MiB are cropped to a square. **Save profile** persists the settings in the app's `config/profile.json` and restarts a running bot to apply them through normal native profile synchronization. A stopped bot applies them on its next start. Reset clears these overrides. `npm run test:desktop-profile` checks the Electron form and persistence; `npm run test:desktop-modules` also checks profile replication and reconnect in a disposable community.

**Module settings → Community builder:** Edit the app's active `config/community-builder/setup.json` in the JSON editor. **Import JSON** validates a selected setup, copies its referenced images/audio into the app's configuration folder, and loads an unsaved draft with relative paths. **Save configuration** validates the JSON, builder schema and local media references before replacing the active file; no restart is needed. Run `/community` afterward to review and apply changes. **Reload saved** discards the draft. **Export JSON** exports the editor contents with referenced media in a companion `assets/community-builder/` folder; keep that folder beside the exported JSON when moving it. Import/export preserves all settings and media bytes. `npm run test:desktop-builder` exercises this flow in Electron.

**Included GPU AI:** The installer bundles Eximius Persona 5B Q5_K_M and the pinned [llama.cpp Vulkan runtime](https://github.com/ggml-org/llama.cpp/releases/tag/b12058). AI starts and stops with the bot. A supported Vulkan GPU with enough available memory for the model and context is required; there is no CPU fallback. Community reply settings are preserved and managed with `/morsreply manage`. No model download is required after installation. The build verifies the model in `ai/models/Eximius_Persona_5B.Q5_K_M.gguf` and downloads/verifies the pinned runtime into `ai/desktop`. All packaged AI files come from this repository. The companion AI archive is several gigabytes; routine app reinstalls reuse the existing model and runtime.


Developer commands: `npm.cmd run desktop` opens the app after compilation; `npm.cmd run test:desktop` exercises the actual Electron UI with disposable data. `node --test test/desktop-live.acceptance.mjs` covers real native enrollment and reconnect. `node --test test/desktop-installer.acceptance.mjs` installs into a temporary directory, tests the installed app and uninstalls it; it refuses to overwrite an existing Morsbot installation. `node --test test/desktop-radio.acceptance.mjs` checks the configured private Radio archive and verifies non-silent audio capture. These desktop acceptance tests do not depend on another repository.

Run `npm run test:commands-live` for the central command acceptance suite. Set `PULCHRA_V2_BINARY` and `PULCHRA_SERVER_BINARY` to the executables pinned in the installed SDK, `PULCHRA_ACCEPTANCE_FIXTURES` to the frontend acceptance directory and `PULCHRA_MEDIA_TOOLS` to the host media tools. AI checks use `AI/desktop/model.gguf` by default. Set `MORSBOT_TEST_MODEL` to select another local GGUF. The suite starts disposable PostgreSQL storage through Docker. Set `MORSBOT_TEST_EXE` to exercise a packaged Morsbot.

A successful release runs all 13 command scenarios. The runner prints each result as it finishes and stops at the first failing scenario. For local diagnosis, select individual scenarios with a command such as `npm run test:commands-live -- music managed-commands`.

Morsbot's commands, modules, assets, and tests. The Pulchra standard library is installed as `@pulchra/standard-library` from the local `vendor/pulchra-standard-library-VERSION.tgz` bundle pinned in `package.json` and `package-lock.json`.

This checkout consumes **standard-library 0.1.80**, including the reusable SDK voice-call activity framework and fixes for asset bursts and blob-backed stylesheets. It retains **host 0.1.238** and **protocol 0.1.70**. Restart Morsbot after updating to load the new library.

Morsbot implements bot behavior through the same client library used by the frontend: `morsbot → pulchra-standard-library → pulchra-host → protocol`. The host owns the authenticated bot identity, keys, persistent account state, networking, and authorization. Calls use the library's domain APIs, such as `client.message.sendEmbed`, `client.member.get`, and `client.permission.can`.

## Music

An administrator uses `/music` to enable playback and select the community's music channel. Use `/music join` to start the radio, including when the channel has no listeners yet. Join that channel's voice call to listen. Use `/music leave` in the configured channel to stop it. Disabling music also stops playback. One bot process can play in one call at a time.

Pulchra Radio is a separate, private installation. Set `projectDirectory` to its absolute folder path in `config/music/radio.json` under the desktop app's local data folder, or set `MORSBOT_RADIO_DIR` for CLI use. Radio uses its own archive; do not copy music into Morsbot. Keep this local configuration outside the repository. No private Radio source, archive, path or hosted address is bundled in Morsbot. The player runs in headless Microsoft Edge by default; set `MORSBOT_MUSIC_BROWSER=chrome` to use installed Chrome.

The in-call Radio activity uses the central connection for its interface, controls and shared player state. Everyone hears the same stream and sees track changes; each listener browses the Radio interface independently. Adding a listener preserves existing views. Artwork transfers are bounded and do not block playback controls.

Morsbot publishes an encrypted audio stream through the community server. Human voice participants receive its separate music key through their local hosts. Morsbot receives no participant audio, video or human call key.

Run `node --test test/music.test.mjs` for command checks after building Morsbot. The live command suite includes `test/central-music.acceptance.mjs`, which uses the packaged worker, central host and disposable server.

## Install and run

Requires Node.js 24+ and Windows x64 for the native host. Normal startup also needs the local llama.cpp server and model described in [Morsreply setup](#morsreply).

Download the standard-library tarball named in `package.json` into `vendor/` before installing. Release bundles are distributed through GitHub assets and excluded from Git.

```powershell
New-Item -ItemType Directory -Path vendor -Force | Out-Null
gh release download v0.1.40 --repo matthewMelang/pulchra-bot-std-lib --pattern pulchra-standard-library-0.1.40.tgz --dir vendor
npm.cmd ci
Copy-Item .env.example .env
Copy-Item modules/community-builder/setup.example.json modules/community-builder/setup.json
Copy-Item modules/roles/reaction_roles.example.json modules/roles/reaction_roles.json
Copy-Item modules/morsreply/ai.example.json modules/morsreply/ai.json
npm.cmd start -- -Check
npm.cmd start
```

Startup compiles TypeScript, starts the local Eximius Persona server, and launches the native host from the installed package. Ctrl+C or `/morsbot kill` stops both processes; `/morsbot restart` rebuilds the bot while keeping the AI server loaded. The check command verifies the host without starting AI or a community session.

Use `npm.cmd` in PowerShell if execution policy blocks `npm.ps1`.

Copy the examples only on a fresh checkout; keep existing local configuration when updating. Edit `.env` with your invite and customize the three local JSON files before using their modules.

## Local configuration and data

To reset local enrollment, stop Morsbot and run `npm.cmd run reset`, then `npm.cmd start` and supply a new invite. Pulchra Desktop can remain open; the running-host check matches Morsbot's executable path. If you started Morsbot with `-HostPath`, pass that same option to reset. Reset deletes the saved account, connection/invite history, native community data, and module state from `.morsbot` and the account directory configured in `.morsbot/launch.json`. Use `npm.cmd run reset -- -DataRoot 'C:/path/to/account-data'` if you previously started with a custom data directory. It removes both invite variables from `.env`, including multiline lists, and preserves other configuration and `launch.json`. Clear invite variables set directly in your terminal first. This creates a new bot identity; community administrators must remove the old bot from their communities separately. Windows Credential Manager entries are not erased by this command.

- `AI/`: local llama.cpp binaries and models; ignored by Git.
- `vendor/*.tgz`: local library bundles containing native build-machine paths; ignored by Git and supplied separately for installation.
- `.env`: private configuration; ignored by Git.
- `modules/community-builder/setup.json`: private community layout, roles, moderation settings, and local image paths; ignored by Git.
- `modules/roles/reaction_roles.json`: private community role groups; ignored by Git.
- `modules/morsreply/ai.json`: local model endpoint and custom prompt; ignored by Git.
- `.morsbot/modules/`: saved module settings and state.
- `.morsbot/launch.json`: ignored local configuration. Its `accountDataRoot` points to the original account directory to preserve its Windows credential namespace. Keep that original data directory in place and use the same Windows account. Run only one copy of Morsbot at a time.
- `assets/avatar.jpg`: the bot's local profile image.

For a fresh checkout without `launch.json`, account data defaults to this project's `.morsbot` directory. Supply an approval-required invite at startup or set `MORSBOT_INVITE` in `.env`, then approve the bot in Pulchra. Override the account path with `npm.cmd start -- -DataRoot 'C:/path/to/account-data'`.

To join several new communities, set `MORSBOT_INVITES` in `.env` and run `npm.cmd start`:

```dotenv
MORSBOT_INVITES="pulchra://join/first-link
pulchra://join/second-link"
```

Replace the examples with approval-required invites. Commas or whitespace separate
links. Startup joins them one at a time; approve each request in its community.
After all joins finish, Morsbot serves every saved membership. Append new links and
restart to add more communities. Successful invites are remembered in the account's
`connection.json`, so leaving them in `.env` does not consume them again. Duplicate
links are ignored. Removing a link does not leave its community. If a join fails,
startup stops; fix/remove that link and restart to resume after completed joins.
`MORSBOT_INVITE` still supports the original first-install invite. Keep a previously
used first-install link there; put new invitations in `MORSBOT_INVITES`.

To add Morsbot interactively instead, stop it and run `npm.cmd start -- -Join`.
Paste that community's approval-required invite when prompted, then approve
Morsbot there. Keep the same account data directory. Startup runs Morsbot in all
joined communities simultaneously; each community controls its own permissions
and keeps its own module settings. Normal restarts reconnect all memberships.
`/morsbot kill` and `/morsbot restart` affect the whole bot across all communities.

`/morsbot ping` sends one private reply with request-to-receipt and command-processing timings, then edits that same reply after the caller's client confirms it was visible. The edit retains those timings and adds the estimated Morsbot-to-visible time and the caller-measured total for the initial reply. Queue time is reported separately. One-way transit estimates depend on synchronized clocks; the bot reports unavailable instead of a negative measurement. The reply waits for confirmation until the caller views it in a focused client. Both observations are also recorded in the command logs.

### Before publishing to GitHub

Keep account data inside `.morsbot/` or outside the repository. Commit only generic `*.example.json` and `.env.example` configuration; keep community-specific images and exports outside the repository too. The ignore rules cover local configuration, runtime state, environment files, logs, credentials, and generated output.

Review `git status --short` and `git diff --cached` before committing. `.gitignore` does not protect files already tracked by Git or files explicitly added with `git add -f`. If private files were previously committed, remove them from tracking and clean the affected history before publishing; rotate any exposed credentials.

## Library updates

Stop Morsbot, then install the latest stable release from [pulchra-bot-std-lib](https://github.com/matthewMelang/pulchra-bot-std-lib/releases):

```powershell
npm.cmd run update:library
```

Requires GitHub CLI (`gh`) authenticated with access to the private repository; use `gh auth login` to sign in. The command downloads the release's `pulchra-standard-library-VERSION.tgz`, verifies its package name and version, saves the bundle in `vendor`, installs the dependency, updates `package.json` and `package-lock.json`, and compiles Morsbot. After successful compilation, it removes superseded standard-library archives (including the former `pulchra-bot` bundles) from `vendor`, keeping the installed archive and unrelated files. Run `npm.cmd start` afterward. If no stable release or matching asset is available, dependencies remain unchanged. If installation or compilation fails, old archives are retained; resolve the reported error before restarting. The command does not roll back an installed update.

For a locally exported bundle, copy it into `vendor`, then install that exact file:

```powershell
Copy-Item ../pulchra-standard-library/dist/pulchra-standard-library-VERSION.tgz ./vendor/
npm.cmd install ./vendor/pulchra-standard-library-VERSION.tgz
```

Commit `package.json` and `package-lock.json` together; supply the ignored tarball separately to each installation. Publishing a library bundle requires rebuilding its native executable with personal source paths removed and auditing the resulting archive first. Remove the superseded local tarball after verification.

See the installed [library API reference](node_modules/@pulchra/standard-library/API.md). Runtime imports use public package exports. Some existing integration tests inspect installed package internals; they do not read a library checkout.

## Development and verification

```powershell
node scripts/build.mjs
npm.cmd test
npm.cmd run test:standalone
```

The build compiles `commands.ts` and `modules` into `.build` and copies embed assets. It runs the TypeScript compiler directly. Edit source files; compilation errors stop startup. Restart the bot to load code changes and update registered commands.

`commands.ts` creates the feature modules and collects their decorated commands. `desktop/central-worker.mjs` receives authorized changes from the host and dispatches commands to those instances. See the [decorated command example](node_modules/@pulchra/standard-library/API.md#registering-groups-and-subcommands) and [shared dropdown guide](modules/shared/dropdown/README.md) when adding commands or controls.

The standalone check copies distributable files to a temporary folder, installs from the tarball and lockfile, compiles, exercises production command registration/dispatch, and checks the native host. It uses `.npm-cache` offline; populate it first with `npm.cmd ci --cache ./.npm-cache --logs-max=0` on a fresh checkout.

For a central startup and reconnect check, run `npm run test:central` with the fixture settings above. The bot connects to its configured central server through its local v2 host. Its private command offers expire after five minutes offline. Once the bot is back online, retry the command.

Keep test output in the terminal. If you need to capture diagnostics, save them outside the project in the system temporary folder. Background AI server logs are stored in `%TEMP%\morsbot`; the standalone install check disables npm debug log files.

Terminal output labels startup stages, activity, warnings, and errors. Set `$env:NO_COLOR = '1'` to disable colors or `$env:FORCE_COLOR = '1'` to enable them when capturing output.

## Features

- [Clear channel messages](#clear-channel-messages)
- [Stats](#stats)
- [Leaderboard](#leaderboard)
- [Levels](#levels)
- [Daily Streaks](#daily-streaks)
- [Trials](#trials)
- [Reaction roles](#reaction-roles)
- [Starboard](#starboard)
- [Stop or restart from Pulchra](#stop-or-restart-from-pulchra)
- [Community setup and emojis](#community-setup-and-emojis)
- [Moderation configuration](#moderation-configuration)
- [Polls](#polls)
- [Welcome and goodbye notifications](#welcome-and-goodbye-notifications)
- [Games](#games)
- [Events and permissions](#events-and-permissions)
- [Clean Streaks](#clean-streaks)
- [Morsreply](#morsreply)

### Clear channel messages

Administrators can run `/morsbot clear` to delete all existing messages in the current channel, including old messages. Deletion starts immediately. Optional filters combine:

- `/morsbot clear channel:#general` clears the selected channel.
- `/morsbot clear user:@member` deletes that member's messages in the current channel.
- `/morsbot clear days:7` deletes messages from the last seven days.
- `/morsbot clear channel:#general user:@member days:7` applies all three filters.

The bot needs View channels and **Moderate messages** in the target channel, plus permission to send the private command reply in the invoking channel. Existing installations must grant Moderate messages in **API & Bots**; the updated permission request applies to new installations. Restart Morsbot to register the command.

Clear reads every history page before deleting matching messages, uses each message's current revision, and leaves messages sent after the scan starts alone. Its private result reports confirmed deletions and any skipped messages. Concurrent edits are skipped; permission or API failures stop the operation. Very large clears stop near the invocation time limit so they can report progress; run the command again to continue. No channel is recreated.

Run `npm run test:clear` for production command dispatch, pagination, filtering, partial failures, and local HTTP client checks. These tests use a simulated native API and do not delete live community messages.

### Stats

Run `/stats` as an administrator, select the **Stats category** and **Top Yapper award channel**, turn on **Enable**, then **Save settings**. **Preview award** shows the award privately without granting XP. The bot needs Manage channels, Manage channel overrides, View roles, plus permission to view channels and send embeds in the award channel.

The three stat channels have calling disabled and an everyone-role override denying Send messages. Each refresh applies these settings to existing or recreated stat channels and preserves unrelated permissions. Existing installations may need Manage channel overrides granted in API & Bots.

New setups start disabled. Turn off **Enable** and save to pause counting, channel updates, XP grants, and award announcements. Existing channels and saved destinations are kept. Enabling resumes from that moment; same-day counts are preserved, and counts from a day that ended while disabled expire without a new award. Already queued awards resume delivery when enabled. Previously configured installations remain enabled when upgraded.

Every five minutes, the bot creates or updates three channels at the top of the chosen category, in this order: `DAU: 50`, `Messages: 1000`, and `Top Yapper: Taylor`. Deleted stat channels are recreated; changing the category moves the existing channels. DAU counts distinct non-bot members who send messages, react, or participate in voice that UTC day. Members remaining in voice across midnight count on the new day too. Messages and Top Yapper count messages only, across channels the bot can observe, independently of Levels exclusions.

At midnight UTC, counts reset and the previous day's Top Yapper receives `floor(messages × Levels message XP rate / 2)` additional XP. The configured channel receives an award embed with the winner, message count, date, and XP granted. Equal message counts use member IDs for a stable tie-break. Days with no messages have no winner. The existing 200,000,000 XP limit applies; the embed reports the actual grant. This bonus works even when ordinary Levels XP earning is disabled.

Tracking begins when Stats is configured. Counts and pending awards persist in `.morsbot/modules/stats/`; XP receipts persist with Levels. Restarts catch up the last tracked day's award, and retries preserve the same announcement operation ID and do not grant XP twice. Activity missed while offline is not reconstructed; events delivered after their UTC day closes are ignored. The message XP rate is captured when the day is closed, including after an offline restart.

### Leaderboard

Restart Morsbot and run `/leaderboard`. The optional **category** dropdown offers **Levels**, **Daily Streaks**, **Starboard**, and **Top Yappers**; leaving it unset opens Levels. The public card uses a dropdown to switch between all four leaderboards, with **7d / 30d** rank comparisons and a **Refresh** button. Every page displays **10 numbered rows**; unused rows keep their number and show dashes for member details, rank changes, and scores. This includes empty boards and partial final pages. Ranks #1–#3 have gold, silver, and bronze row backgrounds. Changing categories returns to page 1 and keeps the selected comparison period.

Each row shows **rank and change | member display | value**. Levels sort by total XP and display `lvl 57`; Daily Streaks use current completed days; Starboard counts unique messages successfully reposted for their original author. Extra stars, send retries and reposting the same message again never add another point. Removed reposts still count. Existing saved reposts recover their author from the original message when possible; unattributed reposts are skipped. Members with a zero score are omitted. Equal scores use member IDs for a stable order.

`+1` means the member climbed one place, `-1` means they fell one, `--` means unchanged, and `NEW` means newly ranked. History is saved per community at startup and midnight UTC, with up to 31 daily snapshots retained. Comparisons use that date's first saved standings; today's rows always use current scores. Until a snapshot exists for exactly 7 or 30 days earlier, changes show `--`. Days missed while the bot was offline are not reconstructed. Keep `.morsbot/modules/leaderboard/` to preserve history across restarts.

**Top Yappers** ranks members by total daily Top Yapper wins and displays `1 win` or `5 wins`. Wins are saved when Stats closes a day; award delivery retries and restarts cannot add another win. Win totals remain visible when Stats is disabled. Totals start with days closed after this update because earlier winners were not archived. Existing rank history for the other categories is preserved; Top Yappers builds its own 7-day and 30-day comparisons.

### Levels

Restart Morsbot, then run `/levels` as an administrator. The private settings card enables or disables XP earning, sets XP per message, reaction sent and VC minute, excludes channels, selects the level-up announcement channel, and previews the level-up embed privately. Click **Save settings** to apply changes. Preview keeps unsaved edits.

The module starts disabled, with **10 XP per message**, **2 XP per reaction sent** and **5 XP per VC minute**. Set any award to zero to stop that source. Under **Excluded channels**, search with **Exclude a channel** and click **Add excluded channel**. Each listed channel has a **Remove** button; longer lists have page controls. Click **Save settings** to apply additions and removals. These controls preserve unsaved XP and announcement-channel edits. Exclusions apply to all three sources. Bot accounts do not earn XP.

The default uses [RuneScape's standard XP formula](https://runescape.wiki/w/Experience): level 1 starts at 0 XP, level 2 at 83, level 10 at 1,154, and level 99 at 13,034,431. **Levels per XP doubling** defaults to **7**; values from 1 to 50 change the exponential denominator. Lower values make later levels harder. Changing the curve preserves total XP, recalculates levels, and does not announce those recalculations. Levels cap at 99 and XP at 200,000,000.

- `/levels view [user:<member>]` privately shows total XP, level, progress and XP remaining. Omit the member to view yourself. Available to members.
- `/levels set user:<member> xp:<amount>` sets total XP, including lowering it to zero. Requires Administrator.
- `/levels give user:<member> xp:<amount>` adds positive XP. Requires Administrator; grants that exceed the XP limit are rejected.

User arguments in Levels and Daily Streaks use Pulchra's searchable member picker. Leaving `/levels view`'s optional user unset shows your own progress. Set and give work while earning is disabled. While enabled, upward level changes from activity or XP edits queue one announcement showing the resulting level, even when several levels were gained at once. Downward changes stay quiet. Delivery runs every five seconds. Failed sends retry with the same saved operation ID and embed; disabling pauses delivery. Saved announcements retain their original destination.

Voice participation comes from the native event stream shared with Daily Streaks. Levels accounts for elapsed time locally and awards complete accumulated minutes, once per member across concurrent devices and channels. Earned partial minutes survive restarts; saving settings resets those fractions. Startup, resynchronization and access loss establish fresh observation baselines without crediting unknown gaps. There are no voice API polls. Morsbot needs **Join calls**, **View members**, access to tracked channels, and **Send messages / Share media** in the announcement channel. Existing installations may need these grants under **API & Bots**.

Message and reaction tracking uses native creation timestamps and persisted duplicate protection. Activity older than seven days or before the latest settings save is ignored; activity missed while offline cannot always be recovered. Removing a reaction does not subtract XP; sending it again with a new creation timestamp earns a new award. Settings and XP persist per community in `.morsbot/modules/levels/`.

### Daily Streaks

Restart Morsbot, then run `/daily_streak` as an administrator. Pulchra command names currently allow underscores but reject hyphens, so `/daily-streak` cannot be registered. Select **Streak loss announcements**, enable the module, and click **Save settings**. **Preview loss embed** sends you a separate private sample using the same announcement template and preserves unsaved settings.

Each UTC day with a message, added reaction, or voice-call join earns one day at **00:00 UTC**, regardless of how many activities occurred. An inactive day resets the current streak to zero. **Record losses only** starts on: the bot announces a loss only when that streak is strictly greater than the member’s best previously completed streak; shorter streaks and ties stay quiet. Turn it off to show **Announce losses above**, then choose a whole-day threshold and save. The default is **3**: losses of **4 days or more** announce; 3 days or fewer stay quiet. Set **0** to announce every nonzero loss. The threshold applies only to every-loss mode; all losses still reset streaks and update records. These settings persist per community and apply to future losses. New members start with a previous record of zero.

- `/daily_streak set user:<member> days:<number>` sets the current streak to a whole number from 0 to 1,000,000. It keeps the previous completed record, clears activity already counted before the override, and protects the rest of the current UTC day.
- `/daily_streak pause user:<member>` prevents inactivity from breaking the streak. Active days still add one.
- `/daily_streak unpause user:<member>` restores inactivity losses from the next full UTC day.

All four commands require Administrator. The `user` argument accepts a member ID or an exact, unique display name (optionally beginning with `@`). The main `/daily_streak` card lists paused members and their current streak lengths; reopen it after pausing or unpausing someone to see the updated list. Disabling freezes all streaks and stops tracking and announcement delivery. Re-enabling starts tracking again and protects the remaining partial UTC day. Settings, activity, records, pauses and pending announcements persist per community in `.morsbot/modules/daily-streak/`. Failed announcements retry with the same operation ID and content after 30 seconds or on restart.

For an existing installation, grant Morsbot **Join calls** in **API & Bots → Edit** so the native host can expose voice activity. Morsbot also needs access to the relevant channels, **View members** for user targeting, and **Send messages** / **Share media** in the announcement channel. The new permission is requested automatically on fresh admission; restarting does not change existing grants.

Tracking covers activity visible to the running bot. Message and reaction records use native creation timestamps. Voice joins use the native event timestamps; initial and resynchronized voice pages provide timestamped active participants without inventing missing joins. Voice eligibility and channel settings arrive through access snapshots. Activity missed while offline, in inaccessible channels, or outside retained history cannot always be recovered. Restart settles elapsed days using saved activity.

### Trials

Run `/trial` as an administrator to enable the module, select the review channel and trial category, and set verdict and punishment durations (1 minute to 30 days each). Defaults are 24 hours and 12 hours. The bot needs **Manage channels**, **Warn members**, **Restrict members**, member-directory access and permission to send embeds in the review and trial channels. Existing installations need the two moderation grants added in **API & Bots**; restarting does not change grants.

Members use `/trial complain accused:<member> description:<complaint>`, selecting the accused through Pulchra's searchable member picker. The bot posts a review card. Administrators approve or reject there, or use the pending and active list in `/trial`. Approval creates `trial-N` in the selected category, inheriting its access rules. Configure that category's visibility and speaking permissions first.

Members other than the accuser and accused may change their verdict vote until the deadline. A guilty majority opens punishment voting for the members who voted on the verdict. Verdict ties and no votes resolve as not guilty. The punishment choices are a formal warning, a one-day mute and a three-day mute; the unique winning choice is applied automatically through Pulchra. Mutes restrict posting, reactions, calls and media across the community and expire natively. Punishment ties require staff review; no votes select no punishment. Discord removals and three-strike bans are not included because the native punishment application API supports warnings and restrictions.

**Finish round now** counts the current votes and advances or completes the trial. **End without punishment** dismisses it. Disabling prevents new complaints and approvals while active trials finish. Open rounds keep their deadlines when settings change. Trial channels remain available as records for staff to archive or delete.

Cases, votes, deadlines and pending operations are saved per community under `.morsbot/modules/trials/`. Timers resume on restart. Ambiguous channel, message and punishment writes retry with the same operation body; failed punishments remain visible as pending and retry automatically. Administration uses the same native Administrator permission checks as the other modules.

### Reaction roles

The **Enabled / Disabled** control in the `/roles` home header saves immediately for that community and survives restarts. Disabling stops role grants, role removals and publishing; users clicking an existing picker receive a private disabled notice. Editing and previews remain available. Enabling resumes existing pickers without republishing. Existing installations remain enabled until switched off.

Run `/roles` as an administrator to open the private management card. Choose a group and click **Open group**, or click **New group**. Edit the title, description, selection behavior and role buttons, then **Save group**. **Add role** and **Remove** change the draft; **Preview** displays that draft privately with disabled buttons and preserves your edits. **Back to groups** returns to channel selection and publishing; save edits before leaving the editor.

Changes save directly to `modules/roles/reaction_roles.json`. Group IDs are added on the first edit so published buttons keep their group identity. This file is shared by communities using this bot installation. The editor supports up to 20 groups with 12 role buttons each.

Choose the **Role picker channel**, click **Save channel**, then **Publish all groups**. Each group needs at least one button. Publishing creates one embed per group, updates existing pickers, and removes pickers for deleted groups or the previous channel. Saved changes require publishing to update the public cards. Changed or deleted groups' old buttons stop granting roles immediately. Channel and published-message records persist per community in `.morsbot/modules/roles/`.

- **Any:** click to add or remove roles; multiple selections are allowed.
- **Unique:** choose one role; clicking it again removes it, and clicking another switches the selection.
- **Permanent:** choose one role once; ask an administrator for later changes.

Held roles appear purple for the authenticated viewer, using Pulchra's current role membership. Other members see their own selections. Publish again after updating the picker layout or recreating a role so the public cards use the current role IDs.

With host **0.1.128**, the bot can assign and remove eligible lower roles for any active member, including the community owner and members with equal or higher roles. The bot still needs **Assign roles**, and the role being changed must be below its highest role. Existing higher roles and ownership remain unchanged. Restart the bot after updating the host; use desktop **0.1.128** for matching permission controls.

Role names match exactly, with an optional leading `@`. A missing role does nothing. The bot never creates roles from picker clicks; protected roles and ambiguous names are also ignored. Only the clicking member's roles change. Successful grants and removals acknowledge the click silently; the picker highlights held roles instead of sending a private success message. The bot needs **View roles**, **View members**, **Assign roles**, and a position above the roles it grants, plus permission to send embeds in the destination. For an existing installation, add **Assign roles** in **API & Bots → Edit**; restarting alone does not change existing grants. Unique switches use separate native role operations, so a permission change or conflict can interrupt a switch; the private reply reports the failure.

### Starboard

Run `/starboard` as an administrator to open its private settings card. Choose the destination channel, matching emojis, reaction threshold, whether each user's matching emojis count separately, and whether reposts are removed below the threshold. Click **Save settings**. **Preview repost** creates a separate, dismissible private embed using your latest text message in the current channel, the actual repost template, and the saved threshold. Only you can see the preview. Send a text message first if you have none in the channel. Preview preserves the settings card and unsaved drafts, with a spinner while waiting.

The module starts disabled with ⭐, a threshold of 3, and one vote per user. Separate emoji entries with spaces or commas; community emojis accept `:name:` or their `ce_` ID. Settings and repost mappings are saved per community under `.morsbot/modules/starboard/`.

Starboard now requires Pulchra Desktop and native bot host 0.1.123+; the host is bundled in `node_modules/@pulchra/standard-library/bin/`. Automatic removal supports any starboard destination the bot is authorized to access. Deletion uses the repost's saved destination and current revision, including after a bot restart or a destination change.

Settings take effect on subsequent reaction changes; existing reposts keep their original destination. The module reads all reaction pages, ignores its own posts and reactions on messages in the destination channel, and preserves repost mappings across restarts. Reposts use Pulchra's member-name component and formatted-message renderer, alongside the author's avatar, a source-channel footer, and a star with the count at publication. Content warnings are preserved; private previews place warned text behind a disclosure. Attachments are not copied. A removed repost can be posted again if it reaches the threshold later. Reactions changed while the bot is offline are reconciled on the next reaction event for that message.

### Stop or restart from Pulchra

Both controls require **Administrator** and acknowledge privately before shutting down:

- `/morsbot kill` stops Morsbot and its native host. Run `npm start` locally to bring it back.
- `/morsbot restart` stops both processes, waits for the native host to exit, recompiles commands, reloads bot settings and starts a fresh process in the same terminal. The existing account and saved module data are retained. Generated credentials are reused from `.morsbot/account.json`.

Restart is supported when launched with `npm start` (or `scripts/start.ps1`). Errors and compilation failures stop the launcher; only an explicit restart request launches another process. After installing these commands, start the bot once with `npm start` to register them.

Verification: `node --test test/restart.test.mjs test/restart-launcher.test.mjs test/morsbot.test.mjs`. The Windows process test uses the production launcher, runner, host lifecycle, HTTP client and command handlers with a disposable simulated native host. It verifies reply-before-shutdown, fresh process IDs, rebuilding, no overlapping hosts, kill, crash and compilation failure behavior without touching a live account.

### Community setup and emojis

Morsbot requests **Manage community profile** and **Manage discoverability** on
new admissions for community branding and Rules & Terms. For an existing bot,
grant these permissions under **API & Bots → Edit**; restarting does not change
its approved permissions.

Role `permissions` uses readable names, for example `"permissions": ["viewChannels", "sendMessages", "useBotCommands"]`. Use `[]` to grant no permissions, or omit the field to preserve an existing role's permissions. Unknown names stop sync before any writes. The [permission catalog](node_modules/@pulchra/standard-library/API.md#permission-names) lists the available names.

Run `/community` as an administrator to sync `modules/community-builder/setup.json`. Each category contains `permissions` and `channels`. The original `categores` spelling and `categories` are both accepted. Channel names are the keys under `channels`; category and channel order follow the JSON order.

Section percentages include partial matches: each configured item contributes the fraction of its checked settings that match, including existence and placement where relevant. Omitted settings are not counted. Existing emoji and soundbite names remain the comparison for those sections. During sync, the section bars update from confirmed work through private viewer state, at most about once per 750 ms; the final response refreshes the percentages from the current community. There is no working footer or success summary. Errors remain visible at the top or beside the affected section. Reopen `/community` after updating morsbot to load the live-progress card.

The optional `rulesAndTerms` field is an array of paragraph strings, with each paragraph on its own line for editing. The parser joins them with blank lines into one value for Pulchra's combined Rules & Terms textbox. Use `\n` inside a paragraph for a line break. The combined text is limited to 16,384 UTF-8 bytes. Omit the field to leave rules unmanaged; `[]` clears the text when required acceptance is disabled.

In `/community`, click **Sync** beside **Rules & Terms**, or **Sync all**. This requires host 0.1.129+ and the bot's **Manage discoverability** permission. Sync preserves the current required-acceptance setting, reads the latest policy revision, and publishes only when the text differs. If acceptance is enabled, changing the text requires members to accept again, and blank text is rejected. Conflicts stop the write; reopen the card to review the latest state before syncing again. The percentage compares the configured text with the host's current text.

**Sync all** creates categories, channels and roles, applies channel settings, then applies permission overrides. Emoji uploads can run alongside structure changes. **Sync permissions** applies only the configured overrides, so create their roles and channels first. **Sync emojis** imports missing emoji names; existing images are kept, and their progress reads **names matched**. **Sync soundbites** imports missing soundbite names and is also included in **Sync all**. Reset keeps roles, emojis and soundbites.

Role creation uses host **0.1.126** automatic insertion above everyone, below the bot. The host makes room without manual role repositioning; existing roles retain their relative order and permissions. The bot still needs **Manage roles**. Restart the bot after updating the bundled host. Existing roles keep their positions when edited, and each write reads the latest revisions after any host renumbering.

Roles also accept an `imageURL` local file path, for example `{"name":"Admin","imageURL":"./images/admin.png"}`. **Sync roles** and **Sync all** convert the first frame to a centered 32×32 RGBA icon with transparent padding. PNG, JPEG, GIF, and WebP are supported, up to 2 MiB, 4096 pixels per side, and 4,194,304 total pixels. Paths are absolute or relative to `setup.json`; blank or omitted paths preserve existing icons. Configured icons are compared during progress checks and only written when different. The bundled media tools perform conversion. Protected roles, including Owner, remain outside builder sync; the owner can change their icon in the UI.

The optional `soundbites` array accepts entries such as `{"name":"scary_music","audioURL":"./sounds/music.mp3","imageURL":"./sounds/icon.webp"}`. Names must be unique and use 1–32 ASCII letters, digits or underscores. Audio is required; the image is optional. Paths are local files, absolute or relative to `setup.json`. Audio inputs are limited to 20 MiB and images to 2 MiB. Bundled media tools convert the first 10 seconds to 48 kHz mono 16-bit PCM WAV, matching the soundboard UI's duration limit; the host normalizes the image. Existing names are kept even if local files change, and progress reports **names matched**. The builder saves the exact upload request across uncertain retries. Fix a rejected file and sync again; confirmed uploads are skipped. Soundbite sync requires a host supporting community soundbites and bot community access.

```json
{
  "categories": {
    "General": {
      "permissions": [{"role": "Members", "allow": ["viewChannels"], "deny": []}],
      "channels": {
        "Chat": {
          "mentionColor": "#aabbcc",
          "permissions": [{"role": "Members", "allow": ["sendMessages"], "deny": []}]
        }
      }
    }
  }
}
```

Permission targets use an exact `role` name or a `memberId` containing the member's 64-character hexadecimal ID. `allow` and `deny` use [permission names](node_modules/@pulchra/standard-library/API.md#permission-names); the same permission cannot appear in both. An empty `permissions` array or omitted field preserves existing overrides. To remove one target's override, include that target with empty `allow` and `deny` arrays. Unlisted targets are preserved. The server applies category rules to every synced channel, including channels created later while Morsbot is offline. Editing a channel rule keeps the current rules as that channel's independent policy. **Sync with category** in the channel access editor replaces the channel rules with the category's current rules. Existing channels retain their permissions during the migration. An uncategorized channel uses its own rules.

**Sync all** applies configured roles and category rules before creating channels. The server applies the category rules inside each channel's creation transaction. A channel move keeps its permissions unless the administrator explicitly syncs it to the destination. When a rule removes Morsbot's access, subsequent operations follow that restriction. A partial sync reports where it stopped.

`mentionColor` accepts `#RRGGBB`; blank or omitted values preserve the existing color. Other blank channel settings retain their existing values as before.

The `community` object accepts `name`, `description`, `imageURL`, `backgroundImageURL`, and `themeColor` (a six-digit hex color, such as `#ea3434`). Theme syncing requires a theme-enabled native host (bundled with SDK 0.1.112). **Sync community** and **Sync all** apply nonblank fields through the native community-branding API. Blank or omitted fields preserve the existing value. The bot needs **Manage community profile** permission and community API access. Image paths are local files relative to `setup.json` (absolute paths also work): icons are limited to 2 MiB and backgrounds to 8 MiB; Pulchra converts them to still WebP. Names allow 128 characters and descriptions 2048, without control characters. The card compares current text and records confirmed image source hashes. A change to branding outside the builder invalidates the image comparison, so the next sync may reupload configured images. Revision conflicts stop the write; click Sync again to read the latest state.

```json
{
  "emojis": [
    {"name": "catwave", "imageURL": "./images/catwave.gif"}
  ]
}
```

Names use 1?32 ASCII letters, digits or underscores. `imageURL` is a local file path, absolute or relative to setup.json. Each image must be nonempty and at most 2 MiB. Host **0.1.113-r3** normalizes supported images to PNG/APNG and preserves GIF animation; see the [native contract](node_modules/@pulchra/standard-library/API.md#native-bot-community-emojis) for dimensions, frame limits and authorization.

Upload requests are saved before sending under `.morsbot/modules/community-builder/emojis/`. An interrupted upload resumes with the same name, original bytes and operation ID, even after a bot restart or source-file edit. Keep these checkpoints for safe retries. Invalid images rejected by the host can be corrected and retried. Batches stop before the interaction expires; click **Sync emojis** again to continue. Earlier successful uploads remain committed.

Verification: `node scripts/build.mjs`, `node --test test/community-emojis.test.mjs test/community-builder.test.mjs`. These test the production Morsbot handlers and HTTP client with a simulated host, using the installed library package. The protocol release separately [verified all eleven configured GIFs with real disposable peers](node_modules/@pulchra/standard-library/API.md#native-emoji-verification); a live click in your community is still required to verify the combined deployment.

### Moderation configuration

The optional `moderation` section in `modules/community-builder/setup.json` defines report types and reusable punishment presets. **Sync moderation** and **Sync all** publish these definitions using the native moderation API. Sync never applies punishments. The bot needs Manage offences and Manage punishment defaults; channel-scoped presets also need access to that channel. Both host and desktop must be version 0.1.119 or newer.

Opening `/community` reads these definitions to show sync progress. A `/native/moderation` 403 means the host denied that check. For an existing installation, enable **Manage offences** and **Manage punishment defaults** under **API & Bots → morsbot → Edit**, save, and reopen `/community`. The bot requests both permissions on new admission; restarting does not expand existing grants.

Definitions match by exact name. Presets sync before report types, and report links follow the latest enabled preset version. Unlisted definitions are kept. Omitted descriptions, guidance, enabled flags and report preset links preserve existing values; new definitions default to disabled and empty text. Explicit empty text clears it, and `defaultPunishment: null` clears a link. Interrupted saves retain their exact requests under `.morsbot/modules/community-builder/emojis/` for recovery on the next sync.

The supplied examples are disabled. The API rejects **new links to disabled presets**, even for disabled report types: enable the referenced preset or set `defaultPunishment` to `null` before syncing that report type. Sync does not temporarily enable a preset. Existing historical links remain when a preset is disabled. `hideContent` presets can only link to report types targeting posts or attachments.

- `reportTypes`: each entry has a unique `name`, optional `description` and `enabled`, and `targets` chosen from `member`, `post`, `attachment`, and `channel`. `defaultPunishment` is a preset name from this file, or `null` for no preset.
- `defaultPunishments`: each entry has a unique `name`, optional `description`, `enabled`, `publicReason`, `privateGuidance`, and an `action`. A report's preset reference describes the suggested action; it is not an automatic punishment rule.

| Action kind | Additional fields |
| --- | --- |
| `warning` | None |
| `restriction` | `deniedPermissions`: nonempty array of [permission names](node_modules/@pulchra/standard-library/API.md#permission-names); optional `durationSeconds` and `channel` |
| `channelBan` | `channel`: channel name; optional `durationSeconds` |
| `hideContent` | None |
| `requestSuspension` | None; requests governed suspension |
| `requestRemoval` | None; requests governed membership removal |

For timed actions, `durationSeconds` is an integer from 60 to 31,536,000; `null` or omission means no duration limit. For restrictions, `channel: null` or omission means the whole community; a channel name limits the scope. Channel bans require a nonblank channel name. The example timeout is 600 seconds (10 minutes). Report types reference presets by exact name; no native IDs, versions, or decimal permission masks are needed.

### Polls

Run `/poll` in any channel where the bot can view and send messages to open a private setup card. Enter a question, use **Add** to create 2–10 options, and set a duration in minutes, hours, or days (1 minute to 30 days). Only added options appear in the list; use **Remove** to delete one. The option input keeps its text after Add, so replace or clear it manually. All edits and form validation stay local in the private embed. Only **Start poll** submits the complete configuration to the bot, which validates it again before publishing. Private scripts require desktop/bot-host 0.1.111 or newer. Enable **Show live rankings** to display counts while voting, or leave it off to reveal rankings only when voting ends. **Allow vote changes** lets a member replace their existing vote. Both settings default to off.

Choose **Start poll** to post the voting card in that channel. The button shows a spinner and **Submitting** while waiting. After publication, the bot dismisses the private setup card. A permission error keeps the setup open with your entries intact. Dismissal requires desktop and bot-host versions supporting `dismiss_reply`. Each member gets one vote. At the deadline, voting stops and the bot posts a separate results card with ranked options, counts, and percentages. Tied options share a rank. Clicking an expired voting card refreshes it to the final results.

The voting card shows the end time at the top right, wrapping below long questions. Polls contain no accompanying placeholder text or total-vote footer. Only the creator sees **End poll**, which closes voting early and posts results immediately. The bot also verifies ownership when handling that action. The card then shows the final results and no longer accepts votes. Creator-only controls require desktop and host support for conditional visibility.

Polls and votes are saved under `.morsbot/modules/polls/`. Restarting resumes active timers and posts overdue results; results require the bot to be running and able to send embeds. Failed deliveries retry with the same operation ID to avoid duplicate posts.

### Welcome and goodbye notifications

Restart the bot, then run `/welcome_leave manage` in any permitted channel as a community administrator. Select a channel from the options supplied by Morsbot. The glass settings card has separate **Enabled / Disabled** buttons for **Welcome message** and **Leave message**. Each button saves its own state and the selected destination while preserving the other message setting. **Save** saves the destination while keeping both toggles unchanged. Each row has a **Preview** button that shows the actual message template privately, using your display name when available. Previews do not post notifications, change saved settings, or discard an unsaved channel selection. Options are populated immediately. The custom channel dropdown has a fixed search bar above scrollable channel results, with no paging controls or result counts. Channel names load with the card. Search and selection run locally without bot callbacks; up to 24 text results are shown at once, and typing narrows the full directory. Icons are omitted. Save rejects a changed directory rather than selecting a different channel. Selecting an option closes the dropdown without saving; use Save or a notification toggle to save the destination. The bot caches its channel directory for 30 seconds and refreshes it on channel changes. Each enabled message type posts embeds in that channel; ordinary member updates do not. The bot needs **View members** and **View roles**, plus **View channels**, **Send messages**, and **Share media** in the destination and management channels. Existing bots receive grants through **API & Bots**.

Both message types start disabled. Existing saved settings carry over to both toggles. Settings are saved per community under `.morsbot/modules/welcome-leave/` and survive restarts. `/welcome_leave manage` opens one private settings card. Toggle and Save buttons invoke `welcome_leave.save` and update that card with saved state or validation feedback. Preview buttons invoke `welcome_leave.preview` and send a separate, dismissible private reply visible only to the person who clicked. They show a loading spinner while waiting and preserve the settings card and unsaved channel selection. Save is not a slash command and creates no additional reply. Only administrators can operate the controls; automatic welcome and goodbye notices remain public in the selected notification channel.

Notices use a neutral glass card with the community banner, community icon and member avatar. Names use the native `<member-name>` display in both previews and automatic notices. An orbit pattern and member initials keep the layout usable without images. Preview and automatic notices send only the embed, with no accompanying text or invisible placeholder. Private previews and native names require Pulchra desktop and bot host 0.1.123 or newer. 

Welcome notices show “You’re the 3rd member of the community” using the current active member total (including active bot accounts) when the notice is sent. Preview uses that same current total. This is not a permanent historical join number; the line is omitted if the member directory is unavailable. Goodbye notices do not show a member number.

Goodbye notices show time spent in the community in calendar years, months, days, hours, minutes and seconds, omitting zero units. This uses the latest accepted admission record’s proposal timestamp and the time the bot handles the departure; the API does not supply an exact departure timestamp. Rejoining uses the latest admission record. Missing, inaccessible or future admission dates omit the duration. Leave previews use the invoking member’s admission record and the current time.

Use the current Pulchra desktop release for generic embed events and option updates. Native host **0.1.186** is bundled in `node_modules/@pulchra/standard-library/bin/`. Restart Morsbot to load it and remove the old Save command from its catalog, then open a fresh card with `/welcome_leave manage`. Pending interactions and private cards survive lock/unlock within the same desktop session; a full app restart does not restore these temporary rows.

Events received while disabled or while the bot is offline are not backfilled. Member names come from the verified native member profile; an unavailable name is shown as the member ID.

Selecting a destination requires a compatible native host supporting `PostRequest.channel_id`; older hosts reject selected-channel sends.

Commands declare their needed actions through `@Actions`. Before running a command, the library checks the bot's current effective channel permissions. The welcome/leave command checks embed and private-reply permissions before opening its settings. A missing permission skips the command and attempts a private explanation. A later HTTP 403 ends that handler, logs the denial and allows other commands/messages to continue. Optional community event feeds denied access pause; restart after restoring those permissions. Credential renewal failure or losing the main message feed stops that community's event loop; other connected communities continue.

### Games

Run `/games` to open Tic-tac-toe, Connect 4, Dots & Boxes, Chess, Checkers, Battleship, Sudoku, 2048, Filler, Wordle, and Quoridor. Wordle offers **4 / 5 / 6** letter lengths; opponent games offer **1p** and **2p**.

Sudoku and 2048 start directly from their game cards and have no opponent buttons. Wordle starts from its **4 / 5 / 6** length buttons. Other games start from **1p** against Morsbot or **2p** with another player. Single player keeps the board private; two players posts a public lobby in the current channel. The first different community member to click **Join game** becomes the opponent. The creator goes first, spectators cannot move, and finished boards disable their move controls. Player panels show member names and profile pictures. Start another match with `/games`.

Wordle chooses a random word for each round and gives you six guesses. Click the active row, type into its boxes, and press **Guess**. Unused alphabet letters are light; eliminated letters are dark and crossed out. Green letters are in the right spot, yellow letters belong elsewhere, and gray letters have no remaining match. Invalid words do not spend a guess. Answers come from a curated subset of the broader offline ENABLE guess dictionary; see [word-list sources and maintenance](modules/games/wordle/WORD-LISTS.md). Open **/games** and select a word length to start another round. Games are private, have no daily limit, and survive bot restarts.

Quoridor uses a 9×9 board with ten walls per player. Choose **1p** for a private game against Morsbot or **2p** to post a lobby. The creator moves first, starting at the bottom; reach any square on the opposite edge to win. Goal rows match each player’s color. Use **Move** and a highlighted square, or choose **Horizontal / Vertical** and move the cursor over the board to preview the nearest wall position. Click to place it; unavailable positions show a gray preview and cannot be clicked. Keyboard focus also previews each available position. Placed walls retain their owner’s color across restarts. Choosing a tool does not spend a turn. Walls cannot overlap, cross, or cut off either player's last route. Adjacent pawns can jump; sideways jumps are allowed when a wall or board edge prevents a straight jump. Progress survives bot restarts. Movement and wall rules follow [Gigamic's Quoridor rules](https://export.gigamic.com/wp-content/uploads/2021/01/INS-RULES-QUORIDOR_10-2016.pdf); the creator starts first to match the other games here. The bot compares routes and uses walls to delay its opponent.

Match state is saved under `.morsbot/modules/games/` and survives bot restarts. Private cards still depend on Pulchra's desktop session; a full desktop restart can remove them. Duplicate/retried callbacks do not replay moves or publish another lobby. Native permissions still govern who can see and interact with a public card.

Connect 4 keeps its blue board. The creator plays Red; Morsbot or the joining player plays Yellow. Click a numbered column to drop a disc into its lowest empty space. Four matching discs horizontally, vertically or diagonally win; a full board without a winner is a draw. Full columns and finished boards disable their controls. Morsbot searches four moves ahead when choosing its reply.

Chess and Checkers use glass board squares. Select a piece, then a highlighted destination; the move and next player's highlight appear immediately while the reply is pending. Chess includes legal king safety, castling, en passant, and a choice of queen, rook, bishop or knight when promoting. Checkmate ends the match; stalemate, insufficient material, threefold repetition and the fifty-move rule automatically draw. Morsbot uses a basic two-ply material search.

Checkers uses American rules: Red starts, men move and capture diagonally forward, and kings move and capture in either direction. Captures are mandatory; continue jumping with the same piece while another capture is available. Crowning ends that turn. A player with no legal moves loses. Three repeated positions or 80 consecutive plies without a capture or man move draw. Morsbot uses a basic three-step search.

Battleship uses a 10×10 ocean and five ships of lengths 5, 4, 3, 3 and 2. Select any ship from the fleet panel; its blocks show its length. Hover or keyboard-focus a starting cell to preview the whole ship: green fits, red does not. **Horizontal / Vertical** rotates the placement preview. Click to place, then select the ship again (in the fleet panel or on the board) to move it. **Remove ship** removes only the selected ship. **Ready** locks all five completed placements. The fleet panel sits beside the board on wide cards and becomes a horizontal strip on narrow cards. In **1p**, you place your fleet and Morsbot randomly places its own. **My fleet** shows your ships and incoming attacks; **Target opponent** returns to firing.

In **2p**, the creator places ships on the original private card. The opponent clicks **Join game / Place ships** on the public invitation, then **Open private board** to place their own fleet. Both players press **Ready**, then **Refresh / Start battle** on the shared card. Players alternate one shot each, including after a hit; the grid shows the current player's shots at the opponent. A dot marks a miss, a cross marks a hit, and outlined crosses mark a sunk ship. A pending shot appears immediately while its result is resolved. Sink all five ships to win. Unhit ships remain hidden from public cards and from Morsbot's targeting algorithm. The public **My private fleet** command opens each participant's own fleet; **Refresh** on that private card shows new incoming attacks. The buttons identify the game from the clicked card; `/games` has no arguments. Private boards remain bound to the command reply's recipient and source identity. The game follows the standard single-shot variant of [Hasbro's Battleship rules](https://instructions.hasbro.com/en-us/instruction/Battleship-Classic-Board-Game-Strategy-Game).

Sudoku generates a fresh puzzle with a single solution and at least 40 fixed clues. Select an editable square, then use the 1–9 number pad; **× / Erase** clears it. Conflicting numbers in a row, column or 3×3 box are highlighted. Fill the grid without conflicts to solve it. **New puzzle** replaces the current puzzle. Clues cannot be edited.

2048 uses the four arrow buttons to slide all tiles. Matching tiles merge once per move and add their new value to the score. A valid move adds one random tile (90% 2, 10% 4); directions that cannot move anything are disabled. Reach 2048 to win, then optionally **Keep playing**. The game ends when no moves remain. **New game** resets the board and score. These rules match the [original 2048 game](https://github.com/gabrielecirulli/2048/blob/master/js/game_manager.js). Both solo games save progress across bot restarts and preview valid input immediately while the callback is pending. Only the owner of the private card can play it.

### Events and permissions

Message events drive Stats, Levels, Daily Streaks, and Morsreply. Added reactions feed Stats, Levels, Daily Streaks, and Starboard; removed reactions update Starboard. These features can award XP, update streaks, post starboard messages, or send AI replies when configured. Message edits, message deletions, pins, and unpins only log activity.

The bot also logs category/channel creation, updates and deletion through `onChannelChange`, and role creation, updates, deletion, reordering and assignment changes through `onRoleChange`. Each log contains the native event type and affected ID when available. For example: `category.created <id>` or `role.updated <id>`. Events do not contain full before/after details. The bot needs role-directory read permission; role-assignment notifications additionally depend on member-directory permission. Category/channel events follow visibility permissions. Restart with `npm start` to activate the subscriptions.

`onMemberChange` logs `member.joined`, `member.left` and `member.updated` with the member ID. These require member-directory permission and describe community membership, not online/offline presence. Joins and leaves send notices to the configured channel when notifications are enabled.

Give members **Use bot commands** plus channel view/post access. Give the bot channel view/post access, **Share media**, and **View members** and **View roles** for welcome/goodbye notices. Use the command picker: ordinary slash text does not invoke a command. Restart a running bot to load these changes and the necessary community API scope. See the [library API guide](node_modules/@pulchra/standard-library/API.md#bot-api) for methods, hooks and protocol limits.


### Clean Streaks

Administrators use `/clean_streaks` to enable the module, choose an announcement channel, toggle loss and milestone announcements, set the milestone interval in days (7 by default), and privately preview both announcement embeds. Settings start disabled; loss announcements start off. No channel is required when both announcement types are off.

Members use `/clean_streaks manage` to create up to 20 named streaks, delete them, restart a failed run, and switch each streak between public and private. The management pane is private and shows 10 streaks per page. New streaks default to private. Restart and delete show a confirmation pane. Optional backdating accepts `YYYY-MM-DD` from 1970 onward, interpreted as midnight UTC; leaving it blank starts now. The management pane shows calendar years and months, then days, hours and minutes, plus the start date and time in UTC. Durations update when the pane opens or a control is used. The Public switch saves immediately: on is public, off is private. Milestone intervals still count full 24-hour days.

Public streaks may announce the member, streak name and duration. Private streaks never announce. Making a streak private or deleting it cancels pending announcements; messages already posted remain. Settings and streaks persist per community in `.morsbot/modules/clean-streak/`. The bot checks announcements on startup and every 30 seconds, with persisted operation IDs for retries. After downtime it announces only the latest reached milestone per streak. Backdating, making a streak public, re-enabling announcements, and changing the interval do not announce historical milestones.

Disabling the module stops announcements. Members can still create, backdate, restart, delete and change the privacy of their streaks. Elapsed time continues to count from the saved start date. Losses while disabled are not queued for later announcement.

### Morsreply

Morsreply generates text-only replies with [Eximius Persona 5B Q5_K_M](https://huggingface.co/QuantFactory/Eximius_Persona_5B-GGUF) through local llama.cpp. Run `npm start` to start both the model server and Morsbot; Ctrl+C or `/morsbot kill` stops both. The launcher uses `AI/llama-server.exe`, `AI/models/Eximius_Persona_5B.Q5_K_M.gguf`, and your Intel GPU (`SYCL0`). It listens on `127.0.0.1:8080`, with an 8,192-token context and one generation slot. After changing the model or context size, fully stop Morsbot and run `npm start` again; `/morsbot restart` keeps the existing model server and its context size. For a model-only session, use `npm run start:morsreply-ai`; stop that session before running `npm start`, which needs to own its model process.

Download [`Eximius_Persona_5B.Q5_K_M.gguf`](https://huggingface.co/QuantFactory/Eximius_Persona_5B-GGUF/blob/main/Eximius_Persona_5B.Q5_K_M.gguf) into `AI/models/`. This model accepts text only; no vision projector is used. llama.cpp uses the model's embedded Llama 3 chat template. To launch the same local server directly from the repository root in PowerShell:

```powershell
.\AI\llama-server.exe --model .\AI\models\Eximius_Persona_5B.Q5_K_M.gguf --alias morsreply --device SYCL0 --n-gpu-layers 99 --ctx-size 8192 --no-context-shift --parallel 1 --host 127.0.0.1 --port 8080
```

Run `/morsreply manage` as a community administrator. The private panel has an **Enabled / Disabled** toggle. Changes save immediately for that community and survive restarts. Existing enabled settings are preserved; new communities start disabled. Canned response lists are no longer used.

When enabled, mentioning Morsbot's account or replying to one of its messages sends the message to the local model. Choose Morsbot from Pulchra's mention picker; plain `@morsbot` text is not an account mention. Morsbot ignores itself and other bot accounts. Responses are linked replies in the originating channel. While preparing a new AI reply, Morsbot shows typing in that channel, refreshes it about every two seconds, and explicitly clears it on completion, timeout, or error. Cached reply replays do not restart typing. Typing API failures are logged without suppressing the reply; native typing expires after five seconds without refresh. Context includes the reply chain in conversation order and up to 12 surrounding messages preceding the request, with speaker names. Only messages from the same channel are included; quoted background messages are labeled as context. The bot can summarize that discussion when explicitly asked.

History lookup follows up to 40 ancestors across at most five pages of 100 posts. Missing or deleted messages are omitted. Before generating, Morsreply reads the server's context capacity and uses llama.cpp's chat template and tokenizer to measure the complete prompt. Replies default to one or two short sentences, with longer answers allowed when requested or needed. It reserves 1,024 tokens for the reply plus a 64-token margin. The generation timeout is five minutes to allow longer replies and large prompts on the local GPU. If necessary, it removes older surrounding messages first, then older thread turns. An oversized current message is shortened with a visible truncation marker in the model input. The full system prompt is always retained; if that alone leaves insufficient room, generation is skipped with an error in the log. The launcher disables server context shifting as an additional safeguard.

Edit `modules/morsreply/ai.json` to change the model alias, API base URL, personality (`systemPrompt`), or timeout. Configuration is read for each new generation. The integration uses llama.cpp's [chat completions API](https://github.com/ggml-org/llama.cpp/tree/master/tools/server#post-v1chatcompletions-openai-compatible-chat-completions-api), plus its `/props`, `/apply-template`, and `/tokenize` endpoints for context budgeting. If generation fails or times out, Morsbot logs the error and skips the reply so later events can continue. Generated replies are saved under `.morsbot/modules/morsreply/replies/` before sending, preserving the platform's duplicate protection on retries and restarts.

Desktop logs use schema-versioned JSON records from the native host, protocol,
SDK, and bot modules. Records carry epoch-second timestamps, explicit levels,
sources, community IDs, and an extensible `fields` object. The Logs table shows
readable times; hover an output cell to inspect its complete redacted record.

CSV exports include **Morsbot version** and **Calling user ID** without adding
table columns. New desktop records store the running app's packaged version in
`morsbotVersion`; reopening or upgrading preserves the version recorded at the
time. Slash-command start, completion, and nested module logs carry the caller's
authenticated `userId`. Background entries and older records without this
metadata export blank cells; historical identity or version is not guessed.

The Queue depth and Queue wait time charts use shared SDK dispatcher telemetry.
Depth counts received slash commands waiting to start across connected communities,
excluding running commands and upstream requests. Its headline is the current
count; its graph shows each 15-minute interval's peak. Queue wait shows the mean
receipt-to-start time (excluding execution), with a 24-hour mean headline and
15-minute means on the graph. History persists for the rolling day; missing data
is shown as a gap, and a restart never restores an old live queue count.
These metrics require the SDK release containing `sdk.command_queue` telemetry;
older SDKs display unavailable metrics rather than an assumed zero.

The Overview's Queued commands table shows community, command, original Requested
time, and a live Expires in countdown. Requested time comes from the authenticated
protocol intent, preserved when another peer receives it; older records without
that metadata show a dash. Running commands leave the table. Expired waiting rows
show Expired until the dispatcher discards them. Disconnecting clears the live
table, and queued rows are never restored from historical metrics on restart.


Log attribution uses `source` for the emitting subsystem, `module` for the owning
bot feature (for example `music`), `command` for the full slash command path without
the leading slash (`music manage`), and `invocationId` for the command invocation.
Unassigned attribution is null (native background records may omit these fields).
`slashCommands(instance, {module: 'music'})` declares ownership locally; attribution
is not sent in the public command catalog. The command dispatcher scopes each
invocation independently, including asynchronous work and errors handled later.
`withLogContext({module, communityId}, () => work())` scopes background module entry
points and callbacks. Call-site options can explicitly override or clear context.
Never infer module or command identity from message text. Uncorrelated native logs
remain unassigned. The desktop Module and Command columns support sorting and
substring filtering; hover Output for the full record including invocation ID.
