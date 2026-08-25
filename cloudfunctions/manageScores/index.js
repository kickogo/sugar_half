'use strict';

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const command = db.command;

function failure(code, errMsg) {
  return { success: false, code, errMsg };
}

async function redeemScoreItem(openid, scoreItemId) {
  if (typeof scoreItemId !== 'string' || scoreItemId.length < 1 || scoreItemId.length > 64) {
    return failure('INVALID_ARGUMENT', '缺少有效的兑换商品ID');
  }

  const transaction = await db.startTransaction();
  try {
    let scoreItem;
    try {
      const scoreItemResult = await transaction.collection('scores_store').doc(scoreItemId).get();
      scoreItem = scoreItemResult.data;
    } catch (_) {
      scoreItem = null;
    }
    if (!scoreItem || scoreItem.status !== 1) {
      await transaction.rollback();
      return failure('ITEM_UNAVAILABLE', '兑换商品不存在或已下架');
    }

    const userResult = await transaction.collection('users').where({ _openid: openid }).limit(1).get();
    const user = userResult.data && userResult.data[0];
    if (!user) {
      await transaction.rollback();
      return failure('USER_NOT_FOUND', '用户信息不存在');
    }

    const currentScores = Number.isFinite(user.scores) ? user.scores : 0;
    const requiredScores = scoreItem.requiredScores;
    if (!Number.isInteger(requiredScores) || requiredScores <= 0) {
      await transaction.rollback();
      return failure('INVALID_ITEM', '兑换商品积分配置无效');
    }
    if (!Number.isInteger(scoreItem.stock) || scoreItem.stock <= 0) {
      await transaction.rollback();
      return failure('OUT_OF_STOCK', '库存不足');
    }
    if (currentScores < requiredScores) {
      await transaction.rollback();
      return failure('INSUFFICIENT_SCORES', `积分不足，当前${currentScores}，需要${requiredScores}`);
    }

    const remainingScores = currentScores - requiredScores;
    const now = Date.now();
    await transaction.collection('users').doc(user._id).update({
      data: { scores: command.inc(-requiredScores), updatedAt: now }
    });
    await transaction.collection('scores_store').doc(scoreItemId).update({
      data: { stock: command.inc(-1), redeemCount: command.inc(1), updatedAt: now }
    });
    await transaction.collection('scores_log').add({
      data: {
        _openid: openid,
        type: 'redeem',
        title: scoreItem.title,
        scoreItemId,
        scoresChange: -requiredScores,
        currentScores: remainingScores,
        createdAt: now
      }
    });
    await transaction.commit();
    return {
      success: true,
      data: { remainingScores, redeemedItem: scoreItem.title }
    };
  } catch (error) {
    await transaction.rollback();
    throw error;
  }
}

exports.main = async event => {
  const startedAt = Date.now();
  try {
    const openid = cloud.getWXContext().OPENID;
    if (!openid) return failure('UNAUTHENTICATED', '无法获取用户身份');
    if (!event || event.action !== 'redeem') {
      return failure('FORBIDDEN_ACTION', '当前入口仅支持积分兑换');
    }
    const result = await redeemScoreItem(openid, event.scoreItemId);
    console.log('[云函数] [manageScores] completed', {
      success: result.success,
      durationMs: Date.now() - startedAt
    });
    return result;
  } catch (_) {
    console.error('[云函数] [manageScores] failed', { durationMs: Date.now() - startedAt });
    return failure('INTERNAL_ERROR', '积分兑换失败，请稍后重试');
  }
};

exports._test = { redeemScoreItem };
