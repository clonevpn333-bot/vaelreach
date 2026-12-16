// Title screen: shows while the island loads (plain HTML in index.html), then offers Story / Explore together.
// The start buttons are the click that pointer lock and audio need.
import { CHAPTERS } from '../game/script.js';
const get = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const put = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* storage blocked */ } };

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
