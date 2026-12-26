/*
 * The place of the page around a question. While it is open, the styles stop the page behind from scrolling
 * (`html:has(dialog:modal)`). That takes its scrollbar away, so the page keeps that room free. When the scrollbar comes
 * back, some browsers have already left the page at another place, so the place is set again.
 */

/** Called just before the question opens. The returned function is for after it closes. */
export function keepPlace(): () => void {
  const root = document.documentElement;
  const top = window.scrollY;
  root.style.setProperty('--app-scrollbar-room', `${window.innerWidth - root.clientWidth}px`);
  return () => window.scrollTo({ top, behavior: 'instant' });
}
