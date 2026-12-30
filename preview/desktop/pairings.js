'use strict';

const categories = require('../../miniprogram/constants/catalog-categories');
const { MAX_RULES, MAX_LIMIT, normalizePairings } = require('../../miniprogram/utils/cart-pairings');
const conditions = [{id:'', name:'始终优先'}, ...categories.map(c => ({id:c.id, name:'车内有' + c.name}))];
const perPage = 6;
const onSale = item => item && item.status === 1 && !item.archived;

function node(parent, cls, label, tag = 'div') {
  const el = document.createElement(tag);
  el.className = 'pairing-' + cls;
  if (label != null) el.textContent = label;
  parent.appendChild(el);
  return el;
}

function button(parent, cls, label, click, hint) {
  const el = node(parent, cls, label, 'button');
  if (hint) el.setAttribute('aria-label', hint);
  el.onclick = click;
  return el;
}

function select(parent, cls, label, options) {
  const el = node(parent, cls, null, 'select');
  el.setAttribute('aria-label', label);
  for (const {id,name} of options) node(el,'option',name,'option').value = id;
  return el;
}

function mountPairings(root, actions, {store, image, toast, preview}) {
  let version, original, draft, names, products, page = 1, saving = false;
  const dirty = () => JSON.stringify(draft) !== original;
  const status = node(actions, 'status');
  status.setAttribute('role', 'status');
  const show = button(actions, 'preview desk-btn', '查看购物车', () => preview('cart'));
  const save = button(actions, 'save desk-btn primary', '保存设置', submit);
  const box = node(root, 'editor');
  const settings = node(box, 'settings desk-panel');
  const enabled = button(settings, 'enabled', '', () => {
    draft.enabled = !draft.enabled;
    updateState();
  }, '在购物车显示搭配购买');
  enabled.setAttribute('role','switch');
  const size = node(settings, 'quantity', '最多展示', 'label');
  const limit = select(size, 'limit', '推荐数量', Array.from({length:MAX_LIMIT}, (_,i) => ({id:i+1,name:(i+1)+' 款'})));
  limit.onchange = () => { draft.limit = Number(limit.value); updateState(); };
  const note = node(settings, 'note');
  const alert = node(box, 'alert');
  alert.setAttribute('role','alert');
  const error = node(alert, 'error');
  button(alert, 'reload desk-btn', '重新载入', () => {
    if (!saving && (!dirty() || window.confirm('重新载入会放弃本次修改，确定继续吗？'))) load();
  });

  const columns = node(box, 'columns');
  const picker = node(columns, 'picker desk-panel');
  node(picker, 'heading', '选择搭配商品', 'h2');
  const search = node(picker,'search',null,'input');
  search.type = 'search';
  search.placeholder = '搜索已上架商品名称或编号';
  search.setAttribute('aria-label',search.placeholder);
  const addTo = node(picker, 'condition', '推荐条件', 'label');
  const category = select(addTo,'category','新增规则的推荐条件', conditions);
  const list = node(picker, 'list');
  const pages = node(picker, 'pages');
  search.oninput = () => { page = 1; drawProducts(); };
  category.onchange = drawProducts;

  const rules = node(columns, 'rules desk-panel');
  const head = node(rules, 'heading', '推荐顺序', 'h2');
  const count = node(head, 'count');
  node(rules, 'note', '先展示「始终优先」的商品，再按车内分类匹配。同组内越靠前越优先。');
  const ordered = node(rules, 'ordered');

  function warn(message) {
    error.textContent = message;
    alert.hidden = !message;
  }

  function updateState() {
    enabled.setAttribute('aria-checked',String(draft.enabled));
    enabled.textContent = draft.enabled ? '搭配购买已开启' : '搭配购买已关闭';
    limit.value = String(draft.limit);
    note.textContent = draft.enabled ? '不足时依次用加价购、顾客偏好和热销商品补齐，自动跳过车内同款。' :
      '关闭后，购物车将隐藏整栏推荐，已设置的规则仍会保留。';
    box.inert = saving;
    const changed = dirty();
    status.textContent = saving ? '正在保存…' : changed ? '有未保存的修改' : '';
    show.disabled = saving || changed;
    show.title = changed ? '请先保存设置' : '查看顾客购物车';
    save.disabled = saving || !changed;
  }

  function product(parent, row, name) {
    const group = node(parent, 'product');
    if (row?.imageUrl) {
      const photo = node(group, 'photo', null, 'img');
      photo.alt = '';
      photo.src = image(row.imageUrl);
    }
    const caption = node(group, 'caption');
    node(caption, 'name', name).title = name;
    if (!onSale(row)) node(caption,'missing','已下架或已删除');
    else {
      const type = categories.find(c => c.id === row.category)?.name || '';
      node(caption, 'meta', type + '  ¥' + (row.priceCents / 100).toFixed(2));
    }
  }

  function drawProducts() {
    const query = search.value.trim().toLowerCase();
    const matches = Array.from(products.values()).filter(row => onSale(row) &&
      [row.name,row.goodsId].some(value => String(value).toLowerCase().includes(query)));
    const total = Math.max(1, Math.ceil(matches.length / perPage));
    page = Math.min(page,total);
    list.replaceChildren();
    pages.replaceChildren();
    if (!matches.length) {
      node(list, 'empty', query ? '没有匹配的上架商品，请换个关键词。' : '暂无商品，请先在商品管理中上架。');
      return;
    }
    for (const row of matches.slice((page-1)*perPage, page*perPage)) {
      const entry = node(list,'entry');
      product(entry,row,row.name);
      const goodsId = row.goodsId;
      const added = draft.rules.some(r => r.goodsId === goodsId && r.category === category.value);
      const add = button(entry,'add',added ? '已添加' : '＋ 添加',() => {
        draft.rules.push({goodsId, category:category.value});
        draw();
      }, (added ? '已添加' : '添加') + row.name);
      add.disabled = added || draft.rules.length >= MAX_RULES;
    }
    button(pages,'prev','上一页',() => { page--; drawProducts(); }).disabled = page <= 1;
    node(pages,'page',page + ' / ' + total);
    button(pages,'next','下一页',() => { page++; drawProducts(); }).disabled = page >= total;
  }

  function drawRules() {
    const rows = draft.rules;
    // 两种条件分别排序。同组内的相对顺序即商家设置的优先级。
    rows.sort((a,b) => Number(!!a.category) - Number(!!b.category));
    ordered.replaceChildren();
    count.textContent = rows.length + ' / ' + MAX_RULES + ' 条';
    if (!rows.length) {
      const empty = node(ordered,'empty');
      node(empty,'title','还没有指定搭配商品');
      node(empty,'note','选择推荐条件后，点击商品旁的「添加」。');
    }
    rows.forEach((rule,index) => {
      const item = products.get(rule.goodsId);
      const name = item?.name || names[rule.goodsId] || '已删除的商品';
      const entry = node(ordered, 'rule');
      node(entry,'rank',index+1);
      product(entry,item,name);
      const condition = select(entry,'trigger',name+'的推荐条件',conditions);
      condition.value = rule.category;
      condition.onchange = () => {
        if (rows.some(other => other !== rule && other.goodsId === rule.goodsId && other.category === condition.value)) {
          condition.value = rule.category;
          return toast('该商品已设置相同条件');
        }
        rule.category = condition.value;
        draw();
      };
      const controls = node(entry,'controls');
      for (const [step,cls,label] of [[-1,'up','上移'],[1,'down','下移']]) {
        const target = index + step;
        const move = button(controls,cls,label,() => {
          [rows[index], rows[target]] = [rows[target], rows[index]];
          draw();
        },label+name);
        move.disabled = !rows[target] || !!rows[target].category !== !!rule.category;
      }
      button(controls,'remove','移除',() => { rows.splice(index,1); draw(); },'移除'+name);
    });
  }

  function draw() {
    drawRules();
    drawProducts();
    updateState();
  }

  function load(snapshot = store.pairings()) {
    version = snapshot.version;
    names = snapshot.names;
    draft = structuredClone(snapshot.config);
    products = new Map(store.products().map(item => [item.goodsId,item]));
    warn('');
    drawRules();
    drawProducts();
    original = JSON.stringify(draft);
    updateState();
  }

  async function submit() {
    if (saving || !dirty()) return;
    saving = true;
    updateState();
    try {
      await store.savePairings(normalizePairings(draft),version);
      load();
      toast('购物车推荐已保存');
    } catch (e) {
      warn(e.message || '保存失败，请稍后重试');
      alert.scrollIntoView?.({block:'nearest'});
    } finally {
      saving = false;
      updateState();
    }
  }

  load();
  return {
    dirty,
    canLeave() {
      if (saving) { toast('正在保存，请稍候'); return false; }
      return !dirty() || window.confirm('推荐设置尚未保存，确定放弃并离开吗？');
    },
    refresh() {
      if (saving) return;
      const latest = store.pairings();
      if (!dirty()) return load(latest);
      if (version !== latest.version) warn('其他管理员更新了购物车推荐。本次修改已保留，请重新载入后核对。');
      products = new Map(store.products().map(item => [item.goodsId,item]));
      draw();
    }
  };
}

module.exports = { mountPairings };
