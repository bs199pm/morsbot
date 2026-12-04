# Shared embed toggle

The same On/Off control used by starboard. It is a native checkbox with a visible
state label, sliding thumb, purple enabled state, keyboard focus and disabled state.

1. Import `ToggleEmbed` from `./toggle.embed.js` and add it to the parent
   `@EmbedComponent`'s `imports`.
2. Import `togglePresentation` from `./presentation.js` and spread it into the
   parent card's root presentation rules once. The embed API allows presentation
   rules only on the root; child controls cannot install their own stylesheet.
3. Bind the control in the parent's template:

```html
<embed-toggle id="notifications" name="notifications"
  label="Enable notifications" [checked]="notificationsEnabled" />
```

`id` identifies the control in scripts and updates. `name` is the boolean field
submitted with the card's actions. Give each toggle its own ID and field name;
field names use lowercase letters, digits and underscores. `label` is its
accessible name. Place visible explanatory text beside the control as needed.
`checked` defaults to false. Use `[disabled]="true"` to disable a control.

Multiple toggles can share a card without any ID-specific styling or local script.
Changing a toggle edits the local form; Save submits the boolean value. The parent
chooses the surrounding layout. See `modules/starboard/settings.embed.html` for
three instances, including a toggle with the visible label on its left.

## Save immediately

For an existing toggle that saves on each click, supply `action` and `actionArgs`:

```html
<embed-toggle id="enabled" label="Enable notifications" [checked]="enabled"
  [action]="saveAction" [actionArgs]="{enabled: !enabled}" />
```

This renders a button with the accessible `switch` role and `aria-checked` state.
It sends the same click callback as an ordinary action button; it adds no form
field and needs no `name`. The handler updates `checked` after a successful save,
so a rejected change keeps the last confirmed state. Space and Enter activate it.
Welcome/leave and Morsreply use this mode; polls and starboard use form fields.
