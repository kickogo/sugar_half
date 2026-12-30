'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createMember } = require('../preview/mock/member');
const { scores_store: scores } = require('../config/scores_store_data.json');
const account = require('../miniprogram/services/account');
const address = require('../miniprogram/services/address');
const benefits = require('../miniprogram/services/benefits');
const content = require('../miniprogram/services/public-content');

function setup(items = scores) {
  let time = Date.UTC(2026, 11, 28);
  const member = createMember({ scores: items, now: () => time });
  const client = { cloud: { async callFunction({ name, data }) {
    assert.match(name, /^mp_/);
    return { result: member(name.slice(3), data) };
  } } };
  return { client, member, advance(ms) { time += ms; } };
}

test('preview account edits are isolated and deactivation only records a local pending request', async () => {
  const options = setup();
  const profile = await account.getProfile(options);
  const avatarUrl = 'cloud://preview/avatars/sample.png';
  const updated = await account.updateProfile({ nickName: ' 柠檬 🍋 ', avatarUrl }, options);
  assert.deepEqual(updated, { ...profile, nickName: '柠檬 🍋', avatarUrl });
  assert.equal(options.member('accountService', { action: 'updateProfile', scores: 9999 }).code, 'FORBIDDEN_FIELD');
  await assert.rejects(account.updateProfile({ nickName: ' ' }, options), { code: 'INVALID_ARGUMENT' });
  assert.equal(await account.getDeactivation(options), null);
  const request = await account.requestDeactivation(options);
  options.advance(100);
  assert.equal(request.status, 'PENDING');
  assert.deepEqual(await account.requestDeactivation(options), request);
  assert.deepEqual(await account.getDeactivation(options), request);
  assert.deepEqual(await account.getProfile(options), updated);
  assert.deepEqual(await account.getProfile(setup()), profile);
});

test('local phone authorization accepts only the dedicated preview code once and exposes only a synthetic mask', async () => {
  const options = setup();
  await assert.rejects(account.bindPhone('not-a-preview-code', options), { code: 'PHONE_AUTH_INVALID' });
  const profile = await account.bindPhone('preview-phone-authorization', options);
  assert.equal(profile.phoneMasked, '138****0000');
  assert.equal(Object.hasOwn(profile, 'phoneNumber'), false);
  assert.equal(JSON.stringify(profile).includes('13800138000'), false);
  await assert.rejects(account.bindPhone('preview-phone-authorization', options), { code: 'PHONE_AUTH_INVALID' });
  const another = setup();
  assert.equal((await account.getProfile(another)).phoneMasked, '');
});

test('local account profile updates accept optional fields and preserve type/date validation', async () => {
  const options = setup();
  const profile = await account.updateProfile({
    gender: 'female', birthday: '2026-02-30', birthdayCalendar: 'lunar',
    region: '江苏省 苏州市', recommendations: true
  }, options);
  assert.equal(profile.gender, 'female');
  assert.equal(profile.birthday, '2026-02-30');
  assert.equal(profile.birthdayCalendar, 'lunar');
  assert.equal(profile.region, '江苏省 苏州市');
  assert.equal(profile.recommendations, true);
  await assert.rejects(account.updateProfile({
    gender: 'female', birthday: '2026-02-30', birthdayCalendar: 'solar'
  }, options), { code: 'INVALID_ARGUMENT' });
});

