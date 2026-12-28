'use strict';

// 从规则或优惠码返回时复用原来的积分页。反复往返不应增加微信页面层数。
function openChild(page, url) {
  wx.navigateTo({
    url: url + '&from=scores',
    success({ eventChannel }) {
      eventChannel.on('showScores', view => {
        if (view === 'store' || view === 'benefits') page._returnView = view;
      });
    }
  });
}

function showScores(page, view) {
  const channel = page._fromScores && page.getOpenerEventChannel && page.getOpenerEventChannel();
  const url = '/pages/scores/scores?view=' + view;
  if (channel && typeof channel.emit === 'function') {
    channel.emit('showScores', view);
    wx.navigateBack({ delta: 1, fail: () => wx.redirectTo({ url }) });
  } else {
    wx.navigateTo({ url });
  }
}

module.exports = { openChild, showScores };
