/**
 * Returns true when a normalized route `shortName` is 2 or fewer trimmed characters
 * and should render as a circular subway-style bullet rather than a rectangular pill.
 */
export function isBulletShortName(shortName: string): boolean {
  return shortName.trim().length <= 2;
}
