'use strict';

const qr = require('./qrcode');
function codeImage(token) {
  if (typeof token !== 'string' || !/^[0-9]{12}$/.test(token)) return '';
  const matrix = qr(1, 'M');
  matrix.addData(token, 'Numeric');
  matrix.make();
  return matrix.createDataURL(10, 40);
}
module.exports = { codeImage };
