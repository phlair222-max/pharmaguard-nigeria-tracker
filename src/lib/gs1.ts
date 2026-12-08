// =====================================================================
// STEP 37d-2c: what a scanned code says.
//   * an ordinary barcode (EAN-13, UPC, Code 128, ...): its number
//   * a GS1 DataMatrix, the small square code that NAFDAC's traceability
//     rules ask for on medicine packs: the product number (GTIN, AI 01),
//     the expiry date (AI 17), the batch / lot (AI 10) and the serial
//     number (AI 21)
// Accepts what camera readers and USB scanners return (with or without the
// "]d2" prefix and the separator character, ASCII 29) and the written form
// "(01)06151234567891(17)280630(10)PCM2406".
// =====================================================================

export type ScanInfo = {
  raw: string;
  /** a GS1 code with a valid product number (GTIN) */
  isGs1: boolean;
  /** the number to look products up by: for a GS1 code its GTIN, as 13 digits when it starts with 0 */
  code: string;
  gtin?: string;
  batch?: string;
  /** the batch may have the next field stuck to it (a scanner that drops the separator) */
  batchUncertain?: boolean;
  /** YYYY-MM-DD */
  expiry?: string;
  serial?: string;
};

const GS = "\u001d";
// GS1 application identifiers whose value has a fixed length
const FIXED: Record<string, number> = {
  "00": 18, "01": 14, "02": 14, "03": 14, "11": 6, "12": 6, "13": 6, "15": 6, "16": 6, "17": 6, "20": 2, "7003": 10,
};
// ... and the variable-length ones (ended by the separator or the end of the code)
const VARIABLE = new Set([
  "10", "21", "22", "30", "37", "235", "240", "241", "242", "243", "250", "251", "253", "254", "400", "401", "403",
  "710", "711", "712", "713", "714", "715", "716", "7240",
]);

/** the GTIN check digit is right (mod 10, weights 3 and 1) */
export function validGtin(d: string): boolean {
  if (!/^\d{8}$|^\d{12,14}$/.test(d)) return false;
  let sum = 0;
  for (let i = d.length - 2, w = 3; i >= 0; i--, w = 4 - w) sum += Number(d[i]) * w;
  return (10 - (sum % 10)) % 10 === Number(d[d.length - 1]);
}

/** a GS1 expiry YYMMDD as YYYY-MM-DD (day 00 = the last day of that month); null if not a real date */
function gs1Date(v: string | undefined): string | undefined {
  if (!v || !/^\d{6}$/.test(v)) return undefined;
  const y = 2000 + Number(v.slice(0, 2)), m = Number(v.slice(2, 4));
  let d = Number(v.slice(4, 6));
  if (m < 1 || m > 12) return undefined;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (d === 0) d = last;
  if (d > last) return undefined;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function parseElementString(s: string): { fields: Record<string, string>; batchRanToEnd: boolean } {
  const fields: Record<string, string> = {};
  let batchRanToEnd = false;
  let i = 0;
  while (i < s.length) {
    if (s[i] === GS) { i++; continue; }
    let ai = "";
    for (const n of [2, 3, 4]) {
      const a = s.slice(i, i + n);
      if (a in FIXED || VARIABLE.has(a)) { ai = a; break; }
    }
    if (!ai) break; // an identifier this app does not know: stop (what came before is kept)
    i += ai.length;
    if (ai in FIXED) {
      fields[ai] = s.slice(i, i + FIXED[ai]);
      i += FIXED[ai];
    } else {
      const j = s.indexOf(GS, i);
      fields[ai] = j < 0 ? s.slice(i) : s.slice(i, j);
      if (ai === "10" && j < 0) batchRanToEnd = true;
      i = j < 0 ? s.length : j + 1;
    }
  }
  return { fields, batchRanToEnd };
}

export function parseScan(input: string): ScanInfo {
  const raw = String(input ?? "").replace(/[\r\n]+$/g, "");
  let s = raw.trim();
  // symbology prefixes some readers add: ]d2 (GS1 DataMatrix), ]Q3 (GS1 QR), ]C1 (GS1-128), ]e0, ]E0 ...
  const sym = s.match(/^\][A-Za-z]\d/);
  if (sym) s = s.slice(3);
  let fields: Record<string, string> = {};
  let batchRanToEnd = false;
  const paren = /^\(\d{2,4}\)/.test(s);
  if (paren) {
    for (const m of s.matchAll(/\((\d{2,4})\)([^(]*)/g)) fields[m[1]] = m[2].trim();
  } else if (s.startsWith(GS) || /^01\d{14}/.test(s)) {
    ({ fields, batchRanToEnd } = parseElementString(s));
  }
  const gtin = fields["01"];
  if (gtin && /^\d{14}$/.test(gtin) && validGtin(gtin)) {
    const hasSeparator = s.includes(GS);
    return {
      raw, isGs1: true, gtin,
      code: gtin.startsWith("0") ? gtin.slice(1) : gtin,
      batch: fields["10"] ? fields["10"].trim() : undefined,
      batchUncertain: !!fields["10"] && !paren && !hasSeparator && batchRanToEnd && fields["10"].length > 0,
      expiry: gs1Date(fields["17"]),
      serial: fields["21"] || undefined,
    };
  }
  return { raw, isGs1: false, code: s.replace(new RegExp(GS, "g"), "") };
}

/** a product number in one comparable form: digits padded to 14 (so EAN-13, UPC-A and GTIN-14 of one product match) */
export function barcodeKey(v: string | null | undefined): string {
  const t = String(v ?? "").trim();
  if (/^\d{8}$|^\d{12,14}$/.test(t)) return t.padStart(14, "0");
  return t.toUpperCase();
}

/** the product's saved barcode is the scanned code */
export function sameBarcode(saved: string | null | undefined, scanned: ScanInfo): boolean {
  const k = barcodeKey(saved);
  if (!k) return false;
  if (k === barcodeKey(scanned.code)) return true;
  // a barcode saved before this step as the whole GS1 text
  return scanned.isGs1 && !!saved && parseScan(saved).gtin === scanned.gtin;
}

/** the product's batch is the batch on the scanned pack (allowing for a separator the scanner dropped) */
export function sameBatch(saved: string | null | undefined, scanned: ScanInfo): boolean {
  const a = String(saved ?? "").trim().toLowerCase();
  const b = String(scanned.batch ?? "").trim().toLowerCase();
  if (!a || !b) return false;
  return a === b || (!!scanned.batchUncertain && b.startsWith(a));
}
