'use strict';

module.exports = {
  errors: require('./errors'), money: require('./money'), identity: require('./identity'),
  flags: require('./feature-flags'), cursor: require('./cursor'), idempotency: require('./idempotency'),
  cas: require('./cas'), audit: require('./audit'), outbox: require('./outbox'), compat: require('./compat'),
  observability: require('./observability')
};
