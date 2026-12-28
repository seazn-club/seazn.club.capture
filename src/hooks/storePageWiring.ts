/** The app's own page in Google Play. */
const PLAY_PAGE = 'https://play.google.com/store/apps/details?id=com.seazn.capture';

/**
 * The store page this phone can update the app from, or null when it has none. An iPhone has none until the app has an
 * App Store record: Google Play would open there and update nothing (the controller's ruling, 2026-12-24; N82). The
 * record's URL goes here, and Update is offered again.
 */
export function storePageFor(os: string): string | null {
  return os === 'android' ? PLAY_PAGE : null;
}
