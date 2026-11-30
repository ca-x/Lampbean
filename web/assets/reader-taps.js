// Widths are physical percentages, even when the book reads right-to-left.
// At 320 CSS pixels the narrowest possible region still exceeds 44 pixels.
export const minSideWidth = 15;
export const maxSideWidth = 40;
export const equalZones = {left: 100 / 3, right: 100 / 3};

export function readTapZones(value) {
  function width(side) {
    const n = value?.[side];
    return Number.isFinite(n) && n >= minSideWidth && n <= maxSideWidth ? n : equalZones[side];
  }
  return {left: width('left'), right: width('right'), action: ['disabled','reverse'].includes(value?.action) ? value.action : 'normal'};
}

export function tapZone(x, zones) {
  // Include both dividers in the middle, including exact thirds on a 390px phone.
  if (x < zones.left / 100 - Number.EPSILON) return -1;
  if (x > 1 - zones.right / 100 + Number.EPSILON) return 1;
  return 0;
}
