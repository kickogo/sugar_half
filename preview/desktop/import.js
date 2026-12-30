'use strict';

const LIMIT = 50;
const HEADER = ['商品名称','价格(元)','分类','商品描述','主图文件名'];
const TEMPLATE = '\uFEFF' + HEADER.join(',') + '\r\n草莓鲜奶蛋糕,268.00,birthday,6寸草莓奶油蛋糕,草莓鲜奶蛋糕.jpg\r\n';
const normalize = text => text.normalize('NFC').trim().toLowerCase();
const basename = name => name.replace(/\.(jpe?g|png|webp)$/i, '');

// 只读本地表格，不根据表格中的链接下载图片。支持 Excel 的 UTF-8 BOM、双引号与换行。
function csvRecords(text) {
  const rows = [];
  let row = [], field = '', quoted = false, ended = false;
  const csv = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n') + '\n';
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (csv[i + 1] === '"') { field += '"'; i++; }
      else { quoted = false; ended = true; }
    } else if (c === ',' || c === '\n') {
      row.push(field.trim());
      field = '';
      ended = false;
      if (c === '\n') {
        if (row.some(Boolean)) rows.push(row);
        if (rows.length > LIMIT + 1) throw new Error('每次最多导入 50 件商品，请拆分表格。');
        row = [];
      }
    } else if (c === '"' && !field.trim() && !ended) {
      field = '';
      quoted = true;
    } else if (c === '"' || (ended && c.trim())) {
      throw new Error('第 ' + (rows.length + 1) + ' 行引号格式错误，请核对 CSV 文件。');
    } else field += c;
  }
  if (quoted) throw new Error('表格中有未闭合的双引号。');
  return rows;
}

function parseCSV(text, categories) {
  const [head, ...records] = csvRecords(text);
  const aliases = [
    ['商品名称','名称','name'], ['价格(元)','价格','基础价格(元)','售价','price'],
    ['分类','分类编号','商品分类','category'], ['商品描述','描述','desc'], ['主图文件名','图片文件名','主图','图片','image']
  ];
  const keys = (head || []).map(key => normalize(key).replace(/\s/g,'').replace(/（/g,'(').replace(/）/g,')'));
  const columns = aliases.map(names => keys.findIndex(k => names.includes(k)));
  if (columns[0] < 0 || columns[1] < 0) throw new Error('表头需包含商品名称和价格，请参考模板。');
  if (aliases.some(names => keys.filter(k => names.includes(k)).length > 1)) throw new Error('发现重复的表头，请核对列名。');
  if (!records.length) throw new Error('表格中没有商品，请填写后重新选择。');
  return records.map((fields,index) => {
    if (fields.length > keys.length) throw new Error('第 ' + (index + 2) + ' 行列数多于表头，请检查逗号。');
    const [name,price,category,desc,filename] = columns.map(i => fields[i] || '');
    const match = categories.find(c => c.id === category || c.name === category);
    return {name,price,category:category ? match?.id || '' : categories[0]?.id || '',
      desc:desc.replace(/\n/g,' '),filename,imageUrl:''};
  });
}

function cents(text) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) return null;
  const value = Number(match[1])*100 + Number((match[2] || '').padEnd(2,'0'));
  return Number.isSafeInteger(value) && value <= 10000000 ? value : null;
}

function validate(row, categories) {
  const errors = {};
  const bad = (s,n) => /[\u0000-\u001f\u007f]/.test(s) || Array.from(s.trim()).length > n;
  if (!row.name.trim() || bad(row.name,60)) errors.name = '名称需填 1 至 60 字';
  if (cents(row.price) === null) errors.price = '请填 0 至 100000 元，最多两位小数';
  if (!categories.some(c => c.id === row.category)) errors.category = '请选择分类';
  if (bad(row.desc,500)) errors.desc = '描述限 500 字';
  if (!row.imageUrl) errors.imageUrl = row.filename ? '未找到 ' + row.filename : '请补主图';
  return errors;
}

function prepare(rows, categories) {
  if (!rows.length || rows.length > LIMIT) throw new Error('请选择 1 至 50 件商品。');
  return rows.map((row,index) => {
    const errors = Object.values(validate(row,categories));
    if (errors.length) throw new Error('第 ' + (index+1) + ' 件商品，' + errors.join('，'));
    return {name:row.name.trim(), priceCents:cents(row.price), category:row.category,
      desc:row.desc.trim(), imageUrl:row.imageUrl};
  });
}

function matchImages(rows, images) {
  const unused = new Set(images.keys());
  for (const row of rows) {
    const wanted = normalize(row.filename || row.name);
    let key = images.has(wanted) ? wanted : '';
    if (!key && basename(wanted) === wanted) {
      const matches = [...images.keys()].filter(k => basename(k) === wanted);
      if (matches.length === 1) key = matches[0];
    }
    if (key) {
      row.imageUrl = images.get(key);
      row.filename = key;
      unused.delete(key);
    }
  }
  return unused.size;
}

