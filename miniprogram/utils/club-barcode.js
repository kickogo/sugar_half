'use strict';

// Code 128 symbol patterns for values 0–106. Each digit is a run width in
// modules, alternating between a black bar and a white space.
const CODE128_PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213',
  '122312', '132212', '221213', '221312', '231212', '112232', '122132',
  '122231', '113222', '123122', '123221', '223211', '221132', '221231',
  '213212', '223112', '312131', '311222', '321122', '321221', '312212',
  '322112', '322211', '212123', '212321', '232121', '111323', '131123',
  '131321', '112313', '132113', '132311', '211313', '231113', '231311',
  '112133', '112331', '132131', '113123', '113321', '133121', '313121',
  '211331', '231131', '213113', '213311', '213131', '311123', '311321',
  '331121', '312113', '312311', '332111', '314111', '221411', '431111',
  '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114',
  '413111', '241112', '134111', '111242', '121142', '121241', '114212',
  '124112', '124211', '411212', '421112', '421211', '212141', '214121',
  '412121', '111143', '111341', '131141', '114113', '114311', '411113',
  '411311', '113141', '114131', '311141', '411131', '211412', '211214',
  '211232', '2331112'
];

const QUIET_ZONE_MODULES = 10;

/**
 * Build black-bar positions for a 12-digit Code 128 C member barcode.
 *
 * Positions and widths are percentages of the complete symbol, including the
 * ten-module quiet zones at both ends. Invalid tokens return an empty array.
 * The caller can render each item as an absolutely positioned black element.
 *
 * @param {string} token Twelve ASCII digits.
 * @returns {Array<{left: number, width: number}>}
 */
function barcodeRuns(token) {
  if (typeof token !== 'string' || !/^[0-9]{12}$/.test(token)) return [];

  const values = [105];
  for (let index = 0; index < token.length; index += 2) {
    values.push(Number(token.slice(index, index + 2)));
  }

  let checksum = values[0];
  for (let index = 1; index < values.length; index += 1) {
    checksum += values[index] * index;
  }
  values.push(checksum % 103);

  const patterns = values.map((value) => CODE128_PATTERNS[value]);
  patterns.push(CODE128_PATTERNS[106]);
  const totalModules = QUIET_ZONE_MODULES * 2 + patterns.reduce(
    (total, pattern) => total + Array.from(pattern).reduce((sum, run) => sum + Number(run), 0),
    0
  );

  const runs = [];
  let modulePosition = QUIET_ZONE_MODULES;
  for (const pattern of patterns) {
    let isBar = true;
    for (const run of pattern) {
      const moduleWidth = Number(run);
      if (isBar) {
        runs.push({
          left: (modulePosition / totalModules) * 100,
          width: (moduleWidth / totalModules) * 100
        });
      }
      modulePosition += moduleWidth;
      isBar = !isBar;
    }
  }

  return runs;
}

module.exports = { barcodeRuns };
