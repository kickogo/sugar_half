'use strict';

// 只编译仓库内顾客页面实际使用的 WXML 子集。表达式在构建时写入脚本，
// 运行时只传入 Page.data、循环变量和 productImage，用户输入永远是数据。
const tags = new Set([
  'block', 'view', 'text', 'image', 'input', 'textarea', 'button', 'scroll-view', 'picker',
  'switch', 'swiper', 'swiper-item'
]);

function expression(source) {
  // 保留字符串与常量。缺失的可选字段（如旧订单的 routeSnapshot）读作 undefined。
  return source.replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|\.([$a-zA-Z_][\w$]*)|\[|[$a-zA-Z_][\w$]*/g, (word, field) => {
    if (word === '[') return '?.[';
    if (field) return '?.' + field;
    if (/^['"]|^(true|false|null|undefined)$/.test(word)) return word;
    return 's.' + word;
  });
}

function binding(value) {
  const parts = value.split(/\{\{([\s\S]*?)\}\}/);
  if (parts.length === 1) return JSON.stringify(value);
  // 单表达式保留类型，尤其是积分兑换页 data-item 的对象和菜单数字 ID。
  if (parts.length === 3 && !parts[0] && !parts[2]) return 's=>(' + expression(parts[1]) + ')';
  return 's=>[' + parts.map((part, i) => i % 2 ? expression(part) : JSON.stringify(part)).join(',') + "].join('')";
}

function attributes(source) {
  const attribute = /\s*([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/y;
  const values = [];
  source = source.trim();
  while (attribute.lastIndex < source.length) {
    const match = attribute.exec(source);
    if (!match) throw new Error('无法解析 WXML 属性 ' + source);
    const value = match[2] ?? match[3];
    values.push(JSON.stringify(match[1]) + ':' + (value === undefined ? 'true' : binding(value)));
  }
  return '{' + values.join(',') + '}';
}

function compile(wxml) {
  // 按引号识别标签边界，避免把 wx:if="{{count > 0}}" 中的比较符当成结束标签。
  const token = /<!--[\s\S]*?-->|<\/([\w-]+)\s*>|<([\w-]+)((?:"[^"]*"|'[^']*'|[^<>"'])*?)(\/?)>|((?:\{\{[\s\S]*?\}\}|[^{<]|\{(?!\{))+)/y;
  const stack = [{ children: [] }];
  while (token.lastIndex < wxml.length) {
    const offset = token.lastIndex;
    const match = token.exec(wxml);
    if (!match) throw new Error('无法解析 WXML ' + wxml.slice(offset, offset + 60));
    const [, close, tag, attrs, selfClosing, text] = match;
    const parent = stack.at(-1);
    if (close) {
      if (parent.tag !== close) throw new Error('不匹配的 WXML 结束标签 ' + close);
      stack.pop();
      stack.at(-1).children.push(parent.start + parent.children.join(',') + ']}');
    } else if (tag) {
      if (tag === 'wxs' && selfClosing && attrs.includes('module="productImage"')) continue;
      if (!tags.has(tag)) throw new Error('尚未支持的预览标签 ' + tag);
      const start = '{tag:' + JSON.stringify(tag) + ',attrs:' + attributes(attrs) + ',children:[';
      if (selfClosing) parent.children.push(start + ']}');
      else stack.push({ tag, start, children: [] });
    } else if (text?.trim()) {
      parent.children.push(binding(text));
    }
  }
  if (stack.length > 1) throw new Error('未闭合的 WXML 标签 ' + stack.at(-1).tag);
  return '[' + stack[0].children.join(',') + ']';
}

module.exports = { compile };
