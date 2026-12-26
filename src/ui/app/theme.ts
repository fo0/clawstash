import { THEME_KEY } from './boot';
import { setting } from './setting';

/**
 * The choices of this browser: colours and what the start shows. A screen needs
 * neither: it uses the `--t-*` and `--in-*` tokens and goes to `/`.
 *
 *     const theme = themeSetting.use();   themeSetting.set('dark');
 */
export type Theme = 'system' | 'dark' | 'light';
export type StartView = 'map' | 'table';

export const themeSetting = setting<Theme>(THEME_KEY, ['system', 'dark', 'light']);
export const startSetting = setting<StartView>('clawstash_start', ['map', 'table']);

/** Puts the theme on `<html>` and hands the ground over to `theme.css`. */
export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  root.classList.toggle('t-light', theme === 'light');
  root.classList.toggle('t-sys', theme === 'system');
  root.style.removeProperty('background');
  root.style.removeProperty('color-scheme');
}
