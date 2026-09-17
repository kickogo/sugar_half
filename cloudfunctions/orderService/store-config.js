'use strict';
const DEFAULT_CONFIG = Object.freeze({ _id: 'primary', version: 0, name: 'Tosweet 甜序蛋糕（木渎花样城店）', address: '苏州市吴中区木渎镇花样城', phone: '', timezone: 'Asia/Shanghai', businessHours: { open: '09:00', close: '21:00' }, coordinates: null, pickupEnabled: true, deliveryEnabled: true, minAdvanceHours: 24, deliveryRadiusMeters: 30000, deliveryRateCentsPerStartedKm: 300 });
async function loadStoreConfig(db) {
  try { const result = await db.collection('store_configs').doc('primary').get(); return { ...DEFAULT_CONFIG, ...(result.data || {}), businessHours: { ...DEFAULT_CONFIG.businessHours, ...((result.data && result.data.businessHours) || {}) } }; }
  catch (error) { if (error && error.message === 'Document not found') return { ...DEFAULT_CONFIG, businessHours: { ...DEFAULT_CONFIG.businessHours } }; throw error; }
}
module.exports = { DEFAULT_CONFIG, loadStoreConfig };
