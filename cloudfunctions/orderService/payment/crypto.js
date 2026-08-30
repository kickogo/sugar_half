const crypto = require('crypto');

function nonce() {
  return crypto.randomBytes(16).toString('hex');
}

function rsaSign(message, privateKey) {
  return crypto.sign('RSA-SHA256', Buffer.from(message, 'utf8'), privateKey).toString('base64');
}

function rsaVerify(message, signature, publicKey) {
  try {
    return crypto.verify(
      'RSA-SHA256',
      Buffer.from(message, 'utf8'),
      publicKey,
      Buffer.from(signature, 'base64')
    );
  } catch (_) {
    return false;
  }
}

function decryptResource(resource, apiV3Key) {
  if (!resource || typeof resource !== 'object'
    || resource.algorithm !== 'AEAD_AES_256_GCM'
    || typeof resource.ciphertext !== 'string' || !resource.ciphertext
    || typeof resource.nonce !== 'string' || Buffer.byteLength(resource.nonce, 'utf8') !== 12
    || (resource.associated_data !== undefined && typeof resource.associated_data !== 'string')
    || typeof apiV3Key !== 'string' || Buffer.byteLength(apiV3Key, 'utf8') !== 32) {
    throw new Error('Encrypted notification resource is invalid');
  }
  const ciphertext = Buffer.from(resource.ciphertext, 'base64');
  if (ciphertext.length <= 16) throw new Error('Encrypted notification resource is invalid');
  const authTag = ciphertext.subarray(ciphertext.length - 16);
  const encrypted = ciphertext.subarray(0, ciphertext.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(apiV3Key, 'utf8'), Buffer.from(resource.nonce, 'utf8'));
  decipher.setAuthTag(authTag);
  if (resource.associated_data) decipher.setAAD(Buffer.from(resource.associated_data, 'utf8'));
  return JSON.parse(Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8'));
}

function buildAuthorization({ method, url, body = '', mchId, serialNo, privateKey, timestamp, nonceStr }) {
  const message = `${method}\n${url}\n${timestamp}\n${nonceStr}\n${body}\n`;
  const signature = rsaSign(message, privateKey);
  return `WECHATPAY2-SHA256-RSA2048 mchid="${mchId}",nonce_str="${nonceStr}",timestamp="${timestamp}",serial_no="${serialNo}",signature="${signature}"`;
}

function buildMiniProgramPayment({ appId, prepayId, privateKey, now = Date.now, nonceFactory = nonce }) {
  const timeStamp = String(Math.floor(now() / 1000));
  const nonceStr = nonceFactory();
  const packageValue = `prepay_id=${prepayId}`;
  const paySign = rsaSign(`${appId}\n${timeStamp}\n${nonceStr}\n${packageValue}\n`, privateKey);
  return { timeStamp, nonceStr, package: packageValue, signType: 'RSA', paySign };
}

function verifyWechatResponse(headers, rawBody, publicKey, expectedKeyId) {
  const normalizedHeaders = Object.entries(headers || {}).reduce((result, [key, value]) => {
    result[String(key).toLowerCase()] = value;
    return result;
  }, {});
  const timestamp = String(normalizedHeaders['wechatpay-timestamp'] || '');
  const nonceStr = String(normalizedHeaders['wechatpay-nonce'] || '');
  const signature = String(normalizedHeaders['wechatpay-signature'] || '');
  const serial = String(normalizedHeaders['wechatpay-serial'] || '');
  if (!timestamp || !nonceStr || !signature || (expectedKeyId && serial !== expectedKeyId)) return false;
  return rsaVerify(`${timestamp}\n${nonceStr}\n${rawBody}\n`, signature, publicKey);
}

module.exports = {
  buildAuthorization,
  buildMiniProgramPayment,
  decryptResource,
  nonce,
  rsaSign,
  rsaVerify,
  verifyWechatResponse
};
