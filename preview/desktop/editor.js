'use strict';

function confirmAction(title,text,label) {
  return new Promise(resolve => {
    const prompt = document.createElement('dialog');
    prompt.className = 'desk-confirm editor-confirm';
    prompt.innerHTML = '<h2></h2><p></p><div><button class="desk-btn">取消</button><button class="desk-btn primary"></button></div>';
    prompt.querySelector('h2').textContent = title;
    prompt.querySelector('p').textContent = text;
    const done = accepted => {
      prompt.close();
      prompt.remove();
      resolve(accepted);
    };
    prompt.querySelector('.primary').textContent = label;
    prompt.querySelector('.primary').onclick = () => done(true);
    prompt.querySelector('button').onclick = prompt.oncancel = () => done(false);
    document.body.append(prompt);
    prompt.showModal();
  });
}

function renderSpec(container, section, options, syncPrice, saveGroup) {
  const panel = document.createElement('section');
  const size = section.key === 'size';
  const priceLabel = size ? '售价' : '加价';
  panel.className = 'editor-spec';
  panel.dataset.key = section.key;
  panel.innerHTML = '<div class="editor-spec-head"><strong></strong><button class="editor-save-group">存为属性组</button>' +
    '<button class="editor-add">＋ 添加选项</button></div>' +
    (size ? '<small>每个尺寸填写完整售价，最低售价将自动作为起售价。</small>' : '') +
    '<div class="editor-options"></div>';
  panel.querySelector('strong').textContent = section.label;
  const save = panel.querySelector('.editor-save-group');
  save.setAttribute('aria-label','将' + section.label + '存为属性组');
  save.onclick = () => saveGroup(section,options);
  const list = panel.querySelector('.editor-options'), add = panel.querySelector('.editor-add');
  add.setAttribute('aria-label', '添加' + section.label + '选项');
  function draw() {
    list.replaceChildren();
    add.disabled = options.length >= 30;
    for (const [i,option] of options.entries()) {
      const line = document.createElement('div');
      line.className = 'editor-option';
      line.innerHTML = '<input class="editor-option-name" maxlength="40" placeholder="选项名称">' +
        (section.priced ? '<label>' + priceLabel + ' ¥<input class="editor-option-price" inputmode="decimal" placeholder="0.00"></label>' : '') +
        '<button class="editor-remove">×</button>';
      const prefix = section.label + '第 ' + (i + 1) + ' 项';
      const name = line.querySelector('.editor-option-name');
      name.value = option.name;
      name.setAttribute('aria-label',prefix + '名称');
      name.oninput = () => { option.name = name.value; };
      if (section.priced) {
        const price = line.querySelector('.editor-option-price');
        price.value = option.priceYuan;
        price.required = true;
        price.setAttribute('aria-label',prefix + priceLabel + '（元）');
        price.oninput = () => {
          option.priceYuan = price.value;
          if (size) syncPrice();
        };
      }
      const remove = line.querySelector('.editor-remove');
      remove.disabled = options.length <= 1;
      remove.setAttribute('aria-label','移除' + prefix);
      remove.onclick = () => {
        options.splice(i,1);
        draw();
        if (size) syncPrice();
        add.focus();
      };
      list.append(line);
    }
  }
  add.onclick = () => {
    options.push({name:'',priceYuan:section.priced && !size ? '0' : ''});
    draw();
    if (size) syncPrice();
    list.lastElementChild.querySelector('input').focus();
  };
  draw();
  container.append(panel);
}

