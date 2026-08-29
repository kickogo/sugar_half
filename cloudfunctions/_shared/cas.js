'use strict';

const { AppError } = require('./errors');

class MemoryCasStore {
  constructor(records = []) {
    this.records = new Map(records.map(record => [record._id, { version: 0, ...record }]));
  }

  read(id) {
    const record = this.records.get(id);
    return record ? { ...record } : null;
  }

  update(id, expectedVersion, patch) {
    const current = this.records.get(id);
    if (!current || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0 || current.version !== expectedVersion) {
      throw new AppError('VERSION_CONFLICT');
    }
    if (!patch || typeof patch !== 'object' || Array.isArray(patch) ||
        Object.prototype.hasOwnProperty.call(patch, '_id') || Object.prototype.hasOwnProperty.call(patch, 'version')) {
      throw new AppError('INVALID_ARGUMENT');
    }
    const next = { ...current, ...patch, version: expectedVersion + 1 };
    this.records.set(id, next);
    return { ...next };
  }
}

module.exports = { MemoryCasStore };
