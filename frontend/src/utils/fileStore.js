const DB_NAME = 'printqr_files_db';
const DB_VERSION = 1;
const STORE_NAME = 'files';

// In-memory fallback map so HUGE files (100MB-1GB+) still preview & send cleanly
// even if browser/WebView IndexedDB hits QuotaExceededError!
const memoryFallbackMap = new Map();

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveFileBlob(id, file) {
  const record = {
    id,
    name: file.name,
    type: file.type || 'application/octet-stream',
    size: file.size || 0,
    blob: file,
    savedAt: Date.now(),
  };

  // Avoid copying gigantic files (>80 MB) into IndexedDB on low-storage Android phones
  if ((file.size || 0) > 80 * 1024 * 1024) {
    memoryFallbackMap.set(id, record);
    return true;
  }

  try {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(record);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
    return true;
  } catch (err) {
    console.warn('IndexedDB save fallback to memory (file too large or quota exceeded):', err);
    memoryFallbackMap.set(id, record);
    return true;
  }
}

export async function getFileRecord(id) {
  if (memoryFallbackMap.has(id)) {
    return memoryFallbackMap.get(id);
  }
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('Could not read file blob:', err);
    return null;
  }
}

export async function deleteFileBlob(id) {
  memoryFallbackMap.delete(id);
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    return false;
  }
}

export function formatFileSize(bytes) {
  const b = Number(bytes) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(2)} MB`;
  return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function isImageFile(mimeType = '', fileName = '') {
  return mimeType.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(fileName);
}

export function isPdfFile(mimeType = '', fileName = '') {
  return mimeType === 'application/pdf' || /\.pdf$/i.test(fileName);
}
