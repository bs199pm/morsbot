# Shared role selector

Searchable role picker using the same styling and local interaction pattern as
the shared channel selector. Search ignores case and an optional leading @.

- Import `RoleSelectorEmbed` in the parent embed's `imports`.
- Bind `roleId`, `directoryVersion`, `choice` and `roleLabel`. Optional
  inputs include `label`, `query`, `resultText` and `roleOptions`.
- Bind `script` on the parent root and add `roleSelectorPresentation` to
  its presentation rules (include `keyframes: {}` if there are no animations).
  Initialize the script with `rolePickerScript([])`.
- Create a `RoleDirectory` in the consuming module. Spread
  `await directory.data(client, savedId)` into the render data and supply
  `roleId: savedId` separately.
- On Save, call `await directory.resolve(client, context.options)` to get the
  selected ID. Report selection errors and check the permissions required by
  your feature before taking action.
- Call `directory.invalidate(client)` when roles change.
  The per-community cache also expires after 30 seconds.

The directory reads all roles returned by native `list_roles`. Selection does
not grant permission to assign or manage the role.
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
