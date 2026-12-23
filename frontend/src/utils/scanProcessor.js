/**
 * Pure-JS Canvas image processing for Document Scanning and
 * Signature Extraction (removes paper/shadow background cleanly!).
 */

/**
 * Compute a coarse local background luminance grid using box averaging.
 * This removes uneven phone shadows across paper without dark blotches.
 */
function buildLocalBackgroundGrid(luma, width, height, cellSize = 32) {
  const cols = Math.max(1, Math.ceil(width / cellSize));
  const rows = Math.max(1, Math.ceil(height / cellSize));
  const grid = new Float32Array(cols * rows);

  for (let gy = 0; gy < rows; gy++) {
    const y0 = gy * cellSize;
    const y1 = Math.min(height, y0 + cellSize);
    for (let gx = 0; gx < cols; gx++) {
      const x0 = gx * cellSize;
      const x1 = Math.min(width, x0 + cellSize);

      // Estimate local paper brightness using upper percentile sample (80th-ish via bright average)
      let maxVal = 0;
      let sum = 0;
      let count = 0;
      const step = Math.max(1, Math.floor(Math.min(x1 - x0, y1 - y0) / 8));

      for (let y = y0; y < y1; y += step) {
        const rowOffset = y * width;
        for (let x = x0; x < x1; x += step) {
          const v = luma[rowOffset + x];
          if (v > maxVal) maxVal = v;
          sum += v;
          count++;
        }
      }
      const avg = count > 0 ? sum / count : 240;
      // Bias towards brighter paper pixels so dark ink strokes don't drag background down
      grid[gy * cols + gx] = avg * 0.45 + maxVal * 0.55;
    }
  }

  return { grid, cols, rows, cellSize };
}

function sampleLocalBg(bgInfo, x, y) {
  const { grid, cols, rows, cellSize } = bgInfo;
  const fx = x / cellSize - 0.5;
  const fy = y / cellSize - 0.5;
  const x0 = Math.max(0, Math.min(cols - 1, Math.floor(fx)));
  const y0 = Math.max(0, Math.min(rows - 1, Math.floor(fy)));
  const x1 = Math.min(cols - 1, x0 + 1);
  const y1 = Math.min(rows - 1, y0 + 1);
  const tx = Math.max(0, Math.min(1, fx - x0));
  const ty = Math.max(0, Math.min(1, fy - y0));

  const top = grid[y0 * cols + x0] * (1 - tx) + grid[y0 * cols + x1] * tx;
  const bot = grid[y1 * cols + x0] * (1 - tx) + grid[y1 * cols + x1] * tx;
  return top * (1 - ty) + bot * ty;
}

/**
 * Extract ONLY the ink signature from a photo, removing the paper/shadow background.
 * Returns a new HTMLCanvasElement (optionally auto-cropped tight around the signature).
 */
export function processSignatureCanvas(sourceCanvas, options = {}) {
  const {
    sensitivity = 45, // 10 (strict) .. 90 (picks lighter strokes)
    boldness = 1.2, // 0.5 .. 2.5 alpha strength multiplier
    inkColor = 'original', // 'original' | 'black' | 'blue'
    transparent = true, // true = transparent PNG, false = pure white background
    autoCrop = true,
  } = options;

  const width = sourceCanvas.width;
  const height = sourceCanvas.height;
  const srcCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  const imgData = srcCtx.getImageData(0, 0, width, height);
  const d = imgData.data;

  const luma = new Float32Array(width * height);
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    luma[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  }

  const cellSize = Math.max(20, Math.round(Math.min(width, height) / 14));
  const bgInfo = buildLocalBackgroundGrid(luma, width, height, cellSize);

  // Higher sensitivity => lower threshold to detect fainter pen strokes
  const threshold = Math.max(10, 72 - sensitivity * 0.65);
  const feather = 18;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = width;
  outCanvas.height = height;
  const outCtx = outCanvas.getContext('2d');
  const outData = outCtx.createImageData(width, height);
  const out = outData.data;

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      const p = rowOffset + x;
      const i = p * 4;
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      const l = luma[p];

      // Chroma helps capture blue/colored pen strokes cleanly even if moderately bright
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const chroma = maxC - minC;

      const localBg = sampleLocalBg(bgInfo, x, y);
      const darkness = localBg - l + chroma * 0.38;

      if (darkness <= threshold) {
        if (transparent) {
          out[i] = 0;
          out[i + 1] = 0;
          out[i + 2] = 0;
          out[i + 3] = 0;
        } else {
          out[i] = 255;
          out[i + 1] = 255;
          out[i + 2] = 255;
          out[i + 3] = 255;
        }
        continue;
      }

      // Soft anti-aliased alpha so signature curves look natural, not jagged
      let strength = (darkness - threshold) / feather;
      strength = Math.max(0, Math.min(1, strength * boldness));
      const alphaByte = Math.round(strength * 255);

      if (alphaByte > 30) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }

      let outR = r;
      let outG = g;
      let outB = b;

      if (inkColor === 'black') {
        outR = 12;
        outG = 14;
        outB = 18;
      } else if (inkColor === 'blue') {
        outR = 18;
        outG = 56;
        outB = 168;
      } else {
        // Darken original ink slightly so it pops cleanly without grey haze
        outR = Math.max(0, Math.round(r * 0.72));
        outG = Math.max(0, Math.round(g * 0.72));
        outB = Math.max(0, Math.round(b * 0.78));
      }

      if (transparent) {
        out[i] = outR;
        out[i + 1] = outG;
        out[i + 2] = outB;
        out[i + 3] = alphaByte;
      } else {
        const inv = 1 - strength;
        out[i] = Math.round(outR * strength + 255 * inv);
        out[i + 1] = Math.round(outG * strength + 255 * inv);
        out[i + 2] = Math.round(outB * strength + 255 * inv);
        out[i + 3] = 255;
      }
    }
  }

  outCtx.putImageData(outData, 0, 0);

  // Auto-crop tightly around the detected signature strokes
  if (autoCrop && maxX > minX && maxY > minY) {
    const pad = Math.max(14, Math.round(Math.min(width, height) * 0.03));
    const cx = Math.max(0, minX - pad);
    const cy = Math.max(0, minY - pad);
    const cw = Math.min(width - cx, maxX - minX + pad * 2);
    const ch = Math.min(height - cy, maxY - minY + pad * 2);

    const cropCanvas = document.createElement('canvas');
    cropCanvas.width = cw;
    cropCanvas.height = ch;
    const cropCtx = cropCanvas.getContext('2d');
    cropCtx.drawImage(outCanvas, cx, cy, cw, ch, 0, 0, cw, ch);
    return cropCanvas;
  }

  return outCanvas;
}

