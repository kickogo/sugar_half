'use strict';

const FOUNDATION_FLAGS = Object.freeze([
  'ENABLE_REAL_PAYMENT',
  'ENABLE_REAL_REFUND',
  'ENABLE_DELIVERY_ROUTING',
  'ENABLE_SUBSCRIPTION_MESSAGES',
  'ENABLE_MEMBER_ENROLLMENT',
  'ENABLE_BENEFIT_RESERVATION'
]);

function readFlag(source, name) {
  if (!source || !FOUNDATION_FLAGS.includes(name)) return false;
  const value = source[name];
  return value === true || value === 'true';
}

function snapshotFlags(source) {
  return Object.fromEntries(FOUNDATION_FLAGS.map(name => [name, readFlag(source, name)]));
}

module.exports = { FOUNDATION_FLAGS, readFlag, snapshotFlags };
