// Chunks that already arrived live in IndexedDB, so a reload or a dropped connection never starts again from zero.
const range = id => IDBKeyRange.bound(id + ':', id + ':\uffff');
const openDb = () => new Promise((ok, fail) => {
  const r = indexedDB.open('qrbitz', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('chunks');
  r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error);
});
async function run(mode, fn) {
  const db = await openDb();
  return new Promise((ok, fail) => {
    const t = db.transaction('chunks', mode), req = fn(t.objectStore('chunks'));
    t.oncomplete = () => { db.close(); ok(req.result); }; t.onerror = () => fail(t.error);
  });
}
export const idbCache = id => ({
  keys: async () => (await run('readonly', s => s.getAllKeys(range(id)))).map(k => +k.split(':')[1]),
  put: (i, bytes) => run('readwrite', s => s.put(bytes, `${id}:${i}`)),
  get: i => run('readonly', s => s.get(`${id}:${i}`)),
  clear: () => run('readwrite', s => s.delete(range(id))),
});
