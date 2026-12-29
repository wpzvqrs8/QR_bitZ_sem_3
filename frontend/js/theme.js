// Light/dark theme state persisted safely in localStorage.
const KEY = 'qrbitz-theme';

export function getTheme() {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {}
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function applyTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', next);
  try { localStorage.setItem(KEY, next); } catch {}
  return next;
}

export function wireThemeToggle(btn) {
  const sync = t => {
    btn.textContent = t === 'dark' ? 'Light' : 'Dark';
    btn.setAttribute('aria-pressed', String(t === 'dark'));
    btn.setAttribute('aria-label', t === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
  };
  sync(applyTheme(getTheme()));
  btn.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme') || 'light';
    sync(applyTheme(cur === 'dark' ? 'light' : 'dark'));
  });
}
