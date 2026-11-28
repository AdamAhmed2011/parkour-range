// ============================================================================
// platform.ts — what kind of device are we running on?
//
// Android / iPhone / iPad / other touch screens get the on-screen touch
// controls and lighter graphics. A desktop gets keyboard + mouse. A game
// controller can be used on anything (see gamepad.ts).
// ============================================================================

export interface Platform {
  android: boolean;
  ios: boolean;
  /** A phone or tablet with a touch screen (shows the touch controls). */
  touch: boolean;
  /** Phones and tablets get lighter graphics. */
  mobile: boolean;
}

/** Work out the platform from the browser's user-agent text and touch support. */
export function detectPlatform(
  ua: string = navigator.userAgent,
  maxTouchPoints: number = navigator.maxTouchPoints ?? 0,
  coarsePointer: boolean = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches,
): Platform {
  const android = /Android/i.test(ua);
  // iPads say "Macintosh" nowadays, but a Mac has no touch screen
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && maxTouchPoints > 1);
  const mobile = android || ios || /Mobi|Tablet|Silk|Kindle/i.test(ua);
  const touch = mobile || (coarsePointer && maxTouchPoints > 0);
  return { android, ios, touch, mobile };
}

/** The platform this page is running on (worked out once). Add ?touch to the address to force touch controls. */
export const PLATFORM: Platform = (() => {
  const p = detectPlatform();
  if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('touch')) p.touch = true;
  return p;
})();
