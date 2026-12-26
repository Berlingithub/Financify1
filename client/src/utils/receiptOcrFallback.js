import { createWorker } from 'tesseract.js';

// These files are shipped from client/public so the scanner does not depend on
// an OpenAI balance or a third-party CDN being reachable at scan time.
const OCR_ASSET_PATH = process.env.PUBLIC_URL || '';
const OCR_OPTIONS = {
  workerPath: `${OCR_ASSET_PATH}/tesseract/worker.min.js`,
  corePath: `${OCR_ASSET_PATH}/tesseract/tesseract-core-lstm.wasm.js`,
  langPath: `${OCR_ASSET_PATH}/tessdata`,
  gzip: false,
};

const NUMBER_TOKEN = '(\\d{1,3}(?:,\\d{2,3})+(?:\\.\\d{1,2})?|\\d+(?:\\.\\d{1,2})?)';
const CURRENCY_TOKEN = '(?:rs\\.?|inr|₹|\\$)';

const MONTH_MAP = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
};

function parseAmount(raw) {
  if (!raw) return NaN;
  return Number(String(raw).replace(/,/g, ''));
}

function pushAmountMatches(pattern, text, into) {
  for (const match of text.matchAll(pattern)) {
    const n = parseAmount(match[1]);
    if (Number.isFinite(n) && n > 0) into.push(n);
  }
}

function isNonTotalLine(line) {
  if (/sub[\s-]*total/i.test(line)) return true;
  return /\btotal\s+(?:items?|qty|quantity|units?|pcs|pieces?|count|savings?|discount|tax|gst|cgst|sgst|igst)\b/i.test(line);
}

function extractAmountsFromText(text) {
  const lines = text.split('\n');

  // Prefer strongly labelled final totals first.
  const strongTotalAmounts = [];
  const strongPattern = new RegExp(
    `(?:grand\\s+total|bill\\s+amount|net\\s+amount|net\\s+payable|amount\\s+payable|payable\\s+amount|total\\s+amount|total\\s+paid|amount\\s+due|balance\\s+due)\\s*[:\\-\\.]?\\s*${CURRENCY_TOKEN}?\\s*${NUMBER_TOKEN}`,
    'gi'
  );
  pushAmountMatches(strongPattern, text, strongTotalAmounts);

  // Standalone `total` lines (skip subtotal and count/tax totals).
  const plainTotalAmounts = [];
  const plainTotalPattern = new RegExp(
    `\\btotal\\b\\s*[:\\-\\.]?\\s*${CURRENCY_TOKEN}?\\s*${NUMBER_TOKEN}`,
    'gi'
  );
  for (const line of lines) {
    if (isNonTotalLine(line)) continue;
    pushAmountMatches(plainTotalPattern, line, plainTotalAmounts);
  }

  // Currency-prefixed numbers (support both INR and USD notations).
  const currencyAmounts = [];
  const currencyPattern = new RegExp(`${CURRENCY_TOKEN}\\s*${NUMBER_TOKEN}`, 'gi');
  pushAmountMatches(currencyPattern, text, currencyAmounts);

  // Last-resort numeric candidates from non-metadata lines.
  const genericAmounts = lines
    .filter((line) => !/(?:bill|invoice|table|order|gst|gstin|tax|reg|pan|ref|txn|utr|card|acct|account)\s*(?:no|number|#|:)/i.test(line))
    .filter((line) => !/#\s*\d+/.test(line))
    .filter((line) => !/\b(?:tel|phone|ph\.?|mob|mobile|fax|date|time|wait|pin|pincode|zip)\b/i.test(line))
    .filter((line) => !/\b[A-Z]{2}\s+\d{5}(?:-\d{4})?\b/.test(line))
    .filter((line) => !/[a-z]-\s*\d{6}\b/i.test(line))
    .flatMap((line) => [...line.matchAll(new RegExp(`\\b${NUMBER_TOKEN}\\b`, 'g'))].map((m) => parseAmount(m[1])))
    .filter((n) => Number.isFinite(n) && n >= 10 && n < 100000);

  return [...new Set([...strongTotalAmounts, ...plainTotalAmounts, ...currencyAmounts, ...genericAmounts])]
    .filter((n) => Number.isFinite(n) && n > 0)
    .slice(0, 4);
}

function guessMerchant(text) {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 2 && l.length < 60);

  for (const line of lines.slice(0, 10)) {
    if (/^[\d\s\-./#:()]+$/.test(line)) continue;
    if (/^(date|time|bill|invoice|tax\s+invoice|receipt|cash\s+memo|original|duplicate|gst|gstin|tax|total|amount|table|tel|phone|ph\.?)\b/i.test(line)) continue;
    return line.slice(0, 80);
  }

  return 'Receipt purchase';
}

function formatValidDate(yearStr, monthStr, dayStr) {
  const year = yearStr.length === 2 ? `20${yearStr}` : yearStr;
  const month = String(monthStr).padStart(2, '0');
  const day = String(dayStr).padStart(2, '0');
  const yNum = Number(year);
  const mNum = Number(month);
  const dNum = Number(day);
  if (mNum < 1 || mNum > 12 || dNum < 1 || dNum > 31) return null;
  const parsed = new Date(yNum, mNum - 1, dNum);
  if (
    parsed.getFullYear() !== yNum ||
    parsed.getMonth() !== mNum - 1 ||
    parsed.getDate() !== dNum
  ) {
    return null;
  }
  return `${year}-${month}-${day}`;
}

function extractDate(text) {
  // YYYY-MM-DD
  const isoMatch = text.match(/\b(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})\b/);
  if (isoMatch) {
    const [, year, month, day] = isoMatch;
    const formatted = formatValidDate(year, month, day);
    if (formatted) return formatted;
  }

  // DD-Mon-YY(YY) e.g. 1-Nov-19, 01 Nov 2019
  const dmyTextMatch = text.match(/\b(\d{1,2})[\s\/-]+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s\/,-]+(\d{2,4})\b/i);
  if (dmyTextMatch) {
    const [, day, mon, year] = dmyTextMatch;
    const month = MONTH_MAP[mon.slice(0, 3).toLowerCase()];
    const formatted = formatValidDate(year, month, day);
    if (formatted) return formatted;
  }

  // Mon DD, YYYY e.g. Nov 1, 2019
  const mdyTextMatch = text.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s]+(\d{1,2}),?[\s]+(\d{4})\b/i);
  if (mdyTextMatch) {
    const [, mon, day, year] = mdyTextMatch;
    const month = MONTH_MAP[mon.slice(0, 3).toLowerCase()];
    const formatted = formatValidDate(year, month, day);
    if (formatted) return formatted;
  }

  // DD/MM/YY(YY) (India default) or MM/DD/YY(YY) when second part > 12
  const numericMatch = text.match(/\b(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})\b/);
  if (numericMatch) {
    const [, first, second, rawYear] = numericMatch;
    let day = first;
    let month = second;
    if (Number(second) > 12 && Number(first) <= 12) {
      month = first;
      day = second;
    }
    return formatValidDate(rawYear, month, day);
  }

  return null;
}

