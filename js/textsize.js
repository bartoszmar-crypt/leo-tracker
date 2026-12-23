// Follows the phone's own text size (iPhone: Settings, Display & Brightness, Text Size). All text in style.css is in rem,
// so it grows with it. Browsers without that setting keep 100% or their own text zoom.
export function applyTextSize() {
  const html = document.documentElement;
  if (globalThis.CSS && CSS.supports('font', '-apple-system-body')) {
    const p = document.createElement('span'); p.className = 'probe'; p.textContent = 'x';
    document.body.append(p);
    const px = parseFloat(getComputedStyle(p).fontSize); p.remove();
    if (px > 0) html.style.setProperty('--ts', String(Math.min(2, Math.max(1, px / 17)))); // 17 px = the standard setting
  }
  html.classList.toggle('big', bigText()); // fewer columns, see "Large text" in style.css
}
export const bigText = () => parseFloat(getComputedStyle(document.documentElement).fontSize) >= 20;
