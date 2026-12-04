# Shared embed button

Use `ButtonEmbed` for standard embed actions. It uses Starboard's spacing, rounded
border and purple colors. `variant` is `secondary` (default), `primary`, or `danger`.
Use `size="small"` for compact secondary controls; other buttons keep their default size.

1. Add `ButtonEmbed` to the parent component's `imports`.
2. Spread `buttonKeyframes` into the root presentation keyframes and
   `buttonPresentation` into its rules. Native embeds support presentation only
   at the root.
3. Pass the visible label and the existing callback:

```html
<embed-button id="preview" label="Preview" [action]="previewAction" />
<embed-button id="save" label="Save" variant="primary"
  [events]="{click: saveAction}" [actionArgs]="{step: 'save'}" />
```

`action` uses native pending handling and shows a spinner until its response
settles. `events` preserves ordinary event callbacks. Omit both for a button
handled by the embed's local script. IDs and arguments reach the native button
directly; there is no wrapper element.

Use `ariaLabel` when the accessible label needs more context. `disabled` disables
a control without a loading spinner. `visibleWhen` supports member-only actions,
such as ending a poll. Keep surrounding layout in the parent component.
