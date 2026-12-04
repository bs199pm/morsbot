# Shared channel selector

Used by welcome/leave and starboard. Keep the template, styles, result buttons,
search script and directory handling here when adding another settings embed.

- Import `ChannelSelectorEmbed` in the parent embed's `imports`.
- Bind its label, channel ID, directory version, choice and channel label, as in
  `modules/starboard/settings.embed.html`. Place it first inside a relatively
  positioned settings container so its popup overlays the following controls.
  For multiple pickers, `[anchorToTrigger]="true"` anchors a 180px overlay beneath
  this selector's own trigger, as used alongside the category selector in Trials.
  In scrolling forms such as Levels, `[inFlow]="true"` opens a 160px list directly
  beneath the trigger and lets the form scroll to reveal it.
- Bind `script` on the embed root and include `channelSelectorPresentation` in
  the root presentation rules. Initialize `script` with `channelPickerScript([])`.
- Create a `ChannelDirectory` in the module. Spread `await directory.data(client,
  savedChannelId)` into the render data; it supplies the script and selection.
- On Save, call `directory.resolve(client, context.options)`, report selection
  errors, and check the destination permissions needed by the feature.
- Invalidate the directory on channel changes. It also expires after 30 seconds.

For multiple selectors on one card, set a unique `prefix` (such as `exclude_`)
on each additional component. Pass all prefixes to `channelPickerScript(names,
['', 'exclude_'])` so the card shares one channel list and processes one picker
per event. Pass that prefix as the third argument to `directory.resolve` and
prefix the ID selectors in its presentation rules. `searchLabel` gives each
search field an accessible name. An empty prefix preserves the default IDs.
To reduce rendered results, pass a third `limit` argument to the script and
bind a `channelOptions` array of that length on each selector using it.

Typing and selecting do not submit callbacks. Save checks the directory version
so renamed, removed or reordered channels cannot redirect an unsaved choice.
