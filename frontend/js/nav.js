// Shared chrome: liquid-glass navbar bubble, animated hamburger->X menu, settings trigger, timeline spy, 3D logos, footer.
import { mountBg3d } from './bg3d.js';
import { mountSettingsDialog, openSettings } from './settings.js';

const reduced = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const GEAR_SVG = `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`;

function attachBubbleTrack(track) {
  const bubble = track.querySelector('.nav-bubble');
  const links = [...track.querySelectorAll('.nav-link')];
  if (!bubble || !links.length) return;
  const active = links.find(a => a.getAttribute('aria-current') === 'page') || links[0];
  active.classList.add('is-active');

  const place = el => {
    if (!el || !track.offsetParent) return;
    bubble.style.width = `${el.offsetWidth}px`;
    bubble.style.transform = `translateX(${el.offsetLeft}px)`;
    bubble.style.opacity = '1';
  };

  requestAnimationFrame(() => place(active));
  document.fonts?.ready.then(() => place(active));
  window.addEventListener('resize', () => place(active));
  if (window.ResizeObserver) new ResizeObserver(() => place(active)).observe(track);

  links.forEach(a => {
    a.addEventListener('mouseenter', () => place(a));
    a.addEventListener('focus', () => place(a));
  });
  track.addEventListener('mouseleave', () => place(active));
}

function attachTimelineSpy(pane) {
  const rail = pane.querySelector('.timeline-nav');
  if (!rail) return;
  const items = [...rail.querySelectorAll('.tl-item')];
  if (!items.length) return;

  const setActive = el => items.forEach(i => i.classList.toggle('is-active', i === el));
  setActive(items[0]);

  const map = new Map();
  items.forEach(a => {
    const id = a.getAttribute('href')?.replace(/^#/, '');
    const sec = id ? document.getElementById(id) : null;
    if (sec) map.set(sec, a);
    a.addEventListener('click', () => setActive(a));
  });
  if (map.size) {
    const io = new IntersectionObserver(entries => {
      const visible = entries.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (visible.length) setActive(map.get(visible[0].target));
    }, { rootMargin: '-22% 0px -60% 0px', threshold: 0.05 });
    map.forEach((_, sec) => io.observe(sec));
  }
}

function mountFooter() {
  if (document.querySelector('.site-footer')) return;
  const footer = document.createElement('footer');
  footer.className = 'site-footer';
  footer.innerHTML = `
    <div class="footer-inner">
      <div class="footer-brand">
        <span class="footer-name">QR-BitZ</span>
        <span class="footer-tag">Zero login · Zero tracking · Dual-mode lab transfer</span>
      </div>
      <nav class="footer-links" aria-label="Footer">
        <a href="./index.html">Sender</a>
        <a href="./receive.html">Receiver</a>
        <a href="./about.html">About</a>
        <a href="./protocol.html">Protocol</a>
        <a href="./privacy.html">Privacy</a>
      </nav>
      <p class="footer-note">Mode A decodes offline on your phone. Mode B encrypts end-to-end with AES-256-GCM.</p>
    </div>`;
  document.body.appendChild(footer);
}

export function initNav() {
  mountBg3d();
  mountSettingsDialog();
  mountFooter();

  const actions = document.querySelector('.glass-nav .nav-actions');
  if (actions && !document.getElementById('nav-settings-btn')) {
    const btn = document.createElement('button');
    btn.id = 'nav-settings-btn';
    btn.className = 'nav-icon-btn';
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Open settings');
    btn.setAttribute('aria-haspopup', 'dialog');
    btn.setAttribute('aria-controls', 'settings-dialog');
    btn.innerHTML = GEAR_SVG;
    actions.prepend(btn);
  }
  document.getElementById('nav-settings-btn')?.addEventListener('click', openSettings);
  document.getElementById('theme-toggle')?.remove();

  const glass = document.querySelector('.glass-nav');
  if (glass && !reduced()) {
    glass.addEventListener('pointermove', e => {
      const r = glass.getBoundingClientRect();
      glass.style.setProperty('--mx', `${((e.clientX - r.left) / r.width) * 100}%`);
      glass.style.setProperty('--my', `${((e.clientY - r.top) / r.height) * 100}%`);
    });
  }

  const topTrack = document.querySelector('.glass-nav .nav-track');
  if (topTrack) attachBubbleTrack(topTrack);
  document.querySelectorAll('.timeline-pane').forEach(attachTimelineSpy);

  const menuBtn = document.getElementById('menu-toggle');
  const drawer = document.getElementById('nav-drawer');
  if (menuBtn && drawer) {
    // Upgrade menu button to icon-only animated hamburger -> X.
    menuBtn.className = 'nav-icon-btn menu-toggle';
    menuBtn.setAttribute('aria-label', 'Toggle navigation menu');
    menuBtn.innerHTML = '<span class="hamburger" aria-hidden="true"><span></span><span></span><span></span></span>';

    const setMenu = open => {
      drawer.hidden = !open;
      menuBtn.classList.toggle('is-open', open);
      menuBtn.setAttribute('aria-expanded', String(open));
      menuBtn.setAttribute('aria-label', open ? 'Close navigation menu' : 'Open navigation menu');
    };
    if (!document.getElementById('drawer-settings-btn')) {
      const sep = document.createElement('div');
      sep.className = 'nav-drawer-sep';
      const sBtn = document.createElement('button');
      sBtn.id = 'drawer-settings-btn';
      sBtn.type = 'button';
      sBtn.className = 'nav-link';
      sBtn.innerHTML = `${GEAR_SVG}<span>Settings</span>`;
      sBtn.addEventListener('click', () => { setMenu(false); openSettings(); });
      drawer.appendChild(sep);
      drawer.appendChild(sBtn);
    }
    menuBtn.addEventListener('click', e => { e.stopPropagation(); setMenu(drawer.hidden); });
    document.addEventListener('click', e => {
      if (!drawer.hidden && !drawer.contains(e.target) && !menuBtn.contains(e.target)) setMenu(false);
    });
    window.addEventListener('keydown', e => { if (e.key === 'Escape' && !drawer.hidden) setMenu(false); });
    window.addEventListener('resize', () => { if (window.innerWidth > 720 && !drawer.hidden) setMenu(false); });
  }
}
