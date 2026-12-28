'use strict';

// Copied into each standalone function. No raw database or storage handle escapes.
function createRuntime(sdk, policy, collections, folder) {
  const rpc = require('./mini-pg');
  const db = rpc.database(collections, rpc.transport(policy.env));
  function database() { return db; }
  function context() {
    const caller = sdk.getWXContext();
    if (!caller || caller.ENV !== policy.env || caller.APPID !== policy.appId || !caller.OPENID
        || (caller.FROM_APPID && caller.FROM_APPID !== policy.appId)) {
      throw new Error('Unexpected mini program identity or environment');
    }
    return caller;
  }
  return {
    init: () => sdk.init({ env: policy.env }),
    database,
    getWXContext: context,
    getTempFileURL({ fileList }) {
      if (!folder || !Array.isArray(fileList) || !fileList.every(id => policy.ownsFile(id, folder))) {
        throw new Error('File outside mini program');
      }
      return sdk.getTempFileURL({ fileList });
    },
    protect(handler) {
      return async (...args) => {
        context();
        return handler(...args);
      };
    }
  };
}

module.exports = { createRuntime };