test('preview redemption syncs the real profile and scores clients exactly once', async () => {
  const options = setup();
  const { client, advance } = options;
  const balance = (await benefits.balance(client)).result.data.scores;
  const [item] = (await benefits.listStore(null, client)).result.data.items;
  const redeem = () => benefits.redeem(item._id, 'preview-1', client);
  const { result } = await redeem();
  assert.equal(result.success, true);
  assert.match(result.data.benefitCode, /^TS[0-9A-F]{24}$/);
  assert.deepEqual((await redeem()).result, result);
  assert.equal(result.data.remainingScores, balance - item.requiredScores);
  assert.equal((await account.getProfile(options)).scores, result.data.remainingScores);
  assert.equal((await benefits.balance(client)).result.data.scores, result.data.remainingScores);
  assert.equal((await benefits.listStore(null, client)).result.data.items[0].stock, item.stock - 1);
  assert.equal(scores[0].stock, item.stock);
  const list = async () => (await benefits.listBenefits(null, client)).result.data.items;
  const issued = await list();
  assert.equal(issued.length, 1);
  assert.equal(issued[0].benefitCode, result.data.benefitCode);
  assert.equal(issued[0].itemSnapshot.title, item.title);
  assert.equal(issued[0].status, 'ACTIVE');
  advance(30 * 86400000);
  assert.equal((await list())[0].status, 'EXPIRED');
});

test('preview store pages and failed redemptions preserve the balance', () => {
  const { member } = setup([{ ...scores[0], stock: 0 }, { ...scores[1], requiredScores: 99999 }]);
  const page = cursor => member('benefitService', { action: 'listStore', pageSize: 1, cursor }).data;
  const first = page();
  const last = page(first.nextCursor);
  assert.ok(first.hasMore && !last.hasMore && last.nextCursor === null);
  assert.equal(first.items[0]._id, scores[0]._id);
  assert.equal(last.items[0]._id, scores[1]._id);
  const balance = member('getUserInfo');
  const redeem = scoreItemId => member('benefitService', { action: 'redeem', scoreItemId, requestId: 'preview-2' });
  assert.equal(redeem(scores[0]._id).code, 'OUT_OF_STOCK');
  assert.equal(redeem(scores[1]._id).code, 'INSUFFICIENT_SCORES');
  assert.deepEqual(member('getUserInfo'), balance);
  assert.deepEqual(member('benefitService', { action: 'listBenefits' }).data.items, []);
});

test('preview address book carries edits, version checks and default selection through the client', async () => {
  const options = setup();
  const [home, work] = await address.list(options);
  assert.ok(home.isDefault && !work.isDefault);
  const selected = await address.setDefault(work._id, work.version, options);
  assert.equal(selected.isDefault, true);
  await assert.rejects(address.remove(home._id, home.version, options), { code: 'VERSION_CONFLICT' });
  const edit = { ...home, detail: '  示例街 2 号  ' };
  const added = await address.create(edit, false, options);
  assert.notEqual(added._id, home._id);
  assert.equal(added.detail, '示例街 2 号');
  const updated = await address.update(added._id, added.version, { ...edit, street: '' }, true, options);
  assert.deepEqual((await address.list(options)).filter(item => item.isDefault), [updated]);
  await address.remove(updated._id, updated.version, options);
  await assert.rejects(address.get(updated._id, options), { code: 'ADDRESS_NOT_FOUND' });
  assert.equal((await address.get(work._id, options)).isDefault, true);
  await assert.rejects(address.create({ ...edit, phone: '123' }, false, options), { code: 'INVALID_PHONE' });
  for (let i = 0; i < 8; i++) await address.create(edit, false, options);
  await assert.rejects(address.create(edit, false, options), { code: 'ADDRESS_LIMIT_EXCEEDED' });
});

test('public preview returns structured sample content and offers no admin actions', async () => {
  const options = setup();
  const { config } = options.member('storeConfigService', { action: 'getPublic' }).data;
  const overview = await content.overview(options);
  assert.equal(overview.businessHours, config.businessHours.open + '–' + config.businessHours.close);
  assert.equal(overview.customerServicePhone, config.phone);
  assert.ok((await content.notice(options)).notice.sections.length);
  const [license] = (await content.licenses(options)).licenses;
  assert.match(license.licenseName, /示例/);
  assert.equal(license.imageFileId, 'cloud://preview/license');
  assert.equal(options.member('storeConfigService', { action: 'update' }).success, false);
  assert.equal(options.member('publicContentService', { action: 'getAdminContent' }).success, false);
});
