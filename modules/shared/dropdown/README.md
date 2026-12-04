# Shared dropdown component

`modules/shared/dropdown/` provides `DropdownEmbed` (`<embed-dropdown>`) for arbitrary `{value, label}` options. It uses the same 32px trigger, arrow, dark popup, hover color, and rounded borders as the channel and role selectors. The leaderboard uses this component.

Build the configuration with `dropdown()` and pass it to the component:

```ts
import {DropdownEmbed} from './shared/dropdown/dropdown.embed.js';
import {dropdown, dropdownScript, dropdownPresentation} from './shared/dropdown/dropdown.js';

const priority = dropdown({
  id: 'priority-picker', name: 'priority', label: 'Priority',
  options: [{value: 'normal', label: 'Normal'}, {value: 'urgent', label: 'Urgent'}],
  value: 'normal',
});
```

Import `DropdownEmbed` in the host's `@EmbedComponent`, expose `priority` as an input, and render `<embed-dropdown [config]="priority" />`. Attach `dropdownScript(priority)` to the host card's `[script]` and add `dropdownPresentation(priority)` to its presentation rules. For multiple dropdowns, pass all configurations to both helpers, with unique IDs and field names. Opening one closes the others.

Selection updates the named field locally for a form's Save button. Set `action: {id: 'your.action', required_permissions: '0'}` to submit immediately after selecting; optional `actionArgs` carry constant arguments. Opening, closing, and searching stay local. Callback handlers must validate the submitted value against their allowed options.

Options use nonempty string values and labels up to 128 characters. Search turns on automatically above eight options, and shows eight matches at a time. Set `searchable: true` to enable it for shorter lists, `showLabel: false` for a compact toolbar, or `inFlow: true` when the host card is too short for an overlay. Supply an empty options array for the empty state. Build a new configuration and script when the data or selected value changes; the host's normal embed and script size limits apply.
