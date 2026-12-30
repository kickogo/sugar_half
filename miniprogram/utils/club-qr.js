'use strict';

const qr = require('./qrcode');
function codeImage(token) {
  if (typeof token !== 'string' || !/^[0-9]{12}$/.test(token)) return '';
  // 版本 2 的 25×25 码区给中心标志留出空间，使用 H 级纠错，四周各留 4 格静区。
  const matrix = qr(2, 'H');
  matrix.addData(token, 'Numeric');
  matrix.make();
  return matrix.createDataURL(10, 40);
}

// 券码可含字母、数字和旧版分隔符，扫码时必须与原值逐字符相同。
function benefitImage(code) {
  if (typeof code !== 'string' || !/^[\x20-\x7e]{1,64}$/.test(code) || !code.trim()) return '';
  const matrix = qr(0, 'Q');
  matrix.addData(code, /^[A-Z0-9]+$/.test(code) ? 'Alphanumeric' : 'Byte');
  matrix.make();
  return matrix.createDataURL(10, 40);
}

module.exports = { codeImage, benefitImage };
