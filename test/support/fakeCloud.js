'use strict';

const Module = require('module');

function deepClone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function createStore(initial) {
  const store = new Map();
  for (const [collectionName, documents] of Object.entries(initial || {})) {
    const collection = new Map();
    for (const document of documents) {
      collection.set(document._id, deepClone(document));
    }
    store.set(collectionName, collection);
  }
  return store;
}

function cloneStore(store) {
  const object = {};
  for (const [name, collection] of store.entries()) {
    object[name] = Array.from(collection.values());
  }
  return createStore(object);
}

function matches(document, criteria) {
  if (criteria && criteria.__command === 'and') {
    return criteria.conditions.every(condition => matches(document, condition));
  }
  if (criteria && criteria.__command === 'or') {
    return criteria.conditions.some(condition => matches(document, condition));
  }
  return Object.entries(criteria || {}).every(([key, expected]) => {
    if (expected && expected.__command === 'in') return expected.values.includes(document[key]);
    if (expected && expected.__command === 'lt') return document[key] < expected.value;
    if (expected && expected.__command === 'lte') return document[key] <= expected.value;
    if (expected && expected.__command === 'gt') return document[key] > expected.value;
    if (expected && expected.__command === 'regexp') {
      return new RegExp(expected.regexp, expected.options).test(String(document[key] || ''));
    }
    return document[key] === expected;
  });
}

function createDatabase(initial, options = {}) {
  let store = createStore(initial);
  let nextId = 1;
  let transactionTail = Promise.resolve();
  const command = {
    inc: value => ({ __command: 'inc', value }),
    in: values => ({ __command: 'in', values }),
    lt: value => ({ __command: 'lt', value }),
    lte: value => ({ __command: 'lte', value }),
    gt: value => ({ __command: 'gt', value }),
    and: conditions => ({ __command: 'and', conditions }),
    or: conditions => ({ __command: 'or', conditions })
  };

  function maybeFail(operation, collectionName, id) {
    if (options.failOn && options.failOn({ operation, collectionName, id })) {
      throw new Error(`Injected failure: ${operation} ${collectionName}/${id || ''}`);
    }
  }

  function collectionFor(targetStore, collectionName) {
    if (!targetStore.has(collectionName)) targetStore.set(collectionName, new Map());
    return targetStore.get(collectionName);
  }

  function applyUpdate(document, data) {
    const updated = { ...document };
    for (const [key, value] of Object.entries(data || {})) {
      if (value && value.__command === 'inc') {
        updated[key] = (Number(updated[key]) || 0) + value.value;
      } else {
        updated[key] = deepClone(value);
      }
    }
    return updated;
  }

  function collectionApi(targetStore, collectionName) {
    const documents = collectionFor(targetStore, collectionName);

    function queryApi(criteria) {
      let limitValue = Infinity;
      const orderings = [];
      return {
        limit(value) {
          limitValue = value;
          return this;
        },
        orderBy(field, direction) {
          orderings.push({ field, direction });
          return this;
        },
        async get() {
          const data = Array.from(documents.values())
            .filter(document => matches(document, criteria))
            .sort((left, right) => {
              for (const ordering of orderings) {
                if (left[ordering.field] === right[ordering.field]) continue;
                const result = left[ordering.field] < right[ordering.field] ? -1 : 1;
                return ordering.direction === 'desc' ? -result : result;
              }
              return 0;
            })
            .slice(0, limitValue);
          return { data: deepClone(data) };
        },
        async update({ data }) {
          let updated = 0;
          for (const [id, document] of documents.entries()) {
            if (!matches(document, criteria)) continue;
            maybeFail('update', collectionName, id);
            documents.set(id, applyUpdate(document, data));
            updated += 1;
          }
          return { stats: { updated } };
        },
        async remove() {
          let removed = 0;
          for (const [id, document] of Array.from(documents.entries())) {
            if (!matches(document, criteria)) continue;
            maybeFail('remove', collectionName, id);
            documents.delete(id);
            removed += 1;
          }
          return { stats: { removed } };
        }
      };
    }

    return {
      doc(id) {
        return {
          async get() {
            const document = documents.get(id);
            if (!document) throw new Error('Document not found');
            return { data: deepClone(document) };
          },
          async set({ data }) {
            maybeFail('set', collectionName, id);
            documents.set(id, { _id: id, ...deepClone(data) });
            return { _id: id };
          },
          async update({ data }) {
            const document = documents.get(id);
            if (!document) throw new Error('Document not found');
            maybeFail('update', collectionName, id);
            documents.set(id, applyUpdate(document, data));
            return { stats: { updated: 1 } };
          },
          async remove() {
            maybeFail('remove', collectionName, id);
            const removed = documents.delete(id) ? 1 : 0;
            return { stats: { removed } };
          }
        };
      },
      where: queryApi,
      orderBy() {
        return queryApi({});
      },
      async add({ data }) {
        const id = data._id || `generated_${nextId++}`;
        maybeFail('add', collectionName, id);
        documents.set(id, { _id: id, ...deepClone(data) });
        return { _id: id };
      }
    };
  }

  const database = {
    command,
    RegExp({ regexp, options: regexpOptions }) {
      return { __command: 'regexp', regexp, options: regexpOptions };
    },
    collection(name) {
      return collectionApi(store, name);
    },
    async startTransaction() {
      const predecessor = transactionTail;
      let releaseTransaction;
      const transactionDone = new Promise(resolve => { releaseTransaction = resolve; });
      transactionTail = predecessor.then(() => transactionDone);
      await predecessor;
      const transactionStore = cloneStore(store);
      let closed = false;
      function close() {
        closed = true;
        releaseTransaction();
      }
      return {
        collection(name) {
          if (closed) throw new Error('Transaction is closed');
          return collectionApi(transactionStore, name);
        },
        async commit() {
          if (closed) throw new Error('Transaction is closed');
          store = transactionStore;
          close();
        },
        async rollback() {
          if (!closed) close();
        }
      };
    },
    dump(name) {
      return deepClone(Array.from(collectionFor(store, name).values()));
    }
  };
  return database;
}

function createFakeCloud(initial, options = {}) {
  const database = createDatabase(initial, options);
  return {
    DYNAMIC_CURRENT_ENV: 'test',
    init() {},
    database: () => database,
    getWXContext: () => ({ OPENID: options.openid || 'user-a' }),
    _database: database
  };
}

function requireWithCloud(modulePath, fakeCloud) {
  const resolved = require.resolve(modulePath);
  delete require.cache[resolved];
  const originalLoad = Module._load;
  Module._load = function(request, parent, isMain) {
    if (request === 'wx-server-sdk') return fakeCloud;
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    return require(resolved);
  } finally {
    Module._load = originalLoad;
  }
}

module.exports = { createFakeCloud, requireWithCloud };
