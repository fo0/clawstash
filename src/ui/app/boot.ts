/**
 * The ground colour, decided before the first paint.
 *
 * `bootScript` stands in `<head>`: it puts `t-light` or `t-sys` on `<html>`
 * (dark has no class, see `theme.css`), so light never flashes dark. No imports
 * here: the server renders it.
 */
export const THEME_KEY = 'clawstash_theme';

/** What stands behind the page until a style sheet is there. */
export const GROUND = { dark: '#181715', light: '#e9e7e2' } as const;

/** What `popstate` is called for the GUI, see `nav.ts`. */
export const POP = 'clawstash-pop';

/**
 * The script for `layout.tsx`. It also takes Back and Forward before the router
 * of Next.js, which listens to the same event and would be called first.
 */
export const bootScript = `(function(){
var h=document.documentElement,t;
try{t=localStorage.getItem('${THEME_KEY}')}catch(e){}
var l=t==='light'||(t!=='dark'&&matchMedia('(prefers-color-scheme:light)').matches);
if(t!=='dark')h.classList.add(t==='light'?'t-light':'t-sys');
h.style.colorScheme=l?'light':'dark';h.style.background=l?'${GROUND.light}':'${GROUND.dark}';
addEventListener('popstate',function(e){e.stopImmediatePropagation();dispatchEvent(new Event('${POP}'))},true);
})()`;
