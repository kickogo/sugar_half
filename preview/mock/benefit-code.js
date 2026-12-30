'use strict';

// 仅用于离线预览。各发券入口共享序号，确保同一时刻批量领券也不会重码。
let serial = 0;
const hex = value => value.toString(16).toUpperCase().padStart(8, '0');
const randomPart = () => hex(Math.floor(Math.random() * 0x100000000));

function nextBenefitCode() {
  return 'TS' + randomPart() + randomPart() + hex(++serial);
}

module.exports = { nextBenefitCode };
