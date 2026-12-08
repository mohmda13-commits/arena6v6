// Tiny bilingual helper (Arabic first, English). Every UI module writes its strings inline: tr('عربي', 'English').
import type { Lang } from './game-api';

let cur: Lang = 'ar';
const subs = new Set<() => void>();

export const lang = () => cur;
export const isAr = () => cur === 'ar';
/** pick the string for the current language */
export const tr = (ar: string, en: string) => (cur === 'en' ? en : ar);
/** Arabic-Indic digits are not used: numbers stay Latin in both languages for readability in a fast HUD */
export function setLang(l: Lang) {
  if (l !== 'ar' && l !== 'en') l = 'ar';
  const changed = l !== cur;
  cur = l;
  document.documentElement.lang = l;
  document.documentElement.dir = l === 'ar' ? 'rtl' : 'ltr';
  const ui = document.getElementById('ui'); if (ui) ui.setAttribute('dir', l === 'ar' ? 'rtl' : 'ltr');
  if (changed) for (const f of subs) f();
}
export function onLang(fn: () => void) { subs.add(fn); return () => { subs.delete(fn); }; }
