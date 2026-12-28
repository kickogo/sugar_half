'use strict';

const APP_ID = 'wxb837d64ee9008b93';
const ENV_ID = 'to-sweet-lmz01-d3g25b224a33bd198';
const CART = 'mp_getCartList';
const USER = 'mp_getUserInfo';

function beijingTime(now) {
  return new Date(now + 8 * 3600000).toISOString().slice(0, 23).replace('T', ' ');
}

// 只取平台公开的调用编号，不展示原始异常、堆栈、用户身份或业务响应。
function trace(source, message) {
  const result = source || {};
  const callMatch = message.match(/\bcallId\s*[:=：]\s*([\w.-]+)/i);
  const requestMatch = message.match(/\brequestId\s*[:=：]\s*([\w.-]+)/i);
  const call = result.callId || result.callID || (callMatch && callMatch[1]);
  const request = result.requestID || result.requestId || (requestMatch && requestMatch[1]);
  return {
    callId: typeof call === 'string' && /^\d{10,16}-[0-9.]{1,40}$/.test(call) ? call : '',
    requestId: typeof request === 'string' && /^[\w.-]{6,100}$/.test(request) ? request : ''
  };
}

function failure(source, stage) {
  const err = source || {};
  const message = [err.errMsg, err.message, typeof err === 'string' ? err : ''].join(' ');
  const match = message.match(/(?:errCode\s*[:=：]\s*|:fail\s+)(-?\d{1,10})\b/i);
  const code = [err.errCode, err.code, match && match[1]].find(value => /^-?\d{1,10}$/.test(String(value)));
  const denied = String(code) === '-601034' || /(?:^|\D)-601034\b/.test(message);
  return {
    ...trace(err, message),
    code: denied ? '-601034' : code == null ? '' : String(code),
    label: stage + (denied ? ' · 微信返回无权限' : '失败'),
    ok: false
  };
}

function classify(name, response) {
  const result = response && response.result;
  const valid = result && result.success === true && (name === CART
    ? Array.isArray(result.data)
    : result.data && typeof result.data === 'object' && !Array.isArray(result.data));
  return {
    ...trace(response, ''),
    ok: Boolean(valid),
    code: '',
    label: valid ? '调用成功' : result && result.success === false
      ? '函数已返回业务错误' : '响应格式不符'
  };
}

Page({
  data: { appId: '', env: ENV_ID, platform: '', sdk: '', blocked: '', pending: '', rows: [] },

  onLoad() {
    this._active = true;
    let appId = '';
    let info = {};
    try { appId = wx.getAccountInfoSync().miniProgram.appId; } catch (_) {}
    try { info = wx.getSystemInfoSync(); } catch (_) {}
    const blocked = appId !== APP_ID ? '当前 AppID 与目标不符或无法读取，已停止。'
      : !wx.cloud || typeof wx.cloud.init !== 'function' || typeof wx.cloud.callFunction !== 'function'
        ? '当前基础库缺少云开发能力，已停止。' : '';
    this.setData({ appId: appId || '无法读取', platform: info.platform || '未知', sdk: info.SDKVersion || '未知', blocked });
  },

  onUnload() { this._active = false; },

  checkCart() { return this.run(CART); },
  checkUser() { return this.run(USER); },

  async run(name) {
    if (!this._active || this.data.blocked || this.data.pending || (name !== CART && name !== USER)) return;
    const time = beijingTime(Date.now());
    this.setData({ pending: name });
    let result;
    let stage = '初始化';
    try {
      if (!this._initialized) {
        await wx.cloud.init({ env: ENV_ID });
        if (!this._active) return;
        this._initialized = true;
      }
      stage = '调用';
      const response = await wx.cloud.callFunction({ name, data: {} });
      result = classify(name, response);
    } catch (error) {
      result = failure(error, stage);
    }
    if (!this._active) return;
    const rows = [{ name, time, ...result }, ...this.data.rows.filter(row => row.name !== name)];
    this.setData({ rows, pending: '' });
  },

  copySummary() {
    if (!this._active || !this.data.rows.length || this.data.pending) return;
    const { appId, env, platform, sdk, rows } = this.data;
    const lines = ['小程序云函数连接检查', 'AppID ' + appId, '目标环境 ' + env, platform + ' · 基础库 ' + sdk];
    rows.forEach(row => {
      lines.push('北京时间 ' + row.time, row.name + ' ' + row.label + ' ' + row.code);
      if (row.callId) lines.push('callId ' + row.callId);
      if (row.requestId) lines.push('requestID ' + row.requestId);
    });
    wx.setClipboardData({ data: lines.join('\n') });
  }
});
