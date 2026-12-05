// WCAG 2.x contrast requirements for theme colour tokens, shared by scripts/contrast.mjs and the
// eui CLI (cli/). Each entry is [foreground, background, minimum ratio], naming --eui-color-* tokens.
export const CONTRAST_PAIRS = [
  ['text', 'background', 4.5], ['text', 'surface', 4.5],
  ['text-secondary', 'surface', 4.5], ['text-secondary', 'background', 4.5],
  ['text-secondary', 'surface-hover', 4.5],
  ['on-primary', 'primary', 4.5], ['on-primary', 'primary-hover', 4.5],
  ['link', 'surface', 4.5], ['primary', 'surface-selected', 3],
  ['success-text', 'surface', 4.5], ['warning-text', 'surface', 4.5], ['error-text', 'surface', 4.5],
  ['info-text', 'surface', 4.5], ['neutral-text', 'surface', 4.5],
  ['success-text', 'success-subtle', 4.5], ['warning-text', 'warning-subtle', 4.5],
  ['error-text', 'error-subtle', 4.5], ['info-text', 'info-subtle', 4.5], ['neutral-text', 'neutral-subtle', 4.5],
  ['text', 'success-subtle', 4.5], ['text', 'warning-subtle', 4.5], ['text', 'error-subtle', 4.5], ['text', 'info-subtle', 4.5],
  ['on-success', 'success', 4.5], ['on-warning', 'warning', 4.5], ['on-error', 'error', 4.5],
  ['border-strong', 'surface', 3], ['focus', 'surface', 3], ['focus', 'background', 3],
  ['on-tooltip', 'tooltip', 4.5], ['text', 'surface-selected', 4.5], ['text', 'surface-alt', 4.5],
  ['primary', 'surface', 4.5], ['selected-text', 'surface-selected', 4.5], ['selected-text', 'primary-subtle', 4.5], ['selected-text', 'surface', 4.5], ['icon', 'surface', 3], ['text-placeholder', 'surface', 4.5],
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => [`accent-${n}`, 'surface', 3]),
  // Button text in every state (see Button.module.css): secondary and tertiary buttons sit on the
  // page background as well as on surfaces; hover, active, pressed and expanded use selected-text.
  ['primary', 'background', 4.5],
  ['selected-text', 'primary-subtle-hover', 4.5], ['selected-text', 'surface-hover', 4.5], ['selected-text', 'surface-active', 4.5],
  ['on-primary', 'primary-active', 4.5], ['on-error', 'error-hover', 4.5],
  ['text', 'surface-hover', 4.5], ['text', 'surface-active', 4.5],
];
