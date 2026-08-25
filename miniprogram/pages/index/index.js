// pages/index/index.js
Page({
  data: {
    // 顶部导航
    cartCount: 0,

    // 轮播Banner
    banners: [
      {
        id: 1,
        image: '/image/banners/cake_01.png',
        title: '人气TOP1 · 复古甜心蛋糕',
        subtitle: '动物奶油 当日现做',
        btnText: '立即抢购'
      },
      {
        id: 2,
        image: '/image/banners/cake_02.png',
        title: '夏日限定 · 时令鲜果系列',
        subtitle: '新鲜直采',
        btnText: '了解更多'
      },
      {
        id: 3,
        image: '/image/banners/cake_01.png',
        title: '新人专享 | 首单立减10元',
        subtitle: '免费配送',
        btnText: '立即领取'
      }
    ],

    // 快捷功能入口 2行×3列
    quickEntries: [
      { id: 1, icon: '🎂', name: '蛋糕定制', note: '支持改款/改字/改色' },
      { id: 2, icon: '👑', name: '热门款式', note: '爆款推荐，闭眼入不踩雷' },
      { id: 3, icon: '🎁', name: '场景蛋糕', note: '生日/祝寿/情侣款' },
      { id: 4, icon: '🎀', name: '礼盒套装', note: '伴手礼/下午茶/企业定制' },
      { id: 5, icon: '💬', name: '在线咨询', note: '定制/配送问题随时问' },
      { id: 6, icon: '⭐', name: '会员福利', note: '积分兑礼/会员折扣' }
    ],

    hotProducts: [],
    newProducts: [],
    productsLoading: false,
    productsError: '',

    // 场景分类
    sceneItems: [
      { id: 1, icon: '💕', name: '情侣款' },
      { id: 2, icon: '👶', name: '亲子款' },
      { id: 3, icon: '🎀', name: '祝寿款' },
      { id: 4, icon: '🏢', name: '企业定制款' }
    ],

    // 用户评价
    reviews: [
      { id: 1, avatar: '🍰', nickname: '甜心小鹿', score: 5, text: '蛋糕超好吃！奶油很细腻，家人都说很棒！', product: '芭乐布蕾' },
      { id: 2, avatar: '🍓', nickname: '爱吃甜的琳琳', score: 5, text: '生日派对定了这家的蛋糕，小朋友超喜欢！', product: '蓝莓多多' },
      { id: 3, avatar: '🎂', nickname: '小熊维尼', score: 5, text: '样式好看味道也好，下次还会回购～', product: '茉莉玫瑰' },
      { id: 4, avatar: '🍰', nickname: '朵朵妈妈', score: 5, text: '同城冷链配送很及时，蛋糕完好无损！', product: '芒果奶油' }
    ],

    // 门店信息
    storeInfo: {
      name: 'Tosweet 甜序蛋糕（木渎花样城店）',
      address: '苏州市吴中区木渎镇花样城',
      hours: '09:00 - 21:00',
      coordinates: null,
      service: '支持自提 / 到店试吃 / 同城配送'
    }
  },

  onLoad: function() {
    this.loadBanners();
    this.loadProductSections();
    this.loadStoreInfo();
  },

  loadStoreInfo: function() {
    wx.cloud.callFunction({ name: 'orderService', data: { action: 'getConfig' } }).then(res => {
      const result = res && res.result;
      if (!result || !result.success) return;
      this.setData({ storeInfo: {
        ...this.data.storeInfo,
        ...result.data.store,
        hours: result.data.rules.hours
      } });
    }).catch(() => {});
  },

  loadBanners: function() {
    // 本地图片无需转换
  },

  loadProductSections: function() {
    if (this.data.productsLoading) return;
    this.setData({ productsLoading: true, productsError: '' });
    wx.cloud.callFunction({ name: 'getRecommendGoods' }).then(res => {
      const result = res && res.result;
      if (!result || !result.success || !result.sections) throw new Error(result && result.errMsg || '首页商品加载失败');
      const mapItems = (items, tag) => (items || []).map(item => ({
        id: item.goodsId,
        goodsId: item.goodsId,
        name: item.name,
        spec: item.desc || '',
        price: item.priceText || (item.priceCents / 100).toFixed(2),
        image: item.imageUrl,
        tag
      }));
      this.setData({
        hotProducts: mapItems(result.sections.hotProducts, 'HOT'),
        newProducts: mapItems(result.sections.newProducts, 'NEW'),
        productsLoading: false
      });
    }).catch(error => {
      console.error('[index] [loadProductSections] 失败:', error);
      this.setData({ productsLoading: false, productsError: '商品加载失败，点击重试', hotProducts: [], newProducts: [] });
    });
  },

  // 跳转商品页
  goToGoods: function() {
    wx.switchTab({ url: '/pages/goods/goods' });
  },

  // 跳转购物车
  goToCart: function() {
    wx.switchTab({ url: '/pages/cart/cart' });
  },

  // 快捷入口统一跳转
  onQuickTap: function(e) {
    const id = e.currentTarget.dataset.id;
    switch (id) {
      case 1: // 蛋糕定制 → 全部商品
        wx.switchTab({ url: '/pages/goods/goods' });
        break;
      case 2: // 热门款式 → 全部商品
        wx.switchTab({ url: '/pages/goods/goods' });
        break;
      case 3: // 场景蛋糕 → 全部商品（分类）
        wx.switchTab({ url: '/pages/goods/goods' });
        break;
      case 4: // 礼盒套装 → 全部商品
        wx.switchTab({ url: '/pages/goods/goods' });
        break;
      case 5: // 在线咨询 → 客服（调起微信客服）
        wx.showToast({ title: '客服功能开发中', icon: 'none' });
        break;
      case 6: // 会员福利 → 我的页面
        wx.switchTab({ url: '/pages/my/my' });
        break;
    }
  },

  // 唤起地图导航
  goToMap: function() {
    const store = this.data.storeInfo;
    if (!store.coordinates) {
      wx.showToast({ title: '门店导航坐标待发布配置', icon: 'none' });
      return;
    }
    wx.openLocation({
      latitude: store.coordinates.latitude,
      longitude: store.coordinates.longitude,
      name: store.name,
      address: store.address
    });
  }
});
