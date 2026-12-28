'use strict';

const { callCloud } = require('./cloud');

function list(cursor, client = wx) {
  return callCloud(client, 'orderService', { action: 'list', cursor, pageSize: 10 });
}

function detail(orderId, client = wx) {
  return callCloud(client, 'orderService', { action: 'detail', orderId });
}

function operate(orderId, orderAction, eventId, client = wx) {
  return callCloud(client, 'orderService', { action: 'operate', orderId, orderAction, eventId });
}

function getConfig(client = wx) {
  return callCloud(client, 'orderService', { action: 'getConfig' });
}

function quote(address, client = wx) {
  return callCloud(client, 'orderService', { action: 'quote', address });
}

function quoteClub(intent, client = wx) {
  return callCloud(client, 'orderService', { ...intent, action:'club.quote' });
}

function listAddons(client = wx) {
  return callCloud(client, 'orderService', { action: 'club.addons' });
}

function create(intent, client = wx) {
  return callCloud(client, 'orderService', { ...intent, action: 'create' });
}

module.exports = { list, detail, operate, getConfig, quote, quoteClub, listAddons, create };
