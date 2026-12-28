'use strict';

// 文档式数据库替身。提交时检测其他事务已写入，避免模拟环境中静默覆盖旧快照。
function createDb(seed = {}) {
  let state = structuredClone(seed), version = 0, sequence = 0;
  const command = Object.fromEntries(['lt','lte','gt','gte','in','inc','and','or'].map(op => [op, value => ({ op, value })]));
  function matches(row, where) {
    if (where.op === 'and') return where.value.every(filter => matches(row, filter));
    if (where.op === 'or') return where.value.some(filter => matches(row, filter));
    return Object.entries(where).every(([key, value]) => {
      const a = row[key], b = value?.value;
      switch (value?.op) {
        case 'lt': return a < b;
        case 'lte': return a <= b;
        case 'gt': return a > b;
        case 'gte': return a >= b;
        case 'in': return b.includes(a);
        default: return a === value;
      }
    });
  }
  function scope(current, change) {
    return { collection(name) {
      const rows = () => current()[name] ||= [];
      function query(filter = {}, order = [], size = 1000, id) {
        const select = () => rows().filter(row => matches(row, filter)).sort((a,b) => {
          for (const [key, dir] of order) {
            if (a[key] !== b[key]) return (a[key] < b[key] ? -1 : 1) * (dir === 'desc' ? -1 : 1);
          }
          return a._id.localeCompare(b._id);
        }).slice(0, size);
        return {
          doc: key => query({ _id: key }, [], 1, key),
          where: criteria => query(criteria), orderBy: (key, dir) => query(filter, [...order, [key, dir]], size),
          limit: cap => query(filter, order, cap),
          async get() { return { data: structuredClone(id ? select()[0] || null : select()) }; },
          async add({data}) {
            const key = data._id || 'row-' + ++sequence;
            if (rows().some(x => x._id === key)) throw Object.assign(new Error('duplicate key'), {code:'DATABASE_DUPLICATE_KEY'});
            rows().push({...structuredClone(data),_id:key});
            change();
            return {_id:key};
          },
          async set({data}) {
            const i = rows().findIndex(x => x._id === id);
            rows()[i < 0 ? rows().length : i] = {...structuredClone(data),_id:id};
            change();
            return {_id:id};
          },
          async update({data}) {
            const selected = select();
            for (const row of selected) for (const [k,v] of Object.entries(data)) {
              row[k] = v?.op === 'inc' ? (row[k] || 0) + v.value : structuredClone(v);
            }
            if (selected.length) change();
            return {stats:{updated:selected.length}};
          },
          async remove() {
            const selected = select();
            current()[name] = rows().filter(x => !selected.includes(x));
            if (selected.length) change();
            return {stats:{removed:selected.length}};
          }
        };
      }
      return query();
    } };
  }
  return {
    command, rows: name => state[name] ||= [],
    ...scope(() => state, () => version++),
    async startTransaction() {
      const snapshot = structuredClone(state), initial = version;
      let closed = false, dirty = false;
      return {
        ...scope(() => snapshot, () => { dirty = true; }),
        async commit() {
          if (closed || initial !== version) throw new Error('transaction conflict');
          if (dirty) { state = snapshot; version++; }
          closed = true;
        },
        async rollback() { closed = true; }
      };
    }
  };
}

module.exports = { createDb };
