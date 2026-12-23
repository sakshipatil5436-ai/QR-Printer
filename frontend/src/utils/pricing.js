export const PAPER_MULTIPLIERS = {
  A4: 1,
  Legal: 1.25,
  A3: 2,
  Photo: 3,
};

export const PAPER_LABELS = {
  A4: 'A4 (Standard)',
  Legal: 'Legal',
  A3: 'A3 (Large)',
  Photo: '4×6 Photo',
};

export const DEFAULT_RATES = {
  bwSingle: 2,
  bwDuplex: 3,
  colorSingle: 10,
  colorDuplex: 18,
  stapleFee: 5,
  spiralFee: 30,
};

/**
 * Parse a page range string like "1-4, 7, 9-10" against totalPages.
 * Returns { valid, pages, count, error }
 */
export function parsePageRange(rangeStr, totalPages) {
  const max = Math.max(1, Number(totalPages) || 1);
  if (!rangeStr || !rangeStr.trim()) {
    return { valid: true, pages: null, count: max, error: null };
  }

  const parts = rangeStr.split(',').map((p) => p.trim()).filter(Boolean);
  const selected = new Set();

  for (const part of parts) {
    if (/^\d+$/.test(part)) {
      const n = Number(part);
      if (n < 1 || n > max) {
        return { valid: false, pages: null, count: max, error: `Page ${n} is out of range (1-${max})` };
      }
      selected.add(n);
    } else if (/^\d+\s*-\s*\d+$/.test(part)) {
      const [startRaw, endRaw] = part.split('-').map((s) => Number(s.trim()));
      const start = Math.min(startRaw, endRaw);
      const end = Math.max(startRaw, endRaw);
      if (start < 1 || end > max) {
        return { valid: false, pages: null, count: max, error: `Range ${start}-${end} exceeds 1-${max}` };
      }
      for (let i = start; i <= end; i++) {
        selected.add(i);
      }
    } else {
      return { valid: false, pages: null, count: max, error: `Invalid format: "${part}"` };
    }
  }

  if (selected.size === 0) {
    return { valid: false, pages: null, count: max, error: 'Select at least 1 page' };
  }

  return {
    valid: true,
    pages: Array.from(selected).sort((a, b) => a - b),
    count: selected.size,
    error: null,
  };
}

/**
 * Calculate pricing for a single document item.
 * Rates for duplex are per physical sheet (front+back = 2 logical pages).
 */
export function calculateItemPrice(item, rates = DEFAULT_RATES) {
  const r = { ...DEFAULT_RATES, ...rates };
  const totalPages = Math.max(1, Number(item.totalPages) || 1);
  const copies = Math.max(1, Number(item.copies) || 1);
  const parsed = item.pageRangeMode === 'custom'
    ? parsePageRange(item.pageRange, totalPages)
    : { valid: true, count: totalPages };

  const selectedPages = parsed.count;
  const mult = PAPER_MULTIPLIERS[item.paperSize] || 1;
  const isColor = item.colorMode === 'color';
  const isDuplex = item.sides === 'duplex';

  let printCostPerCopy = 0;
  let sheetsPerCopy = selectedPages;

  if (isDuplex) {
    const fullSheets = Math.floor(selectedPages / 2);
    const singleRemainder = selectedPages % 2;
    sheetsPerCopy = fullSheets + singleRemainder;
    const duplexRate = (isColor ? r.colorDuplex : r.bwDuplex) * mult;
    const singleRate = (isColor ? r.colorSingle : r.bwSingle) * mult;
    printCostPerCopy = fullSheets * duplexRate + singleRemainder * singleRate;
  } else {
    const singleRate = (isColor ? r.colorSingle : r.bwSingle) * mult;
    printCostPerCopy = selectedPages * singleRate;
  }

  const finishingPerCopy =
    item.binding === 'spiral' ? r.spiralFee :
    item.binding === 'staple' ? r.stapleFee : 0;

  const unitTotal = roundCurrency(printCostPerCopy + finishingPerCopy);
  const total = roundCurrency(unitTotal * copies);

  return {
    selectedPages,
    sheetsPerCopy,
    totalSheets: sheetsPerCopy * copies,
    printCostPerCopy: roundCurrency(printCostPerCopy),
    finishingPerCopy: roundCurrency(finishingPerCopy),
    unitTotal,
    total,
    rangeValid: parsed.valid,
    rangeError: parsed.error || null,
  };
}

export function calculateOrderTotal(items, rates = DEFAULT_RATES) {
  let subtotal = 0;
  let totalSheets = 0;
  let totalPages = 0;

  const breakdown = items.map((item) => {
    const calc = calculateItemPrice(item, rates);
    subtotal += calc.total;
    totalSheets += calc.totalSheets;
    totalPages += calc.selectedPages * (Number(item.copies) || 1);
    return { itemId: item.id, ...calc };
  });

  return {
    total: roundCurrency(subtotal),
    totalSheets,
    totalPages,
    breakdown,
  };
}

function roundCurrency(num) {
  return Math.round((Number(num) + Number.EPSILON) * 100) / 100;
}

export function formatINR(amount) {
  const num = Number(amount) || 0;
  return Number.isInteger(num) ? `₹${num}` : `₹${num.toFixed(2)}`;
}
