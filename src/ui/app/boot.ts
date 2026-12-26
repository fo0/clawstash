/**
 * Which GUI and which ground colour, decided before the first paint.
 *
 * `bootScript` stands in `<head>`: it puts `t-light` or `t-sys` on `<html>`
 * (dark has no class, see `theme.css`), so light never flashes dark. No imports
 * here: the server renders it, and the old GUI loads this file too.
 */
export type Ui = 'old' | 'new';

const UI_KEY = 'clawstash_ui';
export const THEME_KEY = 'clawstash_theme';

/** What stands behind the page until a style sheet is there. */
export const GROUND = { old: '#0d1117', dark: '#181715', light: '#e9e7e2' } as const;

/** `?ui=` wins and is remembered for this tab; without both it is the old GUI. */
export function chosenUi(): Ui {
  const asked = new URLSearchParams(location.search).get('ui');
  const valid = asked === 'new' || asked === 'old';
  try {
    if (valid) sessionStorage.setItem(UI_KEY, asked);
    return sessionStorage.getItem(UI_KEY) === 'new' ? 'new' : 'old';
  } catch {
    // No storage: the address alone decides.
    return asked === 'new' ? 'new' : 'old';
  }
}

/** What `popstate` is called for the new GUI, see `nav.ts`. */
export const POP = 'clawstash-pop';

/**
 * The same decision once more, as a script for `layout.tsx`. For the new GUI it
 * also takes Back and Forward before the router of Next.js, which listens to
 * the same event and would be called first.
 */
export const bootScript = `(function(){
var g=${JSON.stringify(GROUND)},h=document.documentElement,u,t;
try{u=(location.search.match(/[?&]ui=(new|old)(&|$)/)||[])[1]||sessionStorage.getItem('${UI_KEY}');t=localStorage.getItem('${THEME_KEY}')}catch(e){}
var n=u==='new',l=n&&(t==='light'||(t!=='dark'&&matchMedia('(prefers-color-scheme:light)').matches));
if(n&&t!=='dark')h.classList.add(t==='light'?'t-light':'t-sys');
h.style.colorScheme=l?'light':'dark';h.style.background=n?g[l?'light':'dark']:g.old;
if(n)addEventListener('popstate',function(e){e.stopImmediatePropagation();dispatchEvent(new Event('${POP}'))},true);
})()`;
