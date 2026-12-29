// The same exclusion rule as keep() in packer.py, so the size guard counts what will really be sent.
const SKIP_DIRS = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv', 'dist', 'build', '.next', 'target', '.idea', '.vscode', '.ipynb_checkpoints']);
const SKIP_FILES = [/\.pyc$/, /^\.DS_Store$/, /^Thumbs\.db$/];

export function keep(path) {
  const parts = path.replace(/\\/g, '/').split('/');
  if (parts.slice(0, -1).some(p => SKIP_DIRS.has(p))) return false;
  return !SKIP_FILES.some(re => re.test(parts[parts.length - 1]));
}

/** FileList from <input webkitdirectory> or a drop -> {files, skipped: {count, bytes}, bytes} */
export function clean(fileList) {
  const files = [], skipped = {count: 0, bytes: 0};
  for (const f of fileList) {
    const path = f.webkitRelativePath || f.name;
    if (keep(path)) files.push({file: f, path}); else { skipped.count++; skipped.bytes += f.size; }
  }
  return {files, skipped, bytes: files.reduce((n, x) => n + x.file.size, 0)};
}

export const LIMITS = {qrBytes: 5 * 2 ** 20, relayBytes: 50 * 2 ** 20, slowSeconds: 120};
/** Decide the mode from the cleaned size. 'qr', 'relay' or 'toobig'. */
export const modeFor = bytes => bytes <= LIMITS.qrBytes ? 'qr' : bytes <= LIMITS.relayBytes ? 'relay' : 'toobig';
