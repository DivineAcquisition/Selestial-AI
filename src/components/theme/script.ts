/**
 * Shared by the root layout (a server component) and the theme preference (a client component). The script runs in
 * <head>, before anything is painted, so a dark choice never flashes white on a full page load of the workspace. The
 * page streams in pieces, so a script further down could run after the first frame. It only acts on /app pages
 * and HQ (/sales, /releases): the public site, the sign-in desk and the cleaner and staff portals keep their own look. preferences.test.tsx keeps it
 * in step with parseTheme and resolveDark.
 */
export const THEME_KEY = "selestial.theme.v1";
export const DARK_QUERY = "(prefers-color-scheme: dark)";
/** Marks a `.dark` class the theme preference set, so it never removes one something else put there. */
export const THEME_OWNED = "data-theme-set";

export const THEME_SCRIPT = `(function(){try{var p=location.pathname;if(!/^\\/(app|sales|releases)(\\/|$)/.test(p))return;var v=localStorage.getItem(${JSON.stringify(THEME_KEY)});if(v==="dark"||(v==="system"&&window.matchMedia(${JSON.stringify(DARK_QUERY)}).matches)){var r=document.documentElement;r.classList.add("dark");r.setAttribute(${JSON.stringify(THEME_OWNED)},"")}}catch(e){}})()`;
