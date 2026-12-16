// Title screen: shows while the island loads (plain HTML in index.html), then offers Story / Explore together.
// The start buttons are the click that pointer lock and audio need.
import { CHAPTERS } from '../game/script.js';
const get = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const put = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* storage blocked */ } };

async function openInTab(btn) {
  const w = window.open('', '_blank');  // open synchronously inside the click so pop-up blockers allow it
  btn.textContent = 'Opening…';
  try {
    const base = new URL('.', document.baseURI).href;
    let html = await (await fetch(base + 'index.html', { cache: 'no-store' })).text();
    html = html.replace(/<head>/i, `<head>\n<base href="${base}">`);
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    if (w) w.location.href = url; else location.href = url;
    btn.textContent = 'Opened in a new tab';
  } catch (e) { if (w) w.close(); btn.textContent = 'Could not open a tab'; }
}
// Outside Claude, offer to reopen the game as its own tab (a blob page with the same file base): escapes
// embedding boxes such as code playgrounds, where mouse lock and full screen are often not allowed.
// Wired at import time so it is there while the island is still loading.
{ const tab = document.getElementById('tt-tab');
  if (tab && !window.claude && location.protocol !== 'blob:') { tab.hidden = false; tab.addEventListener('click', () => openInTab(tab)); } }
export class TitleScreen {
  constructor(el, { onQuality, preset }) {
    this.el = el; this.$ = (id) => el.querySelector('#' + id);
    for (const b of el.querySelectorAll('[data-q]')) { b.classList.toggle('on', b.dataset.q === preset); b.addEventListener('click', () => onQuality(b.dataset.q)); }
    this.$('tt-name').value = get('vaelreach.name') || '';
    this.$('tt-room').value = get('vaelreach.room') || '';
    let save = null; try { save = JSON.parse(get('vaelreach.save.v1') || 'null'); } catch (e) { save = null; }
    const ch = save && CHAPTERS.find(c => c.id === save.ch);
    if (ch && ch.id !== 'prologue') { this.$('tt-story').textContent = `Continue · ${ch.title}: ${ch.name}`; this.$('tt-new').hidden = false; }
  }
  ready(onStart) {
    this.el.classList.remove('loading'); this.el.classList.add('ready');
    const go = (choice) => { this.hide(); onStart(choice); };
    this.$('tt-story').addEventListener('click', () => go({ mode: 'story' }));
    this.$('tt-new').addEventListener('click', () => go({ mode: 'story', fresh: true }));
    this.$('tt-explore').addEventListener('click', () => {
      const name = this.$('tt-name').value.trim(), room = this.$('tt-room').value.trim();
      put('vaelreach.name', name); put('vaelreach.room', room); go({ mode: 'explore', name, room });
    });
    for (const id of ['tt-name', 'tt-room']) this.$(id).addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') this.$('tt-explore').click(); });
    this.$('tt-story').focus();
  }
  hide() { this.el.classList.add('gone'); setTimeout(() => { this.el.style.display = 'none'; }, 900); }
}
