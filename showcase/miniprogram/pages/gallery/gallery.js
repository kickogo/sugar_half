const works = [
  [8, '樱桃花环', '圆形蛋糕', '沿边缘排一圈红樱桃，让细细的果梗在粉色奶油上交错。'],
  [3, '草莓三角', '午茶小点', '用三角形的切面露出整排草莓，粉色与鲜红层层相间。'],
  [4, '草莓花边', '圆形蛋糕', '把浅粉色裱花一层层围在侧面，顶上的草莓留出一圈空白。'],
  [6, '樱桃小山', '午茶小点', '让柔和的波纹从顶部垂下，用一颗红樱桃收尾。'],
  [5, '彩色小舟', '午茶小点', '把粉、蓝、白三色排成一列，顶上用红樱桃串起节奏。'],
  [7, '花朵方格', '午茶小点', '草莓切片像花瓣一样铺开，每一格都可以试试不同的排列。']
].map(([id, name, category, note]) => ({ id, name, category, note, src: '/images/' + id + '.jpg' }))

const key = 'sugar-half.gallery.favorites.v1'
Page({
  data: { tabs: ['全部', '圆形蛋糕', '午茶小点', '收藏'], tab: 0, items: [], count: 0, current: null },
  onLoad() {
    let saved
    try { saved = wx.getStorageSync(key) } catch (_) {}
    this.saved = new Set(works.filter(w => Array.isArray(saved) && saved.includes(w.id)).map(w => w.id))
    this.refresh(0)
  },
  refresh(tab) {
    const items = works.filter(w => tab === 0 || (tab === 3 ? this.saved.has(w.id) : w.category === this.data.tabs[tab]))
    this.setData({ tab, count: this.saved.size, items: items.map(w => ({ ...w, liked: this.saved.has(w.id) })) })
  },
  filter(e) { this.refresh(Number(e.currentTarget.dataset.tab)) },
  toggle(e) {
    const id = Number(e.currentTarget.dataset.id)
    if (!works.some(w => w.id === id)) return
    const next = new Set(this.saved)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    try { wx.setStorageSync(key, Array.from(next)) } catch (_) {
      wx.showToast({ title: '收藏保存失败，请重试', icon: 'none' })
      return
    }
    this.saved = next
    this.refresh(this.data.tab)
    if (this.data.current) this.setData({ liked: next.has(this.data.current.id) })
  },
  open(e) {
    const current = works.find(w => w.id === Number(e.currentTarget.dataset.id))
    if (current) this.setData({ current, liked: this.saved.has(current.id) })
  },
  close() { this.setData({ current: null }) },
  noop() {}
})