/**
 * Process a regular scanned document page (shadow removal, contrast boost, B&W / Grayscale / Color / Original).
 */
export function processDocumentCanvas(sourceCanvas, options = {}) {
  const {
    filter = 'magic-bw', // 'magic-bw' | 'grayscale' | 'color' | 'original'
    contrast = 50, // 0 .. 100
  } = options;

  const width = sourceCanvas.width;
  const height = sourceCanvas.height;
  const outCanvas = document.createElement('canvas');
  outCanvas.width = width;
  outCanvas.height = height;
  const outCtx = outCanvas.getContext('2d');

  if (filter === 'original') {
    outCtx.drawImage(sourceCanvas, 0, 0);
    return outCanvas;
  }

  const srcCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  const imgData = srcCtx.getImageData(0, 0, width, height);
  const d = imgData.data;

  const luma = new Float32Array(width * height);
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    luma[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  }

  const cellSize = Math.max(28, Math.round(Math.min(width, height) / 10));
  const bgInfo = buildLocalBackgroundGrid(luma, width, height, cellSize);
  const gain = 0.8 + (contrast / 100) * 1.4; // 0.8 .. 2.2
  const outData = outCtx.createImageData(width, height);
  const out = outData.data;

  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      const p = rowOffset + x;
      const i = p * 4;
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      const l = luma[p];
      const localBg = Math.max(80, sampleLocalBg(bgInfo, x, y));

      if (filter === 'magic-bw') {
        // Normalize against local paper brightness so shadows turn pure white
        const norm = (l / localBg) * 255;
        const shifted = (norm - 192) * gain + 192;
        const val = shifted > 218 ? 255 : Math.max(0, Math.min(255, Math.round(shifted * 0.92)));
        out[i] = val;
        out[i + 1] = val;
        out[i + 2] = val;
        out[i + 3] = 255;
      } else if (filter === 'grayscale') {
        const norm = Math.min(255, (l / localBg) * 248);
        const val = Math.max(0, Math.min(255, Math.round((norm - 128) * (0.9 + (contrast / 100) * 0.6) + 128)));
        out[i] = val;
        out[i + 1] = val;
        out[i + 2] = val;
        out[i + 3] = 255;
      } else {
        // 'color' boost: whiten paper background while keeping ink/photo colors vivid
        const scale = 250 / localBg;
        out[i] = Math.max(0, Math.min(255, Math.round(r * scale)));
        out[i + 1] = Math.max(0, Math.min(255, Math.round(g * scale)));
        out[i + 2] = Math.max(0, Math.min(255, Math.round(b * scale)));
        out[i + 3] = 255;
      }
    }
  }

  outCtx.putImageData(outData, 0, 0);
  return outCanvas;
}

/**
 * Draw an image element rotated and percentage-cropped into a capped working canvas.
 */
export function buildWorkingCanvas(imgEl, { rotation = 0, crop = { top: 0, bottom: 0, left: 0, right: 0 }, maxDim = 1400 } = {}) {
  const nw = imgEl.naturalWidth || imgEl.width;
  const nh = imgEl.naturalHeight || imgEl.height;

  // Step 1: Rotate into temp canvas
  const rad = ((rotation % 360) + 360) % 360;
  const swap = rad === 90 || rad === 270;
  const rotW = swap ? nh : nw;
  const rotH = swap ? nw : nh;

  const temp = document.createElement('canvas');
  temp.width = rotW;
  temp.height = rotH;
  const tCtx = temp.getContext('2d');
  tCtx.translate(rotW / 2, rotH / 2);
  tCtx.rotate((rad * Math.PI) / 180);
  tCtx.drawImage(imgEl, -nw / 2, -nh / 2);

  // Step 2: Apply percentage crop
  const sx = Math.round((crop.left / 100) * rotW);
  const sy = Math.round((crop.top / 100) * rotH);
  const sw = Math.max(10, Math.round(((100 - crop.left - crop.right) / 100) * rotW));
  const sh = Math.max(10, Math.round(((100 - crop.top - crop.bottom) / 100) * rotH));

  // Step 3: Scale down if huge so phone processing stays instant
  const scale = Math.min(1, maxDim / Math.max(sw, sh));
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(sw * scale));
  out.height = Math.max(1, Math.round(sh * scale));
  const oCtx = out.getContext('2d');
  oCtx.drawImage(temp, sx, sy, sw, sh, 0, 0, out.width, out.height);
  return out;
}

export function canvasToPngFile(canvas, fileName = 'scan.png') {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Failed to export scan image'));
          return;
        }
        resolve(new File([blob], fileName, { type: 'image/png' }));
      },
      'image/png',
      1
    );
  });
}
