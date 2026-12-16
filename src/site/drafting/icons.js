const svg = (paths, size = 14) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="--size:${size}px" aria-hidden="true">${paths}</svg>`;
export const ICONS = {
  map: svg('<path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3z"/><path d="M9 3v15M15 6v15"/>'),
  close: svg('<path d="m6 6 12 12M18 6 6 18"/>'),
};