function openEditor(api, row, options = {}) {
  if (document.querySelector('.editor-dialog')) return;
  const { SECTIONS, defaultForm, toForm, toProduct, specForm, copyUpper, copyForm, minimumYuan, attributes } = require('../../miniprogram/pages/product-edit/spec-form');
  const { cakeSpec } = require('../../miniprogram/utils/catalog-maintenance');
  let form = row ? (options.copy ? copyForm(row) : toForm(row)) : defaultForm();
  let modified = false;
  if (!row && options.category) form.category = options.category;
  const target = options.copy ? null : row;
  const dialog = document.createElement('dialog');
  dialog.className = 'editor-dialog';
  dialog.setAttribute('aria-labelledby','editor-heading');
  dialog.innerHTML = '<div class="editor-head"><h2 id="editor-heading"></h2>' +
    '<button class="editor-close" aria-label="关闭">×</button></div>' +
    '<div class="editor-scroll">' +
    (target ? '' : '<div class="editor-copy"><label>复制已有商品<select class="editor-copy-source"><option value="">选择要复制的商品</option></select></label><small>带入资料、图片和规格，保存为下架副本。</small></div>') +
    '<div class="editor-basic">' +
    '<div class="editor-fields"><label class="editor-wide">商品名称<input class="editor-name" maxlength="60" placeholder="例如 草莓鲜奶蛋糕" autofocus></label>' +
    '<label><span class="editor-price-label"></span><input class="editor-price" inputmode="decimal" placeholder="0.00"></label>' +
    '<label>商品分类<select class="editor-category"></select></label>' +
    '<label class="editor-wide">商品描述<input class="editor-desc" maxlength="500" placeholder="选填，单行文字最多 500 字">' +
    '<small>可只填中文口味。按「英文名｜口味介绍」填写，点单页会分两行展示，如「Mango Cream｜芒果与奶油」。</small></label></div>' +
    '<div class="editor-media"><strong>商品图片</strong><div class="editor-pictures"></div>' +
    '<small>主图必填，详情图最多 2 张。每张不超过 10 MB，支持 JPG、PNG、WebP。</small></div></div>' +
    '<div class="editor-promotion"><label><input type="checkbox" class="editor-recommend">首页推荐</label>' +
    '<label><input type="checkbox" class="editor-addon">启用加价购</label>' +
    '<label class="editor-addon-wrap">加价购价格（元）<input class="editor-addon-price" inputmode="decimal" placeholder="低于基础价格"></label></div>' +
    '<div class="editor-caption"><h3>规格设置</h3><button class="editor-template">常用蛋糕模板</button>' +
    '<select class="editor-source" aria-label="从其他商品复制规格"><option value="">从商品复制规格</option></select></div>' +
    '<div class="editor-library"><div class="editor-library-head"><strong>属性组库</strong>' +
    '<select class="editor-group-source" aria-label="选择已保存的属性组"></select>' +
    '<button class="editor-group-delete">删除组</button></div>' +
    '<small class="editor-group-preview"></small><div class="editor-group-actions"></div></div>' +
    '<div class="editor-layer-tools"><strong>双层夹馅</strong><button class="editor-save-pair">＋ 添加属性组</button>' +
    '<small class="editor-layer-hint">将当前上、下两层口味一起保存，其他商品也能套用。</small>' +
    '<button class="editor-copy-upper">复制上层至下层</button></div>' +
    '<div class="editor-specs editor-layers"></div><div class="editor-sizes"></div>' +
    '<details class="editor-extras"><summary>其他规格 <span>插牌、蜡烛、贺卡、包装、奶油</span></summary><div class="editor-specs editor-extra-specs"></div></details></div>' +
    '<div class="editor-foot"><span class="editor-message" role="status"></span>' +
    '<button class="desk-btn editor-cancel">取消</button><button class="desk-btn primary editor-submit">保存商品</button></div>';
  const get = selector => dialog.querySelector(selector);
  const submit = get('.editor-submit'), note = get('.editor-message'), body = get('.editor-scroll');
  const hint = target ? '保存后保留当前上下架状态' : '新商品保存后默认下架';
  note.textContent = hint;
  get('h2').textContent = target ? '编辑商品' : options.copy ? '复制新增' : '新增商品';
  const category = get('.editor-category');
  for (const item of api.categories()) {
    if (item.id && item.id !== 'all') category.add(new Option(item.name,item.id));
  }
  const price = get('.editor-price');
  function syncPrice() {
    const sizes = form.specConfig.size;
    price.readOnly = sizes.length !== 1;
    get('.editor-price-label').textContent = price.readOnly ? '起售价（元，自动计算）' : '售价（元）';
    price.placeholder = price.readOnly ? '请填完整各尺寸售价' : '0.00';
    form.priceYuan = price.readOnly ? minimumYuan(sizes) : sizes[0].priceYuan;
    price.value = form.priceYuan;
  }
  price.oninput = () => {
    if (price.readOnly) return;
    form.specConfig.size[0].priceYuan = form.priceYuan = price.value;
    get('.editor-sizes .editor-option-price').value = price.value;
  };
  const addon = get('.editor-addon');
  addon.onchange = () => { get('.editor-addon-wrap').hidden = !addon.checked; };
  function drawProduct() {
    if (form.category && !Array.from(category.options).some(item => item.value === form.category)) {
      category.add(new Option(form.category,form.category));
    }
    for (const [key,field] of Object.entries({
      name:'name', desc:'desc', category:'category', recommend:'isRecommend',
      addon:'addonEnabled', 'addon-price':'addonPriceYuan'
    })) {
      const input = get('.editor-' + key);
      const prop = input.type === 'checkbox' ? 'checked' : 'value';
      input[prop] = form[field];
      input.oninput = () => { form[field] = input[prop]; };
    }
    addon.onchange();
    drawSpecs();
    renderPictures();
  }
  body.addEventListener('input',event => {
    if (!event.target.matches('.editor-copy-source,.editor-source,.editor-group-source')) modified = true;
  });
  body.addEventListener('click',event => {
    if (event.target.matches('.editor-add,.editor-remove,.editor-drop')) modified = true;
  });
  const source = get('.editor-source');
  const fullSource = get('.editor-copy-source');
  const choices = api.products().filter(item => !item.archived && item.goodsId !== target?.goodsId);
  for (const select of [source,fullSource].filter(Boolean)) {
    for (const item of choices) select.add(new Option(item.name,item.goodsId));
    select.disabled = !choices.length;
  }
  if (fullSource) {
    fullSource.onchange = async () => {
      const item = choices.find(product => product.goodsId === fullSource.value);
      fullSource.value = '';
      if (!item) return;
      if (modified && !await confirmAction('替换已填写的内容？','将用「'+item.name+'」的资料、图片和规格替换当前内容。','复制商品')) return;
      form = copyForm(item);
      modified = false;
      drawProduct();
      note.textContent = '已复制商品，保存后默认下架';
      note.classList.remove('editor-error');
      get('.editor-name').select();
    };
  }
  async function confirmReplace(text, apply) {
    if (!await confirmAction('替换当前规格？',text,'确认替换')) return;
    await run('正在替换…',() => {
      apply();
      modified = true;
      drawSpecs();
      return '已替换，请核对规格并保存';
    });
  }
  source.onchange = () => {
    const item = choices.find(product => product.goodsId === source.value);
    source.value = '';
    if (!item) return;
    confirmReplace('将复制「' + item.name + '」的规格、尺寸售价和配件加价，保留商品资料和图片。',
      () => Object.assign(form, specForm(item.specConfig,item.priceCents / 100)));
  };
  get('.editor-template').onclick = () => confirmReplace(
    '将按当前起售价设置 6、8、10 寸售价，并替换双层夹馅和配件。请核对各尺寸售价。',
    () => Object.assign(form, specForm(cakeSpec(),form.priceYuan))
  );
  get('.editor-copy-upper').onclick = () => confirmReplace('下层口味会被替换，之后可分别调整。', () => {
    form.specConfig.filling2 = copyUpper(form.specConfig);
  });
  get('.editor-save-pair').onclick = () => saveGroup({key:'fillingPair',label:'双层夹馅'},{
    upper:form.specConfig.filling,lower:form.specConfig.filling2
  });
  const groupSource = get('.editor-group-source');
  const groupDelete = get('.editor-group-delete');
  function typeLabel(key) {
    if (key === 'fillingPair') return '双层夹馅';
    if (key === 'filling') return '夹馅口味';
    return SECTIONS.find(section => section.key === key)?.label;
  }
  function listGroups(selected = '') {
    const groups = attributes.list(api);
    groupSource.replaceChildren(new Option(groups.length ? '选择已保存的属性组' : '暂无属性组',''));
    for (const group of groups) groupSource.add(new Option(typeLabel(group.key) + ' · ' + group.name,group.name));
    groupSource.disabled = !groups.length;
    groupSource.value = selected;
    groupSource.onchange = () => {
      const group = groups.find(item => item.name === groupSource.value);
      groupDelete.hidden = !group;
      const actions = get('.editor-group-actions');
      actions.replaceChildren();
      get('.editor-group-preview').textContent = group ? group.preview : '填好两层口味后，点击下方「＋ 添加属性组」。尺寸和配件也可分别存为属性组。';
      if (!group) return;
      let targets = [[group.key,'套用到' + typeLabel(group.key)]];
      if (group.key === 'filling') targets = [['filling','套用到上层'],['filling2','套用到下层'],['both','套用到双层']];
      if (group.key === 'fillingPair') targets = [['both','套用双层夹馅']];
      for (const [targetKey,label] of targets) {
        const button = document.createElement('button');
        button.className = 'editor-group-apply';
        button.dataset.target = targetKey;
        button.textContent = label;
        button.onclick = () => run('正在套用…',() => {
          form = attributes.apply(form,group,targetKey);
          modified = true;
          drawSpecs();
          const key = targetKey === 'both' ? 'filling' : targetKey;
          if (!['size','filling','filling2'].includes(key)) get('.editor-extras').open = true;
          get('.editor-spec[data-key="'+key+'"]')?.scrollIntoView({block:'nearest'});
          return '已套用「'+group.name+'」，请核对后保存商品';
        });
        actions.append(button);
      }
      groupDelete.onclick = async () => {
        if (!await confirmAction('删除属性组？','删除「'+group.name+'」后，已套用的商品仍会保留原规格。','确认删除')) return;
        await run('正在删除…',async () => {
          await attributes.remove(api,group);
          listGroups();
          return '已删除属性组「'+group.name+'」';
        });
      };
    };
    groupSource.onchange();
  }
  function saveGroup(section,items) {
    const modal = document.createElement('dialog');
    modal.className = 'desk-confirm editor-group-dialog';
    modal.innerHTML = '<h2>存为属性组</h2><p></p>' +
      '<label>属性组名称<input class="editor-group-name" autofocus maxlength="24" placeholder="最多 24 个字"></label>' +
      '<small role="alert"></small><div><button class="desk-btn">取消</button><button class="desk-btn primary editor-group-submit">保存属性组</button></div>';
    const groupKey = section.key === 'filling2' ? 'filling' : section.key;
    const input = modal.querySelector('input'), save = modal.querySelector('.editor-group-submit');
    const error = modal.querySelector('small'), cancel = modal.querySelector('button');
    if (groupKey === 'fillingPair') {
      modal.querySelector('h2').textContent = '添加双层夹馅属性组';
      input.placeholder = '例如 经典水果双层';
      modal.querySelector('p').textContent = '上层 · ' + items.upper.map(item => item.name).join('、') +
        '\n下层 · ' + items.lower.map(item => item.name).join('、');
    } else modal.querySelector('p').textContent = section.label + ' · ' + items.length + ' 项';
    const closeGroup = () => {
      modal.close();
      modal.remove();
    };
    cancel.onclick = closeGroup;
    modal.onclose = () => modal.remove();
    modal.oncancel = event => { if (save.disabled) event.preventDefault(); };
    input.onkeydown = event => { if (event.key === 'Enter' && !event.isComposing) save.click(); };
    save.onclick = async () => {
      const name = input.value.trim();
      input.disabled = save.disabled = cancel.disabled = true;
      try {
        const existing = attributes.list(api).find(item => item.name === name);
        if (existing && existing.key !== groupKey) throw new Error('其他类型已使用该名称，请换一个组名');
        if (existing && !await confirmAction('覆盖已有属性组？','将替换「'+name+'」的选项，已套用的商品保持不变。','确认覆盖')) return;
        await attributes.save(api,section.key,name,items,existing?.version || 0);
        listGroups(name);
        closeGroup();
        note.classList.remove('editor-error');
        note.textContent = '已保存属性组「'+name+'」，可在属性组库查看';
      } catch (err) {
        error.textContent = err.message || '保存属性组失败，请重试';
      } finally {
        input.disabled = save.disabled = cancel.disabled = false;
        if (modal.open) input.focus();
      }
    };
    document.body.append(modal);
    modal.showModal();
  }
  listGroups();
  function drawSpecs() {
    const layers = get('.editor-layers');
    const extras = get('.editor-extra-specs');
    const size = get('.editor-sizes');
    layers.replaceChildren();
    extras.replaceChildren();
    size.replaceChildren();
    for (const section of SECTIONS) {
      const options = form.specConfig[section.key];
      if (section.key === 'filling' || section.key === 'filling2') {
        const label = section.key === 'filling' ? '上层夹馅' : '下层夹馅';
        renderSpec(layers,{...section,label},options,syncPrice,saveGroup);
      } else renderSpec(section.key === 'size' ? size : extras,section,options,syncPrice,saveGroup);
    }
    syncPrice();
  }

  async function run(message, work) {
    if (body.inert) return;
    body.inert = submit.disabled = get('.editor-close').disabled = get('.editor-cancel').disabled = true;
    note.textContent = message;
    note.classList.remove('editor-error');
    try {
      note.textContent = await work() || hint;
    } catch (error) {
      if (error.section) {
        if (!['filling','filling2','size'].includes(error.section)) get('.editor-extras').open = true;
        get('.editor-spec[data-key="'+error.section+'"]')?.scrollIntoView({block:'center'});
      } else if (error.name === 'Error') body.scrollTop = 0;
      note.classList.add('editor-error');
      note.textContent = error.message || '操作失败，请重试';
    } finally {
      body.inert = submit.disabled = get('.editor-close').disabled = get('.editor-cancel').disabled = false;
    }
  }
  function renderPictures() {
    const area = get('.editor-pictures');
    area.replaceChildren();
    for (let i = 0; i <= 2; i++) {
      const label = i ? '详情图 ' + i : '主图';
      const url = i ? form.detailImageUrls[i-1] : form.imageUrl;
      const slot = document.createElement('div');
      slot.className = 'editor-slot';
      slot.innerHTML = '<button class="editor-pick"></button><input type="file" accept="image/jpeg,image/png,image/webp" hidden>';
      const picker = slot.querySelector('input'), pick = slot.querySelector('button');
      picker.className = i ? 'editor-detail-image' : 'editor-image';
      pick.setAttribute('aria-label','选择或替换' + label);
      pick.title = pick.getAttribute('aria-label');
      pick.onclick = () => picker.click();
      if (url) {
        const image = document.createElement('img');
        image.src = api.image(url);
        image.alt = label;
        pick.append(image);
        const remove = document.createElement('button');
        remove.className = 'editor-drop';
        remove.textContent = '×';
        remove.setAttribute('aria-label','移除' + label);
        remove.onclick = () => {
          if (i) form.detailImageUrls.splice(i-1,1);
          else form.imageUrl = '';
          renderPictures();
        };
        slot.append(remove);
      } else pick.textContent = '＋ ' + label;
      picker.onchange = () => {
        const file = picker.files[0];
        picker.value = '';
        if (file) run('正在处理图片…',async () => {
          const src = await api.readImage(file);
          const sources = [form.imageUrl,...form.detailImageUrls];
          if (sources.some((value,index) => index !== i && value && api.image(value) === api.image(src))) {
            throw new Error('主图和详情图不能重复');
          }
          if (i) form.detailImageUrls.splice(i-1,1,src);
          else form.imageUrl = src;
          renderPictures();
        });
      };
      area.append(slot);
    }
  }
  drawProduct();
  const close = () => {
    dialog.close();
    dialog.remove();
  };
  get('.editor-close').onclick = get('.editor-cancel').onclick = close;
  dialog.oncancel = event => { if (body.inert) event.preventDefault(); };
  dialog.onclose = () => dialog.remove();
  submit.onclick = () => run('正在保存…', async () => {
    await api.saveProduct(target,toProduct(form));
    close();
  });
  document.body.append(dialog);
  dialog.showModal();
  if (options.tab === 'spec') get('.editor-caption').scrollIntoView({block:'start'});
  return dialog;
}

module.exports = { openEditor };
