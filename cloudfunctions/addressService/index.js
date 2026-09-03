'use strict';

const cloud = require('wx-server-sdk');
const {
  BusinessError,
  MAX_ADDRESSES,
  normalizeAddress,
  normalizeDefaultFlag,
  publicAddress,
  validateId,
  validateVersion
} = require('./core');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const command = db.command;

function fail(error) {
  const business = error instanceof BusinessError;
  const code = business ? error.code : 'INTERNAL_ERROR';
  console.error('[addressService] request failed', { code });
  return {
    success: false,
    code,
    errMsg: business ? error.message : '地址服务暂时不可用，请稍后重试'
  };
}

function versionConflict() {
  return new BusinessError('VERSION_CONFLICT', '地址已更新，请刷新后重试');
}

async function inTransaction(work) {
  const transaction = await db.startTransaction();
  try {
    const result = await work(transaction);
    await transaction.commit();
    return result;
  } catch (error) {
    await transaction.rollback();
    throw error;
  }
}

async function ownedList(source, openid) {
  const result = await source.collection('addresses').where({ _openid: openid })
    .orderBy('isDefault', 'desc')
    .orderBy('updatedAt', 'desc')
    .orderBy('_id', 'desc')
    .limit(MAX_ADDRESSES + 1)
    .get();
  return result.data || [];
}

async function ownedAddress(source, openid, rawId) {
  const id = validateId(rawId);
  const result = await source.collection('addresses').where({
    _id: id,
    _openid: openid
  }).limit(1).get();
  const address = (result.data || [])[0];
  if (!address) throw new BusinessError('ADDRESS_NOT_FOUND', '地址不存在或已删除');
  return address;
}

function assertOneUpdated(result) {
  if (!result.stats || result.stats.updated !== 1) throw versionConflict();
}

async function clearOtherDefaults(source, openid, targetId, now) {
  const result = await source.collection('addresses').where({
    _openid: openid,
    isDefault: true
  }).limit(MAX_ADDRESSES).get();
  for (const address of result.data || []) {
    if (address._id === targetId) continue;
    const update = await source.collection('addresses').where({
      _id: address._id,
      _openid: openid,
      version: address.version
    }).update({ data: {
      isDefault: false,
      version: command.inc(1),
      updatedAt: now
    } });
    assertOneUpdated(update);
  }
}

async function createAddress(event, openid) {
  const normalized = normalizeAddress(event.address);
  const requestedDefault = normalizeDefaultFlag(event.isDefault);
  return inTransaction(async transaction => {
    const current = await ownedList(transaction, openid);
    if (current.length >= MAX_ADDRESSES) {
      throw new BusinessError('ADDRESS_LIMIT_EXCEEDED', `最多保存 ${MAX_ADDRESSES} 个地址`);
    }
    const now = Date.now();
    const isDefault = current.length === 0 || requestedDefault;
    if (isDefault) await clearOtherDefaults(transaction, openid, null, now);
    const result = await transaction.collection('addresses').add({ data: {
      _openid: openid,
      ...normalized,
      isDefault,
      version: 1,
      createdAt: now,
      updatedAt: now
    } });
    return { address: publicAddress({
      _id: result._id,
      _openid: openid,
      ...normalized,
      isDefault,
      version: 1,
      createdAt: now,
      updatedAt: now
    }) };
  });
}

async function updateAddress(event, openid) {
  const id = validateId(event.addressId);
  const expectedVersion = validateVersion(event.expectedVersion);
  const normalized = normalizeAddress(event.address);
  const requestedDefault = normalizeDefaultFlag(event.isDefault);
  return inTransaction(async transaction => {
    const current = await ownedAddress(transaction, openid, id);
    if (current.version !== expectedVersion) throw versionConflict();
    const now = Date.now();
    const isDefault = Boolean(current.isDefault || requestedDefault);
    if (isDefault) await clearOtherDefaults(transaction, openid, id, now);
    const result = await transaction.collection('addresses').where({
      _id: id,
      _openid: openid,
      version: expectedVersion
    }).update({ data: {
      ...normalized,
      isDefault,
      version: command.inc(1),
      updatedAt: now
    } });
    assertOneUpdated(result);
    return { address: publicAddress({
      ...current,
      ...normalized,
      isDefault,
      version: expectedVersion + 1,
      updatedAt: now
    }) };
  });
}

async function setDefault(event, openid) {
  const id = validateId(event.addressId);
  const expectedVersion = validateVersion(event.expectedVersion);
  return inTransaction(async transaction => {
    const current = await ownedAddress(transaction, openid, id);
    if (current.version !== expectedVersion) throw versionConflict();
    const now = Date.now();
    await clearOtherDefaults(transaction, openid, id, now);
    const result = await transaction.collection('addresses').where({
      _id: id,
      _openid: openid,
      version: expectedVersion
    }).update({ data: {
      isDefault: true,
      version: command.inc(1),
      updatedAt: now
    } });
    assertOneUpdated(result);
    return { address: publicAddress({
      ...current,
      isDefault: true,
      version: expectedVersion + 1,
      updatedAt: now
    }) };
  });
}

async function removeAddress(event, openid) {
  const id = validateId(event.addressId);
  const expectedVersion = validateVersion(event.expectedVersion);
  return inTransaction(async transaction => {
    const current = await ownedAddress(transaction, openid, id);
    if (current.version !== expectedVersion) throw versionConflict();
    const removed = await transaction.collection('addresses').where({
      _id: id,
      _openid: openid,
      version: expectedVersion
    }).remove();
    if (!removed.stats || removed.stats.removed !== 1) throw versionConflict();

    let replacement = null;
    if (current.isDefault) {
      const remaining = await ownedList(transaction, openid);
      replacement = remaining[0] || null;
      if (replacement) {
        const now = Date.now();
        await clearOtherDefaults(transaction, openid, replacement._id, now);
        const update = await transaction.collection('addresses').where({
          _id: replacement._id,
          _openid: openid,
          version: replacement.version
        }).update({ data: {
          isDefault: true,
          version: command.inc(1),
          updatedAt: now
        } });
        assertOneUpdated(update);
        replacement = {
          ...replacement,
          isDefault: true,
          version: replacement.version + 1,
          updatedAt: now
        };
      }
    }
    return { removedId: id, defaultAddress: publicAddress(replacement) };
  });
}

async function dispatch(event, openid) {
  const action = event && event.action;
  if (action === 'list') {
    return { addresses: (await ownedList(db, openid)).slice(0, MAX_ADDRESSES).map(publicAddress) };
  }
  if (action === 'get') return { address: publicAddress(await ownedAddress(db, openid, event.addressId)) };
  if (action === 'create') return createAddress(event, openid);
  if (action === 'update') return updateAddress(event, openid);
  if (action === 'remove') return removeAddress(event, openid);
  if (action === 'setDefault') return setDefault(event, openid);
  throw new BusinessError('FORBIDDEN_ACTION', '不支持的地址服务操作');
}

exports.main = async event => {
  try {
    const openid = cloud.getWXContext().OPENID;
    if (typeof openid !== 'string' || !openid) {
      throw new BusinessError('UNAUTHENTICATED', '无法获取用户身份');
    }
    return { success: true, data: await dispatch(event || {}, openid) };
  } catch (error) {
    return fail(error);
  }
};

exports._test = {
  clearOtherDefaults,
  createAddress,
  dispatch,
  ownedAddress,
  ownedList,
  removeAddress,
  setDefault,
  updateAddress
};