function extractPaymentMode(text) {
  if (/\b(upi|gpay|google\s*pay|phonepe|paytm|bhim)\b/i.test(text)) return 'UPI';
  if (/\bdebit\s*card\b/i.test(text)) return 'debit card';
  if (/\bcredit\s*card\b/i.test(text)) return 'credit card';
  if (/\b(visa|mastercard|amex|rupay)\b/i.test(text)) return 'credit card';
  if (/\bwallet\b/i.test(text)) return 'digital wallets';
  if (/\bcash\b/i.test(text)) return 'cash';
  if (/\b(net\s*banking|neft|imps|rtgs)\b/i.test(text)) return 'net banking';
  return 'others';
}

export async function parseReceiptWithOcr(file, onProgress, timeoutMs = 60000) {
  if (!file) {
    throw new Error('Receipt image is required.');
  }

  let worker = null;
  let timeoutId = null;
  let settled = false;
  let rejectWorkerError;

  const workerErrorPromise = new Promise((_, reject) => {
    rejectWorkerError = reject;
  });

  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      if (!settled) {
        reject(new Error('OCR timed out'));
      }
    }, timeoutMs);
  });

  try {
    const run = async () => {
      worker = await createWorker('eng', 1, {
        ...OCR_OPTIONS,
        logger: (m) => {
          if (m.status === 'recognizing text' && onProgress) {
            onProgress(Math.round(m.progress * 100));
          }
        },
        errorHandler: (err) => {
          const message = typeof err === 'string' ? err : err?.message || 'OCR worker error';
          rejectWorkerError(new Error(message));
        },
      });

      const result = await worker.recognize(file);
      return result.data?.text || '';
    };

    const text = await Promise.race([run(), workerErrorPromise, timeoutPromise]);
    settled = true;

    const amounts = extractAmountsFromText(text);
    const amount = amounts[0];

    if (!amount) {
      throw new Error('OCR could not detect an amount. Enter the transaction manually.');
    }

    return {
      merchant: guessMerchant(text),
      amount: Math.round(amount * 100) / 100,
      date: extractDate(text),
      category: 'Others',
      paymentMode: extractPaymentMode(text),
      confidence: 'low',
      lineItems: [],
      alternativeAmounts: amounts.slice(1),
      source: 'tesseract-ocr',
      rawText: text.slice(0, 500),
    };
  } finally {
    settled = true;
    if (timeoutId) clearTimeout(timeoutId);
    if (worker) {
      try {
        await worker.terminate();
      } catch {
        // Ignore terminate errors during cleanup
      }
    }
  }
}
