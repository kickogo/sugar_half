'use strict';

const nodeKey = Symbol('wxmlKey');
const owner = Symbol('page');
const nativeTags = { image: 'img', switch: 'input', picker: 'select' };
const read = (value, scope) => typeof value === 'function' ? value(scope) : value;

// 展开同一层的条件链和循环。block 只创建作用域，不在页面中增加布局容器。
function* expand(nodes, scope, prefix = '') {
  let matched = false;
  for (const [index, node] of nodes.entries()) {
    const key = prefix + index;
    if (!node.tag) {
      yield { key, text: String(read(node, scope) ?? '') };
      continue;
    }
    const attrs = node.attrs;
    if ('wx:if' in attrs) matched = false;
    if (('wx:elif' in attrs || 'wx:else' in attrs) && matched) continue;
    if ('wx:if' in attrs || 'wx:elif' in attrs) {
      matched = !!read(attrs['wx:if'] ?? attrs['wx:elif'], scope);
      if (!matched) continue;
    }

    if ('wx:for' in attrs) {
      const items = read(attrs['wx:for'], scope) || [];
      for (const [i, item] of items.entries()) {
        const local = Object.create(scope);
        local[attrs['wx:for-item'] || 'item'] = item;
        local[attrs['wx:for-index'] || 'index'] = i;
        const id = attrs['wx:key'] === '*this' ? item : item?.[attrs['wx:key']];
        yield* entry(node, local, key + ':' + (id ?? i));
      }
    } else {
      yield* entry(node, scope, key);
    }
  }
}

function* entry(node, scope, key) {
  if (node.tag === 'block') yield* expand(node.children, scope, key + '/');
  else yield { node, key, scope };
}

// 复用同一模板位置和 wx:key 的节点，避免 setData 时重建输入框、滚动区和已加载的图片。
function children(parent, nodes, scope, context) {
  const document = parent.ownerDocument;
  const rows = [...expand(nodes, scope)];
  const keep = new Set(rows.map(row => row.key));
  const old = new Map();
  for (const child of Array.from(parent.childNodes)) {
    if (keep.has(child[nodeKey])) old.set(child[nodeKey], child);
    else child.remove();
  }
  let index = 0;
  for (const row of rows) {
    const { key, node } = row;
    let el = old.get(key);
    old.delete(key);
    if (!el) {
      el = node ? document.createElement(nativeTags[node.tag] || node.tag) : document.createTextNode('');
      el[nodeKey] = key;
    }
    if (el !== parent.childNodes[index]) parent.insertBefore(el, parent.childNodes[index] || null);
    if (node) update(el, node, row.scope, context);
    else if (el.nodeValue !== row.text) el.nodeValue = row.text;
    index++;
  }
  while (parent.childNodes.length > index) parent.lastChild.remove();
}

function textInput(el, attrs, emit) {
  el.disabled = !!attrs.disabled;
  el.placeholder = attrs.placeholder || '';
  el.inputMode = attrs.type === 'number' ? 'numeric' : 'text';
  if (attrs.maxlength != null) el.maxLength = Number(attrs.maxlength);
  let value = String(attrs.value ?? '');
  if (!el.composing && el.value !== value) el.value = value;

  // 中文输入法确认前不触发搜索，也不让异步 setData 覆盖候选文字。
  function send() {
    if (el.value === value) return;
    value = el.value;
    emit(attrs.bindinput, { value });
  }
  if (!el.oninput) {
    el.addEventListener('compositionstart', () => { el.composing = true; });
    el.addEventListener('compositionend', () => {
      el.composing = false;
      el.oninput({ isComposing: false });
    });
  }
  el.oninput = event => { if (!event.isComposing && !el.composing) send(); };
}

function picker(el, attrs, node, scope, emit) {
  const label = node.children[0];
  el.className = read(label.attrs.class, scope) || '';
  const items = attrs.range || [];
  const options = items.map(item => attrs['range-key'] ? item[attrs['range-key']] : item);
  const prompt = Number(attrs.value) < 0;
  if (prompt) options.unshift(read(label.children[0], scope));
  options.forEach((text, i) => {
    const option = el.children[i] || el.appendChild(el.ownerDocument.createElement('option'));
    option.disabled = prompt && !i;
    option.value = String(i - Number(prompt));
    if (option.textContent !== text) option.textContent = text;
  });
  while (el.children.length > options.length) el.lastChild.remove();
  el.value = String(attrs.value);
  el.disabled = !items.length || !!attrs.disabled;
  el.onchange = () => emit(attrs.bindchange, { value: Number(el.value) });
}

