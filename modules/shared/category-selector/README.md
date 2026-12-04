# Shared category selector

`CategorySelectorEmbed` uses the channel selector's CSS and presentation rules so both controls stay visually consistent. Its category directory reads all pages of the native `channel_groups` query and returns raw category IDs.

- Import `CategorySelectorEmbed` in the parent embed's `imports` and include `categorySelectorPresentation` in its presentation rules.
- Bind `categoryId`, `directoryVersion`, `choice` and `categoryLabel`. `CategoryDirectory.data(client, savedId)` supplies the latter three and a standalone local script.
- The dropdown anchors beneath its own trigger and overlays the following controls without moving them, using the same positioning as the channel selector.
- On Save, invalidate the directory, call `directory.resolve(client, context.options)`, and verify the destination still exists. Typed searches and selections remain local until Save. Renamed, deleted or reordered categories reject stale selections.
- Invalidate on channel/category changes. Directory reads also expire after 30 seconds.

The control uses `category-*` element IDs and `category_*` draft fields, so it can share a card with the channel selector. When both are present, combine their scripts at the root as shown in `modules/trials/settings.script.ts`: initialize both on mount, then route category events to the category script. Keep the combined mount below the 32-patch limit. Pass the same result limit to `categoryPickerScript(names, limit)` and the component's `categoryOptions` array. Trials uses four results per picker; users can search the entire directory.
