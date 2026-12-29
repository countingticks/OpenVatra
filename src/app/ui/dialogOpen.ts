/**
 * Whether a dialog covers the app, so the keys leave what is behind it alone. It asks the page, not the event's
 * target: the focus can be on `<body>` with the dialog still open. A popover has `role="dialog"` too but not this
 * slot, and a dialog that is fading out has lost `data-open`.
 */
export function dialogOpen(): boolean {
  return document.querySelector('[data-slot="dialog-content"][data-open]') !== null
}
