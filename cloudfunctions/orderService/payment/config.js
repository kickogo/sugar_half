const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PRODUCTION_FIELDS = [
  'WECHAT_PAY_APP_ID',
  'WECHAT_PAY_MCH_ID',
  'WECHAT_PAY_MCH_CERT_SERIAL_NO',
  'WECHAT_PAY_MCH_PRIVATE_KEY_REF',
  'WECHAT_PAY_API_V3_KEY_REF',
  'WECHAT_PAY_PUBLIC_KEY_ID',
  'WECHAT_PAY_PUBLIC_KEY_REF',
  'WECHAT_PAY_NOTIFY_URL'
];

class PaymentConfigError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PaymentConfigError';
    this.code = code;
  }
}

function valueIsConfigured(value) {
  return typeof value === 'string' && value.trim() !== '' && !value.trim().startsWith('TODO_');
}

async function fileSecretResolver(reference) {
  if (!valueIsConfigured(reference)) {
    throw new PaymentConfigError('PAYMENT_SECRET_UNAVAILABLE', 'Payment secret reference is missing');
  }
  let content;
  try {
    const resolved = path.resolve(reference);
    content = await fs.promises.readFile(resolved, 'utf8');
  } catch (_) {
    throw new PaymentConfigError('PAYMENT_SECRET_UNAVAILABLE', 'Payment secret could not be resolved');
  }
  if (!content.trim()) {
    throw new PaymentConfigError('PAYMENT_SECRET_UNAVAILABLE', 'Payment secret is empty');
  }
  return content.trim();
}

function validateRsaKey(value, kind, fieldName) {
  try {
    const key = kind === 'private' ? crypto.createPrivateKey(value) : crypto.createPublicKey(value);
    if (key.asymmetricKeyType !== 'rsa' && key.asymmetricKeyType !== 'rsa-pss') throw new Error('not RSA');
  } catch (_) {
    throw new PaymentConfigError('PAYMENT_CONFIG_INVALID', `${fieldName} must contain a valid RSA ${kind} key`);
  }
}

async function loadPaymentConfig(options = {}) {
  const env = options.env || process.env;
  const mode = options.mode || env.WECHAT_PAY_MODE || 'disabled';
  const forNewPayment = options.forNewPayment !== false;
  const configuredResolver = options.secretResolver || fileSecretResolver;
  const secretResolver = typeof configuredResolver === 'function'
    ? configuredResolver
    : reference => configuredResolver.resolve(reference);

  if (!['test', 'production'].includes(mode)) {
    throw new PaymentConfigError('PAYMENT_DISABLED', 'Payment is disabled');
  }
  if (forNewPayment && env.FEATURE_PAYMENT_ENABLED !== 'true') {
    throw new PaymentConfigError('PAYMENT_DISABLED', 'Payment is disabled');
  }
  if (mode === 'test') {
    return {
      mode,
      appId: env.WECHAT_PAY_APP_ID || 'test-app-id',
      mchId: env.WECHAT_PAY_MCH_ID || 'test-mch-id',
      scriptedQueryState: env.TEST_PAYMENT_QUERY_STATE || 'SUCCESS'
    };
  }

  const normalized = { ...env };
  const missing = PRODUCTION_FIELDS.filter(name => !valueIsConfigured(normalized[name]));
  if (normalized.WECHAT_PAY_VERIFY_MODE !== 'public_key') missing.push('WECHAT_PAY_VERIFY_MODE=public_key');
  if (missing.length) {
    throw new PaymentConfigError('PAYMENT_CONFIG_INVALID', `Missing payment configuration: ${missing.join(', ')}`);
  }
  let notifyUrl;
  try { notifyUrl = new URL(normalized.WECHAT_PAY_NOTIFY_URL); } catch (_) {
    throw new PaymentConfigError('PAYMENT_CONFIG_INVALID', 'WECHAT_PAY_NOTIFY_URL must be a valid HTTPS URL');
  }
  if (notifyUrl.protocol !== 'https:' || notifyUrl.search || notifyUrl.hash || normalized.WECHAT_PAY_NOTIFY_URL !== notifyUrl.toString()) {
    throw new PaymentConfigError('PAYMENT_CONFIG_INVALID', 'WECHAT_PAY_NOTIFY_URL must be a canonical HTTPS URL without query or fragment');
  }

  let privateKey;
  let apiV3Key;
  let publicKey;
  try {
    [privateKey, apiV3Key, publicKey] = await Promise.all([
      secretResolver(normalized.WECHAT_PAY_MCH_PRIVATE_KEY_REF),
      secretResolver(normalized.WECHAT_PAY_API_V3_KEY_REF),
      secretResolver(normalized.WECHAT_PAY_PUBLIC_KEY_REF)
    ]);
  } catch (error) {
    if (error instanceof PaymentConfigError) throw error;
    throw new PaymentConfigError('PAYMENT_SECRET_UNAVAILABLE', 'Payment secret could not be resolved');
  }
  if (Buffer.byteLength(apiV3Key, 'utf8') !== 32) {
    throw new PaymentConfigError('PAYMENT_CONFIG_INVALID', 'WECHAT_PAY_API_V3_KEY must be exactly 32 bytes');
  }
  validateRsaKey(privateKey, 'private', 'WECHAT_PAY_MCH_PRIVATE_KEY_REF');
  validateRsaKey(publicKey, 'public', 'WECHAT_PAY_PUBLIC_KEY_REF');
  return {
    mode,
    appId: normalized.WECHAT_PAY_APP_ID,
    mchId: normalized.WECHAT_PAY_MCH_ID,
    merchantSerialNo: normalized.WECHAT_PAY_MCH_CERT_SERIAL_NO,
    privateKey,
    apiV3Key,
    publicKeyId: normalized.WECHAT_PAY_PUBLIC_KEY_ID,
    publicKey,
    notifyUrl: notifyUrl.toString()
  };
}

module.exports = {
  PRODUCTION_FIELDS,
  PaymentConfigError,
  fileSecretResolver,
  loadPaymentConfig,
  valueIsConfigured
};
