'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {parseCSV, cents, matchImages, prepare, TEMPLATE} = require('../preview/desktop/import');
const categories = [{id:'birthday',name:'生日蛋糕'},{id:'tea',name:'下午茶'}];

test('模板包含可解析的 UTF-8 表头，允许中文分类、字段重排、逗号和转义引号', () => {
  const [example] = parseCSV(TEMPLATE,categories);
  assert.equal(example.name,'草莓鲜奶蛋糕');
  assert.equal(example.category,'birthday');
  const [row] = parseCSV('分类,名称,价格（元）,描述,主图\n下午茶,"草莓,奶油",29.90,"含""牛乳""\n饮用","图,1.jpg"\n',categories);
  assert.deepEqual(row,{name:'草莓,奶油',price:'29.90',category:'tea',desc:'含"牛乳" 饮用',filename:'图,1.jpg',imageUrl:''});
  assert.equal(parseCSV('商品名称,价格\n草莓,123',categories)[0].category,'birthday');
});

test('表头重复、引号异常、多余字段、空数据及 51 行均提示修正', () => {
  const header = '名称,价格\n';
  const rows = n => header + '奶油蛋糕,198\n'.repeat(n);
  assert.equal(parseCSV(rows(50),categories).length,50);
  for (const text of [header,'商品,价格\n蛋糕,1','名称,价格,售价\n蛋糕,1,1',
    header+'蛋"糕,1',header+'蛋糕,"1',header+'蛋糕,"1"x',header+'蛋糕,1,2',rows(51)]) {
    assert.throws(()=>parseCSV(text,categories));
  }
});

test('按文件名匹配，忽略大小写。没有指定文件名时同名不同格式的主图需手动选择', () => {
  const rows = parseCSV('名称,价格,图片\n草莓,198,CAKE.JPG\n甜甜圈,19.9,\n布丁,5,\n奶酪,2,https://a/b.jpg',categories);
  const unused = matchImages(rows,new Map([
    ['cake.jpg','pic1'],['甜甜圈.png','pic2'],['布丁.png','pic3'],['布丁.jpg','pic4']
  ]));
  assert.deepEqual(rows.map(row=>row.imageUrl),['pic1','pic2','','']);
  assert.equal(unused,2);
  assert.throws(()=>prepare(rows,categories),/第 3 件/);
  assert.deepEqual(prepare(rows.slice(0,2),categories)[1],
    {name:'甜甜圈',priceCents:1990,desc:'',category:'birthday',imageUrl:'pic2'});
});

test('金额精确换算为分，限制小数位数、上限及非法输入', () => {
  for (const [input,expected] of [['0',0],[' 1.2 ',120],['100000.00',10000000],['3.03',303],['19.99',1999]]) {
    assert.equal(cents(input),expected);
  }
  for (const input of ['0.001','-1','￥18','', '1e3', 'NaN','Infinity','1,800','1.','100000.01']) {
    assert.equal(cents(input),null);
  }
});

test('所有商品通过检查才能批量提交，不将无效分类、额外字段或上下架状态传给商品服务', () => {
  const [row]=parseCSV(TEMPLATE,categories);
  row.imageUrl='file1';
  const first = prepare([{...row,status:1,goodsId:'bad',unknown:'test'}],categories)[0];
  assert.deepEqual(Object.keys(first),['name','priceCents','category','desc','imageUrl']);
  for(const patch of [{name:' '},{name:'超'.repeat(61)},{desc:'长'.repeat(501)},{price:'-1'},{category:'bad'},{imageUrl:''}]) {
    assert.throws(()=>prepare([row,{...row,...patch}],categories),/第 2 件/);
  }
  assert.throws(()=>prepare([],categories));
  assert.throws(()=>prepare(Array(51).fill(row),categories));
});
