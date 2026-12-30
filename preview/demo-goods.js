'use strict';

// 只为新生成的演示商品提供双层样例，不重写已保存的目录或生产初始化文件。
const {goods}=require('../config/goods_data.json');
// 仅供本地体验。正式商品以商家填写的描述为准。
const examples = {
  '芭乐布蕾':'Guava Brûlée｜红心芭乐 · 焦糖布蕾',
  '蓝莓多多':'Blueberry Cream｜蓝莓果香 · 轻盈奶油',
  '茉莉玫瑰':'Jasmine Rose｜茉莉清香 · 玫瑰花香',
  '芒果奶油':'Mango Cream｜香甜芒果 · 绵密奶油',
  '草莓甜心':'Strawberry Heart｜鲜甜草莓 · 柔软奶香',
  '巧克力浓郁':'Rich Chocolate｜浓郁可可 · 微苦回甘',
  '抹茶红豆':'Matcha & Red Bean｜抹茶清香 · 绵软红豆',
  '柠檬清新':'Fresh Lemon｜柠檬果香 · 清新酸甜'
};
module.exports=goods.map(row=>({...row,desc:row.desc === '6寸' && examples[row.name] ? examples[row.name] : row.desc,specConfig:{
  ...row.specConfig,filling2:[...(row.specConfig.filling2||row.specConfig.filling)]
}}));
