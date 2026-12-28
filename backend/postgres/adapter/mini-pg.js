'use strict';

const { randomBytes } = require('node:crypto');
const op = Symbol('operator');
const command = Object.fromEntries(['and','or','lt','gt','lte','in','inc'].map(name =>
  [name, value => ({ [op]: name, value })]));


function filter(obj) {
  if (['and','or'].includes(obj[op])) return [obj[op], obj.value.map(filter)];
  if (obj[op]) throw new Error('Invalid expression');
  return ['and', Object.entries(obj).map(([key, value]) => {
    if (value === undefined) throw new Error('Missing value');
    return value?.[op] ? [value[op], key, value.value] : ['eq', key, value];
  })];
}

function query(table, run, state = {}) {
  const next = patch => query(table, run, { ...state, ...patch });
  const where = () => state.id ? ['eq','_id',state.id] : state.criteria && filter(state.criteria);
  async function save(data, replace) {
    const { _id, ...body } = data;
    const id = replace ? state.id : (_id ?? randomBytes(16).toString('hex'));
    if (!id || (_id !== undefined && _id !== id)) throw new Error('Invalid row id');
    await run({ table, action: replace ? 'set' : 'add', id, body });
    return { _id: id };
  }
  return {
    where: criteria => next({ criteria }),
    doc(id) {
      if (typeof id !== 'string' || !id) throw new Error('Invalid row id');
      return next({ id });
    },
    orderBy: (key, dir) => next({ order: [...(state.order || []), [key, dir]] }),
    limit(size) {
      if (!Number.isSafeInteger(size) || size < 1 || size > 1000) throw new Error('Invalid limit');
      return next({ size });
    },
    async get() {
      const rows = await run({ table, action:'get', where:where(), order:state.order, size:state.size });
      if (!Array.isArray(rows)) throw new Error('Invalid RPC rows');
      return { data: state.id ? (rows[0] || null) : rows };
    },
    add: ({ data }) => save(data, false),
    set: ({ data }) => save(data, true),
    async update({ data }) {
      const body = { ...data };
      delete body._id;
      const inc = Object.create(null);
      for (const [key, val] of Object.entries(body)) {
        if (val?.[op] !== 'inc') continue;
        if (!Number.isSafeInteger(val.value)) throw new Error('Invalid increment');
        inc[key] = val.value;
        delete body[key];
      }
      const updated = await run({ table, action:'update', where:where(), body, inc });
      return { stats: { updated } };
    },
    async remove() {
      const removed = await run({ table, action:'remove', where:where() });
      return { stats: { removed } };
    }
  };
}

function transport(env) {
  return async batch => {
    const { MP_RPC_ENABLED, MP_RPC_SECRET, MP_RPC_PUBLISHABLE_KEY: key } = process.env;
    if (MP_RPC_ENABLED !== 'true' || !/^[a-z0-9-]+$/.test(env || '') ||
        !key || !/^[a-f0-9]{64}$/.test(MP_RPC_SECRET || '')) throw new Error('RPC disabled');
    const url = 'https://' + env + '.api.tcloudbasegateway.com/v1/rdb/rest/rpc/sugar_half_rpc_v1';
    const response = await fetch(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: { 'Content-Type':'application/json', Authorization:'Bearer ' + key },
      body: JSON.stringify({ p_token: MP_RPC_SECRET, p_batch: batch })
    });
    const result = await response.json();
    if (!response.ok) throw Object.assign(new Error('RPC failed'), { code: result?.code });
    return result;
  };
}

function database(names, invoke) {
  const allowed = new Set(names);
  async function send(ops, expected = [], preview = false) {
    try {
      const rows = await invoke({ ops, expected, preview });
      if (!Array.isArray(rows) || rows.length !== ops.length) throw new Error('Invalid RPC result');
      return rows.at(-1);
    } catch (error) {
      // CloudBase REST prefixes database error codes. Local PostgreSQL returns SQLSTATE.
      const duplicate = error.code === '23505' || error.code === 'DATABASE_23505';
      throw Object.assign(new Error(duplicate ? 'duplicate key' : '数据库请求失败'), {
        code: duplicate ? 'DATABASE_DUPLICATE_KEY' : 'MINI_RPC_ERROR'
      });
    }
  }
  function scope(run) {
    return { collection(name) {
      if (!allowed.has(name) || !/^[a-z][a-z0-9_]*$/.test(name)) throw new Error('Invalid table');
      return query('mp_' + name, run);
    } };
  }
  return {
    ...scope(item => send([item])), command,
    RegExp({ regexp, options }) {
      if (options !== 'i') throw new Error('Unsupported search');
      return { [op]: 'literal', value: regexp.replace(/\\(.)/g, '$1') };
    },
    async startTransaction() {
      const ops = [], expected = [];
      let closed = false, queue = Promise.resolve();
      // Preview in rollback-only subtransactions. Replay once under lock at commit.
      const tx = scope(async item => {
        if (closed) throw new Error('Transaction closed');
        const snapshot = JSON.parse(JSON.stringify(item));
        queue = queue.then(async () => {
          ops.push(snapshot);
          const result = await send(ops, expected, true);
          expected.push(JSON.parse(JSON.stringify(result)));
          return result;
        });
        return queue;
      });
      return { ...tx,
        async commit() {
          if (closed) throw new Error('Transaction closed');
          closed = true;
          await queue;
          if (ops.length) await send(ops, expected);
        },
        async rollback() { closed = true; await queue.catch(() => {}); }
      };
    }
  };
}
module.exports = { database, transport };
