/** The two colours we are choosing between. Gold is what everyone sees until they switch. */
export const LOOKS = [
  { id: 'gold', name: 'Gold', dot: '#e6bd5f' },
  { id: 'wave', name: 'Logo blue', dot: '#6ed4ea' },
] as const;
export type Look = (typeof LOOKS)[number]['id'];

export const LOOK_KEY = 'visiowave.look';

export const isLook = (value: unknown): value is Look => LOOKS.some((look) => look.id === value);

/**
 * Runs in <head> before anything is drawn, so a page never flashes the other colour.
 * A link ending in ?look=wave (or gold) picks it too, for sharing.
 */
export const LOOK_SCRIPT = `try{var k=${JSON.stringify(LOOK_KEY)},l=${JSON.stringify(LOOKS.map((look) => look.id))},q=new URLSearchParams(location.search).get("look");if(l.indexOf(q)>-1)localStorage.setItem(k,q);var s=l.indexOf(q)>-1?q:localStorage.getItem(k);if(l.indexOf(s)>-1)document.documentElement.dataset.look=s}catch(e){}`;
