# Shared user selector

Searchable user picker using the same styling and local interaction pattern as
the shared channel selector. Search ignores case and an optional leading @.

- Import `UserSelectorEmbed` in the parent embed's `imports`.
- Bind `userId`, `directoryVersion`, `choice` and `userLabel`. Optional
  inputs include `label`, `query`, `resultText` and `userOptions`.
- Bind `script` on the parent root and add `userSelectorPresentation` to
  its presentation rules (include `keyframes: {}` if there are no animations).
  Initialize the script with `userPickerScript([])`.
- Create a `UserDirectory` in the consuming module. Spread
  `await directory.data(client, savedId)` into the render data and supply
  `userId: savedId` separately.
- On Save, call `await directory.resolve(client, context.options)` to get the
  selected ID. Report selection errors and check the permissions required by
  your feature before taking action.
- Call `directory.invalidate(client)` when members change.
  The per-community cache also expires after 30 seconds.

The directory reads all pages of active members from native `list_members`,
using their display names. Inactive members are excluded.
Names are sanitized and limited to 120 UTF-8 bytes. Selection uses an index
bound to a directory hash, so renamed, deleted or reordered entries cannot
silently redirect a saved selection after the directory refreshes.

Place the selector first in a relatively positioned container with room below
for its popup, as shown in `../selector-preview.embed.html`. Use one selector
per card: channel, role and user selectors share fixed hidden fields and result
button IDs. Typing and selecting do not submit callbacks. Results are limited
to 24 visible buttons; typing narrows the full directory. The complete name list
must fit the embed's script and reply size limits, as with the channel selector.

The selector fixture is exercised by `npm run test:selectors`.
