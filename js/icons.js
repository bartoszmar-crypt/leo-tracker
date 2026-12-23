// Outline icons (drawn here, no icon font or download). Always next to a text label; hidden from screen readers.
const P = {
  today: '<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/>',
  history: '<circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/>',
  growth: '<path d="M4 19h16M5 15l4-4 4 3 6-7"/>',
  medical: '<path d="M6 4v5a4 4 0 008 0V4"/><path d="M10 13v1a5 5 0 0010 0v-1"/><circle cx="20" cy="11" r="2"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/>',
  feed: '<path d="M10 3h4M9 6h6l1 3v10a2 2 0 01-2 2h-4a2 2 0 01-2-2V9z"/><path d="M8 13h8"/>',
  sleep: '<path d="M19 14.5A7.5 7.5 0 019.5 5a7.5 7.5 0 109.5 9.5z"/>',
  diaper: '<path d="M3 7h18v3a9 9 0 01-18 0z"/><path d="M8 7.5v2M16 7.5v2"/>',
  spit: '<path d="M12 3.5s6 6.3 6 10.5a6 6 0 01-12 0c0-4.2 6-10.5 6-10.5z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  calendar: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  swap: '<path d="M7 7h12l-3-3M17 17H5l3 3"/>',
  pill: '<rect x="3.5" y="8.5" width="17" height="7" rx="3.5" transform="rotate(-45 12 12)"/><path d="M9.5 9.5l5 5"/>',
  side: '<circle cx="12" cy="12" r="7"/><circle cx="9.5" cy="11" r=".6"/><circle cx="14.5" cy="11" r=".6"/><path d="M9.5 14.5a3.5 3.5 0 005 0"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  next: '<path d="M9 6l6 6-6 6"/>',
  prev: '<path d="M15 6l-6 6 6 6"/>',
  people: '<circle cx="9" cy="8" r="3"/><path d="M3.5 19a5.5 5.5 0 0111 0"/><circle cx="17" cy="9" r="2.3"/><path d="M15.5 14.2A4.5 4.5 0 0121 18.5"/>',
  bath: '<path d="M4 12h16v2a5 5 0 01-5 5H9a5 5 0 01-5-5z"/><path d="M6 12V6a2 2 0 014 0M7 19l-1 2M17 19l1 2"/>',
  walk: '<circle cx="13" cy="4.5" r="1.8"/><path d="M10 21l2-6 2.5 2.5V21M8 12l2.5-4.5 3 1 2 3.5h2.5M12.5 15l-1-5"/>',
  tummy: '<circle cx="7" cy="10" r="2.5"/><path d="M3 18h18M9.5 13.5l3-1.5h5a2 2 0 012 2v1H6.5"/>',
  airflow: '<path d="M3 8h11a2.5 2.5 0 10-2.5-2.5M3 12h15a2.5 2.5 0 11-2.5 2.5M3 16h8a2 2 0 11-2 2"/>',
  more: '<circle cx="6" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="18" cy="12" r="1.2"/>',
  shield: '<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/><path d="M9 12l2.2 2.2L15.5 10"/>',
  list: '<path d="M10 6h10M10 12h10M10 18h10"/><path d="M4 6l1.2 1.2L7.5 5M4 12l1.2 1.2L7.5 11M4 18l1.2 1.2L7.5 17"/>',
};
// Wee size tiles (1.15): 1, 2 or 3 small filled drops beside the diaper icon. Decorative only.
const DROP = '<path d="M12 3.5s6 6.3 6 10.5a6 6 0 01-12 0c0-4.2 6-10.5 6-10.5z"/>';
export const drops = n => `<span class="drops" aria-hidden="true">${Array.from({ length: n }, () => `<svg viewBox="0 0 24 24" focusable="false">${DROP}</svg>`).join('')}</span>`;
export const icon = (name, cls = '') => `<svg class="ico${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${P[name] || ''}</svg>`;