function openImport(api) {
  if (document.querySelector('.import-dialog')) return;
  const categories = api.categories().filter(c => c.id && c.id !== 'all');
  const images = new Map();
  let rows = [], usingCSV = false, busy = false;
  const dialog = document.createElement('dialog');
  dialog.className = 'import-dialog';
  dialog.setAttribute('aria-labelledby','import-heading');
  // 固定模板。商品数据、文件名和错误提示均通过 DOM 的文本属性赋值。
  dialog.innerHTML = '<div class="import-head"><h2 id="import-heading">批量上传商品</h2>' +
    '<a class="import-template" download="甜讯商品导入模板.csv">↓ 下载 CSV 模板</a>' +
    '<button type="button" class="import-close" aria-label="关闭">×</button></div>' +
    '<div class="import-pickers">' +
    '<button class="import-pick import-pick-csv"><span class="import-icon">CSV</span><span><strong>选择商品表格</strong><small>使用 UTF-8 格式，最多 50 件</small></span></button>' +
    '<button class="import-pick import-pick-images"><span class="import-icon">＋</span><span><strong>选择多张主图</strong><small>支持 JPG、PNG、WebP</small></span></button></div>' +
    '<input type="file" class="import-csv" accept=".csv,text/csv" hidden>' +
    '<input type="file" class="import-images" multiple accept="image/jpeg,image/png,image/webp" hidden>' +
    '<div class="import-message" role="status"></div>' +
    '<div class="import-scroll"><div class="import-rows"></div></div>' +
    '<div class="import-foot"><span class="import-count" aria-live="polite"></span>' +
    '<button class="desk-btn import-cancel">取消</button><button class="desk-btn primary import-submit">确认导入</button></div>';
  const get = selector => dialog.querySelector(selector);
  const area = get('.import-rows'), note = get('.import-message'), submit = get('.import-submit');
  const csv = get('.import-csv'), photos = get('.import-images');
  get('.import-template').href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(TEMPLATE);
  document.body.append(dialog);
  const close = () => {
    dialog.close();
    dialog.remove();
  };
  get('.import-close').onclick = get('.import-cancel').onclick = () => { if (!busy) close(); };
  dialog.oncancel = event => { if (busy) event.preventDefault(); };
  dialog.onclose = () => dialog.remove();
  function message(text, error = false) {
    note.textContent = text;
    note.classList.toggle('import-warn',error);
  }
  function progress() {
    let invalid = 0;
    rows.forEach((row,i) => {
      const faults = validate(row,categories);
      const line = area.children[i + 1];
      for (const control of line.querySelectorAll('[data-key]')) {
        control.setAttribute('aria-invalid', Boolean(faults[control.dataset.key]));
      }
      const hint = line.querySelector('.import-fault');
      hint.textContent = Object.values(faults).join(' · ');
      if (hint.textContent) invalid++;
    });
    get('.import-count').textContent = rows.length ? '共 ' + rows.length + ' 件 · ' +
      (invalid ? invalid + ' 件待完善' : '已通过检查') : '导入后默认下架';
    submit.disabled = busy || !rows.length || !!invalid;
    submit.textContent = rows.length ? '导入 ' + rows.length + ' 件商品' : '确认导入';
  }
  async function run(work) {
    if (busy) return;
    busy = true;
    dialog.setAttribute('aria-busy','true');
    for (const el of dialog.querySelectorAll('button,input,select')) el.disabled = true;
    try { await work(); }
    catch (error) { message(error.message || '操作失败，请重试。',true); }
    finally {
      busy = false;
      dialog.removeAttribute('aria-busy');
      for (const el of dialog.querySelectorAll('button,input,select')) el.disabled = false;
      progress();
    }
  }
  function render() {
    area.replaceChildren();
    if (!rows.length) {
      usingCSV = false;
      images.clear();
      area.innerHTML = '<div class="import-empty"><strong>还没有待导入的商品</strong>' +
        '<span>选择 CSV 后，按表格里的主图文件名匹配图片。</span>' +
        '<span>也可以只选图片，直接在这里补充名称和价格。</span></div>';
    } else {
      area.innerHTML = '<div class="import-labels"><span>主图</span><span>商品名称</span><span>价格（元）</span><span>分类</span><span>描述（选填）</span></div>';
    }
    rows.forEach((row,i) => {
      const line = document.createElement('div');
      line.className = 'import-row';
      line.innerHTML = '<button class="import-thumbnail" data-key="imageUrl">＋</button>' +
        '<input class="import-name" data-key="name" placeholder="商品名称">' +
        '<input class="import-price" data-key="price" inputmode="decimal" placeholder="0.00">' +
        '<select class="import-category" data-key="category"></select>' +
        '<input class="import-desc" data-key="desc" placeholder="添加描述">' +
        '<button class="import-remove">移除</button><span class="import-fault"></span>' +
        '<input class="import-picture" type="file" accept="image/jpeg,image/png,image/webp" hidden>';
      const input = key => line.querySelector('.import-' + key);
      const thumbnail = input('thumbnail'), picker = input('picture');
      const label = '第 ' + (i+1) + ' 件商品';
      thumbnail.title = '选择或更换主图';
      thumbnail.setAttribute('aria-label',label+'主图');
      if (row.imageUrl) {
        const image = document.createElement('img');
        image.alt = row.name;
        image.src = api.image(row.imageUrl);
        thumbnail.replaceChildren(image);
      }
      thumbnail.onclick = () => picker.click();
      picker.onchange = () => {
        const file = picker.files[0];
        picker.value = '';
        if (file) run(async () => {
          const url = await api.readImage(file);
          row.imageUrl = url;
          row.filename = normalize(file.name);
          images.set(row.filename,url);
          render();
          message('主图已替换，确认导入后商品默认为下架。');
        });
      };
      input('category').add(new Option('请选择',''));
      for (const c of categories) input('category').add(new Option(c.name,c.id));
      for (const [index,key] of ['name','price','category','desc'].entries()) {
        const field = input(key);
        field.value = row[key];
        field.setAttribute('aria-label',label+HEADER[index]);
        field.oninput = () => { row[key] = field.value; progress(); };
      }
      input('remove').setAttribute('aria-label','移除'+label);
      input('remove').onclick = () => {
        rows.splice(i,1);
        render();
        message('已从待导入列表移除。');
      };
      area.append(line);
    });
    progress();
  }
  get('.import-pick-csv').onclick = () => csv.click();
  get('.import-pick-images').onclick = () => photos.click();
  csv.onchange = () => {
    const file = csv.files[0];
    csv.value = '';
    if (!file) return;
    run(async () => {
      if (file.size > 1024 * 1024) throw new Error('表格超过 1 MB，请按 50 件一组拆分。');
      let text;
      try { text = new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()); }
      catch { throw new Error('请将表格另存为 CSV UTF-8 格式后重试。'); }
      const incoming = parseCSV(text,categories);
      if (rows.length && !window.confirm('使用新表格替换待导入的商品信息？已选的主图将按文件名重新匹配。')) return;
      rows = incoming;
      usingCSV = true;
      matchImages(rows,images);
      render();
      message('已读取 ' + file.name + '，可点击每行主图单独更换。导入后商品默认下架。');
    });
  };
  photos.onchange = () => {
    const files = Array.from(photos.files);
    photos.value = '';
    if (!files.length) return;
    run(async () => {
      const keys = files.map(file => normalize(file.name));
      if (new Set(keys).size !== files.length) throw new Error('所选图片中有同名文件，请重命名后重试。');
      if (files.length > LIMIT || (!usingCSV && rows.length + files.length > LIMIT)) throw new Error('每次最多选择 50 张主图。');
      const loaded = new Map();
      for (const [i,file] of files.entries()) {
        message('正在处理主图 ' + (i+1) + ' / ' + files.length);
        try { loaded.set(keys[i],await api.readImage(file)); }
        catch (error) { throw new Error(file.name + ' 读取失败，' + (error.message || '请重新选择。')); }
      }
      if (usingCSV) {
        const unused = matchImages(rows,loaded);
        message(unused ? '有 ' + unused + ' 张图片未匹配，请核对文件名或点击主图单独选择。' :
          '主图已按文件名匹配，请核对后导入。',!!unused);
      } else {
        files.forEach((file,i) => rows.push({name:basename(file.name),price:'',category:categories[0]?.id || '',
          desc:'',filename:keys[i],imageUrl:loaded.get(keys[i])}));
        message('已按图片名称生成商品，请补充价格。导入后商品默认下架。');
      }
      images.clear();
      for (const row of rows) if (row.imageUrl) images.set(row.filename,row.imageUrl);
      render();
    });
  };
  submit.onclick = () => run(async () => {
    const batch = prepare(rows,categories);
    message('正在导入商品…');
    const count = await api.importProducts(batch);
    close();
    api.toast('已导入 ' + count + ' 件商品，核对规格后即可上架');
  });
  message('仅新增商品，不会改动已有商品。');
  render();
  dialog.showModal();
  return dialog;
}

module.exports = { openImport, parseCSV, cents, matchImages, prepare, TEMPLATE };
