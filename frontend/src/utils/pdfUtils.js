import { PDFDocument } from 'pdf-lib';
import { isPdfFile } from './fileStore';

const MAX_FULL_PARSE_BYTES = 20 * 1024 * 1024; // 20 MB cap for full in-memory pdf-lib parse

/**
 * Counts pages in a PDF safely without crashing or freezing on HUGE files (50MB, 200MB, 1GB+).
 * - Under 20 MB: accurate pure-JS pdf-lib parse.
 * - Over 20 MB: fast zero-RAM stream/chunk scan for /Type /Page markers (user can also adjust manually).
 */
export async function detectDocumentPageCount(file) {
  if (!file || !isPdfFile(file.type, file.name)) {
    return 1;
  }

  if (file.size <= MAX_FULL_PARSE_BYTES) {
    try {
      const buffer = await file.arrayBuffer();
      const doc = await PDFDocument.load(buffer, { ignoreEncryption: true });
      return Math.max(1, doc.getPageCount() || 1);
    } catch (err) {
      console.warn('PDF page detection fallback to chunk scan:', err);
    }
  }

  // Fast memory-safe chunk scan for huge PDFs
  try {
    const CHUNK_SIZE = 4 * 1024 * 1024; // 4 MB slice at a time
    const pageRegex = /\/Type\s*\/Page\b(?!s)/g;
    let count = 0;
    const decoder = new TextDecoder('latin1');
    const maxScanBytes = Math.min(file.size, 64 * 1024 * 1024); // scan up to 64 MB safely

    for (let offset = 0; offset < maxScanBytes; offset += CHUNK_SIZE) {
      const slice = file.slice(offset, Math.min(file.size, offset + CHUNK_SIZE));
      const text = decoder.decode(await slice.arrayBuffer());
      const matches = text.match(pageRegex);
      if (matches) count += matches.length;
    }
    return Math.max(1, count || 1);
  } catch (err) {
    console.warn('Huge PDF chunk scan fallback to 1:', err);
    return 1;
  }
}

export function generateId(prefix = 'id') {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}