function swiper(el, current, change) {
  const slides = Array.from(el.children);
  slides.forEach((slide, i) => { slide.hidden = i !== current; });
  if (slides.length <= 1) return;
  const move = delta => {
    const next = current + delta;
    if (next >= 0 && next < slides.length) change(next);
  };
  for (const delta of [-1, 1]) {
    const button = el.ownerDocument.createElement('button');
    button.setAttribute('aria-label', delta < 0 ? '上一张' : '下一张');
    button.textContent = delta < 0 ? '‹' : '›';
    button.disabled = !slides[current + delta];
    button.onclick = () => move(delta);
    el.appendChild(button);
  }
  let start;
  el.tabIndex = 0;
  el.onkeydown = event => {
    if (event.key === 'ArrowLeft') move(-1);
    if (event.key === 'ArrowRight') move(1);
  };
  el.onpointerdown = event => { start = event.clientX; };
  el.onpointerup = event => {
    const distance = event.clientX - start;
    if (Math.abs(distance) > 35) move(distance < 0 ? 1 : -1);
  };
}

function update(el, node, scope, context) {
  const { page, wx, imageUrl } = context;
  const attrs = {};
  const dataset = {};
  for (const [key, binding] of Object.entries(node.attrs)) {
    if (key.startsWith('wx:')) continue;
    const value = read(binding, scope);
    attrs[key] = value;
    if (key.startsWith('data-')) {
      dataset[key.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())] = value;
      if (typeof value !== 'object') el.setAttribute(key, value);
    }
  }
  const emit = (method, detail = {}) => page[method]({ currentTarget: { dataset }, detail });
  if ('class' in attrs) el.className = attrs.class ?? '';
  if (attrs['aria-label']) el.setAttribute('aria-label', attrs['aria-label']);
  if (attrs.bindtap || attrs.catchtap) {
    el.onclick = event => {
      if (attrs.catchtap) event.stopPropagation();
      emit(attrs.catchtap || attrs.bindtap);
    };
    if (node.tag !== 'button') {
      el.setAttribute('role', 'button');
      el.tabIndex = 0;
      el.onkeydown = event => {
        if (event.target === el && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault();
          el.click();
        }
      };
    }
  }

  switch (node.tag) {
    case 'image': {
      const url = imageUrl(attrs.src);
      el.setAttribute('mode', attrs.mode);
      el.draggable = false;
      el.alt = attrs['aria-label'] || '';
      if (attrs['lazy-load']) el.loading = 'lazy';
      if (attrs.binderror) el.onerror = () => emit(attrs.binderror);
      if (url && url !== el.getAttribute('src')) el.setAttribute('src', url);
      if (!url) {
        el.removeAttribute('src');
        if (attrs.binderror) queueMicrotask(() => {
          if (el.isConnected && !el.getAttribute('src')) emit(attrs.binderror);
        });
      }
      return;
    }
    case 'input':
      return textInput(el, attrs, emit);
    case 'switch':
      el.type = 'checkbox';
      el.disabled = !!attrs.disabled;
      el.setAttribute('role', 'switch');
      el.setAttribute('aria-label', '设为默认地址');
      el.checked = !!attrs.checked;
      el.onchange = () => emit(attrs.bindchange, { value: el.checked });
      return;
    case 'picker':
      return picker(el, attrs, node, scope, emit);
    case 'scroll-view':
      if (attrs.bindscrolltolower) el.onscroll = () => {
        if (el.scrollHeight - el.scrollTop - el.clientHeight <= Number(attrs['lower-threshold'] ?? 50)) {
          emit(attrs.bindscrolltolower);
        }
      };
      break;
    case 'button':
      el.disabled = !!(attrs.disabled || attrs.loading);
      if (attrs.size) el.setAttribute('size', attrs.size);
      if (attrs.plain) el.setAttribute('plain', '');
      if (attrs['open-type']) {
        const action = attrs['open-type'] === 'contact' ? '联系客服' : '选择头像';
        el.onclick = () => wx.showToast({ title: '请在微信小程序中' + action, icon: 'none' });
      }
      break;
  }
  children(el, node.children, scope, context);
  if (node.tag === 'swiper') {
    swiper(el, page.data.currentImage || 0, current => emit(attrs.bindchange, { current }));
  }
}

function render(context) {
  const { root, template, page, productImage } = context;
  if (root[owner] !== page) {
    root.replaceChildren();
    root[owner] = page;
  }
  children(root, template, { ...page.data, productImage }, context);
}

module.exports = { render };
