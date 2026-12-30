'use strict';

const sections = {
  fulfillment: '.entry-row',
  benefits: '.shortcuts',
  contact: '.contact',
  stories: '.lookbook',
  store: '.store-panel'
};

// The WXML renderer owns the child nodes and their event handlers. Change only
// presentation so a store/cart refresh or a swiper tick never removes a section.
const css = `
.shop-page.home[data-decorated] {
  display:flex;
  flex-direction:column;
  reading-flow:flex-visual;
}
.shop-page.home[data-decorated] > * { flex:none }
.home[data-announcement]::before {
  content:attr(data-announcement);
  order:1;
  padding:3vw 5vw;
  background:#faecdf;
  color:var(--shop-accent);
  font-size:max(12px,3.3vw);
  white-space:pre-wrap;
  overflow-wrap:anywhere;
}
.home[data-custom-theme] > .hero,
.home[data-custom-theme] > .lookbook { background:var(--shop-accent) }
.home[data-custom-theme] .lookbook .copy {
  background:linear-gradient(90deg,var(--shop-accent) 35%,transparent 62%);
}
`;

function prepareHome(page, value) {
  if (!value?.posters?.length) return;
  const data = page.data;
  const changed = data.posters.length !== value.posters.length ||
    value.posters.some((item,i) => item.id !== data.posters[i].id || item.src !== data.posters[i].src);
  data.posters = value.posters.map(item => ({...item}));
  if (changed || data.currentImage >= data.posters.length) {
    data.currentImage = 0;
    data.heroImageFailed = false;
  }
}

function applyHome(doc, value, imageUrl) {
  const home = doc.querySelector('.shop-page.home');
  if (!home || !value) return;
  if (!doc.getElementById('store-home-style')) {
    const style = doc.createElement('style');
    style.id = 'store-home-style';
    style.textContent = css;
    doc.head.appendChild(style);
  }
  home.setAttribute('data-decorated','');
  const color = /^#[0-9a-f]{6}$/i.test(value.theme) ? value.theme.toLowerCase() : '#761f26';
  home.style.setProperty('--shop-accent',color);
  home.toggleAttribute('data-custom-theme',color !== '#761f26');
  if (value.announcement) home.setAttribute('data-announcement',value.announcement);
  else home.removeAttribute('data-announcement');

  const logo = home.querySelector('.brand');
  const source = imageUrl(value.logo);
  if (logo && source && logo.getAttribute('src') !== source) logo.setAttribute('src',source);
  value.sections.forEach(({id,visible},i) => {
    if (!Object.hasOwn(sections,id)) return;
    const section = home.querySelector(sections[id]);
    if (!section) return;
    section.style.order = String(i + 2);
    section.style.display = visible ? '' : 'none';
  });
}

module.exports = {prepareHome,applyHome};
