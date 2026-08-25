// pages/cart/cart.js
// 规格只使用云端商品 DTO，不在客户端提供购买兜底。
const SPEC_KEYS = ['size', 'filling', 'card', 'candle', 'mention', 'packaging', 'cream'];
const PREFERRED_DEFAULTS = {
  card: '不需要',
  candle: '数字蜡烛',
  mention: '不需要',
  packaging: '礼盒',
  cream: '无需增量'
};

function optionName(option) {
  return typeof option === 'string' ? option : option && option.name;
}

function isSelectableSpec(spec, specConfig) {
  return Boolean(spec && specConfig && SPEC_KEYS.every(key => (
    typeof spec[key] === 'string' &&
    Array.isArray(specConfig[key]) &&
    specConfig[key].some(option => optionName(option) === spec[key])
  )));
}

Page({
  data: {
    cartItems: [],
    recommendItems: [],
    allChecked: false,
    totalPrice: 0,
    selectedCount: 0,
    loading: false,

    // 规格选项（复用 goods.js 的规格数据）
    specOptions: {},

    // 规格弹窗状态
    showSpecPopup: false,
    currentEditItem: null,
    selectedSpec: {},
    currentSpecCore: '',
    currentSpecExtra: '',
    editTotalPrice: 0,
    isRecommendAdd: false,
    checkoutRequestId: ''
  },

  onLoad: function() {
    this.loadCartData();
  },

  onShow: function() {
    this.loadCartData();
  },

  // 加载购物车数据（从云数据库）
  loadCartData: function() {
    wx.showLoading({ title: '加载中...' });

    // 并行加载购物车和推荐商品
    Promise.all([
      this.callGetCartList(),
      this.callGetRecommendGoods()
    ]).catch(err => {
      console.error('[cart] [loadCartData] 失败:', err);
    }).finally(() => {
      wx.hideLoading();
    });
  },

  callGetCartList: function() {
    return wx.cloud.callFunction({
      name: 'getCartList',
      data: {}
    }).then(res => {
      const result = res && res.result;
      if (result && result.success) {
        this.convertToTempUrls(result.data);
      } else {
        throw new Error(result && result.errMsg ? result.errMsg : '购物车加载失败');
      }
    });
  },

  callGetRecommendGoods: function() {
    return wx.cloud.callFunction({
      name: 'getRecommendGoods'
    }).then(res => {
      const result = res && res.result;
      if (result && result.success) {
        this.setData({ recommendItems: result.data });
      } else {
        throw new Error(result && result.errMsg ? result.errMsg : '推荐商品加载失败');
      }
    });
  },

  // 解析规格字符串为核心规格和附加选项
  parseSpec: function(specStr) {
    if (!specStr) return { coreSpec: '', extraSpec: '' };
    const parts = specStr.split(' · ');
    // coreSpec: 尺寸 + 夹心（前两项）
    const coreSpec = parts.slice(0, 2).join(' · ');
    // extraSpec: 其余选项（从第3项开始）
    const extraSpec = parts.slice(2).join(' · ');
    return { coreSpec, extraSpec };
  },

  // 解析规格字符串为 selectedSpec 对象（用于回显弹窗选项）
  parseSpecToSelectedSpec: function(specStr) {
    if (!specStr) return null;
    const parts = specStr.split(' · ');
    if (parts.length !== SPEC_KEYS.length || parts.some(part => !part)) return null;
    return {
      size: parts[0],
      filling: parts[1],
      card: parts[2],
      candle: parts[3],
      mention: parts[4],
      packaging: parts[5],
      cream: parts[6]
    };
  },

  createDefaultSpec: function(specOptions) {
    return SPEC_KEYS.reduce((result, key) => {
      const options = specOptions[key] || [];
      const preferred = PREFERRED_DEFAULTS[key];
      const preferredOption = options.find(option => optionName(option) === preferred);
      result[key] = optionName(preferredOption || options[0]) || '';
      return result;
    }, {});
  },

  // 计算当前规格的总价
  calcEditTotalPrice: function() {
    const item = this.data.currentEditItem;
    if (!item) return 0;
    const { selectedSpec, specOptions } = this.data;
    let totalCents = Number.isSafeInteger(item.basePriceCents)
      ? item.basePriceCents
      : Math.round(Number(item.basePrice || item.price || 0) * 100);
    const sizeOpt = specOptions.size.find(s => s.name === selectedSpec.size);
    if (sizeOpt) totalCents += Number.isSafeInteger(sizeOpt.priceDeltaCents) ? sizeOpt.priceDeltaCents : Math.round(Number(sizeOpt.price || 0) * 100);
    const packOpt = specOptions.packaging.find(p => p.name === selectedSpec.packaging);
    if (packOpt) totalCents += Number.isSafeInteger(packOpt.priceDeltaCents) ? packOpt.priceDeltaCents : Math.round(Number(packOpt.price || 0) * 100);
    const creamOpt = specOptions.cream.find(c => c.name === selectedSpec.cream);
    if (creamOpt) totalCents += Number.isSafeInteger(creamOpt.priceDeltaCents) ? creamOpt.priceDeltaCents : Math.round(Number(creamOpt.price || 0) * 100);
    const total = (totalCents / 100).toFixed(2);
    this.setData({ editTotalPrice: total });
    return total;
  },

  // 转换云存储URL为临时链接
  convertToTempUrls: function(items, listType) {
    const fileIDs = items
      .filter(item => item.imageUrl && item.imageUrl.startsWith('cloud://'))
      .map(item => item.imageUrl);

    if (fileIDs.length === 0) {
      const list = items.map(item => {
        const { coreSpec, extraSpec } = this.parseSpec(item.spec);
        return {
          ...item,
          displayUrl: item.imageUrl || '',
          coreSpec,
          extraSpec
        };
      });
      if (listType === 'recommend') {
        this.setData({ recommendItems: list });
      } else {
        this.setData({ cartItems: list });
        this.calculateTotal();
      }
      return;
    }

    wx.cloud.getTempFileURL({
      fileList: fileIDs,
      success: res => {
        const fileList = res.fileList;
        const urlMap = {};

        fileList.forEach(file => {
          if (file.status === 0) {
            urlMap[file.fileID] = file.tempFileURL;
          } else {
            urlMap[file.fileID] = file.fileID;
          }
        });

        const updatedList = items.map(item => {
          const { coreSpec, extraSpec } = this.parseSpec(item.spec);
          return {
            ...item,
            displayUrl: urlMap[item.imageUrl] || item.imageUrl || '',
            coreSpec,
            extraSpec
          };
        });

        if (listType === 'recommend') {
          this.setData({ recommendItems: updatedList });
        } else {
          this.setData({ cartItems: updatedList });
          this.calculateTotal();
        }
      },
      fail: err => {
        console.error('[cart] [getTempFileURL] 失败:', err);
        const list = items.map(item => {
          const { coreSpec, extraSpec } = this.parseSpec(item.spec);
          return { ...item, coreSpec, extraSpec };
        });
        if (listType === 'recommend') {
          this.setData({ recommendItems: list });
        } else {
          this.setData({ cartItems: list });
          this.calculateTotal();
        }
      }
    });
  },

  // 点击商品卡片 → 打开规格弹窗
  onItemTap: function(e) {
    const id = e.currentTarget.dataset.id;
    const item = this.data.cartItems.find(item => item._id === id);
    if (!item) return;

    // 解析现有规格为 selectedSpec
    if (!item.specConfig) {
      wx.showToast({ title: '商品规格已变更，请刷新后重试', icon: 'none' });
      return;
    }
    const specOptions = item.specConfig;
    const parsedSpec = item.specData || this.parseSpecToSelectedSpec(item.spec);
    if (!isSelectableSpec(parsedSpec, specOptions) || !Number.isSafeInteger(item.currentBasePriceCents)) {
      wx.showToast({ title: '当前规格已失效，请删除后重新选购', icon: 'none' });
      return;
    }
    const selectedSpec = parsedSpec;
    const coreSpec = `${selectedSpec.size} · ${selectedSpec.filling}`;
    const extraSpec = `${selectedSpec.card} · ${selectedSpec.candle} · ${selectedSpec.mention} · ${selectedSpec.packaging} · ${selectedSpec.cream}`;

    const editableItem = { ...item, basePriceCents: item.currentBasePriceCents };

    this.setData({
      showSpecPopup: true,
      currentEditItem: editableItem,
      specOptions,
      selectedSpec,
      currentSpecCore: coreSpec,
      currentSpecExtra: extraSpec,
      editTotalPrice: Number.isSafeInteger(item.priceCents) ? (item.priceCents / 100).toFixed(2) : Number(item.price || 0).toFixed(2),
      isRecommendAdd: false
    });
    this.calcEditTotalPrice();
  },

  // 点击推荐商品卡片 → 打开规格弹窗（加入购物车模式）
  onRecommendItemTap: function(e) {
    const goodsId = e.currentTarget.dataset.goodsId;
    const item = this.data.recommendItems.find(g => g.goodsId === goodsId);
    if (!item) return;

    if (!item.specConfig) {
      wx.showToast({ title: '商品规格暂不可用', icon: 'none' });
      return;
    }
    const specOptions = item.specConfig;
    const selectedSpec = this.createDefaultSpec(specOptions);
    if (!isSelectableSpec(selectedSpec, specOptions)) {
      wx.showToast({ title: '商品规格配置不完整', icon: 'none' });
      return;
    }
    const coreSpec = `${selectedSpec.size} · ${selectedSpec.filling}`;
    const extraSpec = `${selectedSpec.card} · ${selectedSpec.candle} · ${selectedSpec.mention} · ${selectedSpec.packaging} · ${selectedSpec.cream}`;

    this.setData({
      showSpecPopup: true,
      currentEditItem: item,
      specOptions,
      isRecommendAdd: true,
      selectedSpec,
      currentSpecCore: coreSpec,
      currentSpecExtra: extraSpec,
      editTotalPrice: Number.isSafeInteger(item.priceCents) ? (item.priceCents / 100).toFixed(2) : item.price
    });
  },

  // 点击规格弹窗选项
  onSpecOptionTap: function(e) {
    const { spec, name, price } = e.currentTarget.dataset;
    const selectedSpec = { ...this.data.selectedSpec, [spec]: name };
    const coreSpec = `${selectedSpec.size} · ${selectedSpec.filling}`;
    const extraSpec = `${selectedSpec.card} · ${selectedSpec.candle} · ${selectedSpec.mention} · ${selectedSpec.packaging} · ${selectedSpec.cream}`;

    this.setData({ selectedSpec, currentSpecCore: coreSpec, currentSpecExtra: extraSpec });
    this.calcEditTotalPrice();
  },

  // 关闭规格弹窗
  onCloseSpecPopup: function() {
    this.setData({ showSpecPopup: false });
  },

  // 确认修改规格 / 加入购物车
  onConfirmSpecEdit: function() {
    const { currentEditItem, selectedSpec, editTotalPrice, isRecommendAdd } = this.data;
    if (!currentEditItem) return;

    if (isRecommendAdd) {
      // 推荐商品点击"加入购物车" → 新增商品到购物车
      const newItem = {
        goodsId: currentEditItem.goodsId,
        spec: selectedSpec,
        quantity: 1
      };

      wx.cloud.callFunction({
        name: 'syncCart',
        data: { items: [newItem] },
        success: res => {
          if (res.result.success) {
            wx.showToast({ title: '已加入购物车', icon: 'success' });
            this.setData({ showSpecPopup: false, isRecommendAdd: false });
            this.loadCartData();
          } else {
            wx.showToast({ title: res.result.errMsg, icon: 'none' });
          }
        },
        fail: err => {
          console.error('[cart] [onConfirmSpecEdit] 失败:', err);
          wx.showToast({ title: '添加失败', icon: 'none' });
        }
      });
    } else {
      // 购物车商品点击"确认修改" → 仅更新规格和价格，数量不变
      const updatedItem = {
        _id: currentEditItem._id,
        spec: selectedSpec,
        quantity: currentEditItem.quantity
      };

      wx.cloud.callFunction({
        name: 'syncCart',
        data: { items: [updatedItem] },
        success: res => {
          if (res.result.success) {
            wx.showToast({ title: '规格已更新', icon: 'success' });
            this.setData({ showSpecPopup: false, checkoutRequestId: '' });
            this.loadCartData();
          } else {
            wx.showToast({ title: res.result.errMsg, icon: 'none' });
          }
        },
        fail: err => {
          console.error('[cart] [onConfirmSpecEdit] 失败:', err);
          wx.showToast({ title: '更新失败', icon: 'none' });
        }
      });
    }
  },

  // 切换单个商品选中状态
  toggleCheck: function(e) {
    const id = e.currentTarget.dataset.id;
    const items = this.data.cartItems.map(item => {
      if (item._id === id) {
        item.checked = !item.checked;
      }
      return item;
    });
    this.setData({ cartItems: items, checkoutRequestId: '' });
    this.calculateTotal();
  },

  // 切换全选
  toggleAllCheck: function() {
    const allChecked = !this.data.allChecked;
    const items = this.data.cartItems.map(item => {
      item.checked = allChecked;
      return item;
    });
    this.setData({ cartItems: items, allChecked, checkoutRequestId: '' });
    this.calculateTotal();
  },

  // 数量减少
  decrease: function(e) {
    const id = e.currentTarget.dataset.id;
    let shouldRemove = false;
    let removeId = null;

    const items = this.data.cartItems.map(item => {
      if (item._id === id) {
        const newQty = item.quantity - 1;
        if (newQty < 1) {
          shouldRemove = true;
          removeId = id;
          return null;
        }
        item.quantity = newQty;
      }
      return item;
    }).filter(item => item !== null);

    this.setData({ cartItems: items, checkoutRequestId: '' });
    this.calculateTotal();

    if (shouldRemove) {
      this.removeItem(removeId);
    } else {
      this.updateSingleItem(id, items);
    }
  },

  // 数量增加
  increase: function(e) {
    const id = e.currentTarget.dataset.id;
    const items = this.data.cartItems.map(item => {
      if (item._id === id) {
        item.quantity += 1;
      }
      return item;
    });
    this.setData({ cartItems: items, checkoutRequestId: '' });
    this.calculateTotal();
    this.updateSingleItem(id, items);
  },

  // 移除商品（数量减到0）
  removeItem: function(id) {
    return wx.cloud.callFunction({
      name: 'syncCart',
      data: { deleteId: id }
    }).then(res => {
      if (!res.result || !res.result.success) {
        throw new Error(res.result && res.result.errMsg ? res.result.errMsg : '删除失败');
      }
    }).catch(err => {
        console.error('[cart] [removeItem] 失败:', err);
        wx.showToast({ title: '删除失败，已恢复购物车', icon: 'none' });
        this.loadCartData();
    });
  },

  // 计算总价（实时）
  calculateTotal: function() {
    let totalCents = 0;
    let count = 0;
    this.data.cartItems.forEach(item => {
      if (item.checked) {
        const priceCents = Number.isSafeInteger(item.priceCents) ? item.priceCents : Math.round(item.price * 100);
        totalCents += priceCents * item.quantity;
        count += item.quantity;
      }
    });
    this.setData({
      totalPrice: (totalCents / 100).toFixed(2),
      selectedCount: count
    });
  },

  // 同步单个商品到云端
  updateSingleItem: function(id, items) {
    const item = items.find(item => item._id === id);
    if (!item) return;

    return wx.cloud.callFunction({
      name: 'syncCart',
      data: {
        items: [{
          _id: item._id,
          spec: item.specData || item.spec,
          quantity: item.quantity
        }]
      }
    }).then(res => {
      if (!res.result || !res.result.success) {
        throw new Error(res.result && res.result.errMsg ? res.result.errMsg : '更新失败');
      }
    }).catch(err => {
        console.error('[cart] [updateSingleItem] 失败:', err);
        wx.showToast({ title: '更新失败，已恢复购物车', icon: 'none' });
        this.loadCartData();
    });
  },

  // 去结算
  goToCheckout: function() {
    if (this.data.loading) return;
    const selectedItems = this.data.cartItems.filter(item => item.checked);

    if (selectedItems.length === 0) {
      wx.showToast({ title: '请选择商品', icon: 'none' });
      return;
    }

    const requestId = this.data.checkoutRequestId || this.createCheckoutRequestId();
    this.setData({ loading: true, checkoutRequestId: requestId });

    wx.cloud.callFunction({
      name: 'quickOrder',
      data: {
        cartItemIds: selectedItems.map(item => item._id),
        requestId,
        fulfillmentType: 'STORE_PICKUP'
      },
      success: res => {
        this.setData({ loading: false });
        const result = res && res.result;
        if (result && result.success) {
          wx.showToast({ title: '订单创建成功', icon: 'success' });
          this.setData({ checkoutRequestId: '' });
          this.loadCartData();
        } else {
          wx.showToast({ title: result && result.errMsg ? result.errMsg : '结算失败', icon: 'none' });
        }
      },
      fail: err => {
        this.setData({ loading: false });
        console.error('[cart] [goToCheckout] 失败:', err);
        wx.showToast({ title: '结算失败', icon: 'none' });
      }
    });
  },

  createCheckoutRequestId: function() {
    const random = Math.random().toString(36).slice(2, 12);
    return `checkout_${Date.now().toString(36)}_${random}`;
  }
});
