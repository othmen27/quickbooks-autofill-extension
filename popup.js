// Alot of the features are hardcoded for now, but could be made configurable in the future if needed
const API_ROOT = 'Put your API root here'; // example: https://api.example.com
const FIXED_BILL_NO = 'Put Bill Number Here'; // Used for bill parsing to fill in the Bill No field

const COMPANY_NAME = 'Put Name Here'; // Used for GotSport parsing to filter out rows

const parseMoney = s => {
  if (!s) return 0;
  const raw = String(s).trim().replace(/[$,]/g, '');
  const isParenNegative = /^\(.*\)$/.test(raw);
  const n = parseFloat(raw.replace(/[()]/g, ''));
  return isNaN(n) ? 0 : (isParenNegative ? -n : n);
};
const fmt = n => '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function normalizeHeaderKey(value) {
  return String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function getRowValue(row, keys) {
  const entries = Object.entries(row || {});
  for (const key of keys) {
    const normalizedKey = normalizeHeaderKey(key);
    const exactMatch = entries.find(([rowKey, rowValue]) => normalizeHeaderKey(rowKey) === normalizedKey && String(rowValue || '').trim());
    if (exactMatch) return exactMatch[1];
  }

  for (const key of keys) {
    const normalizedKey = normalizeHeaderKey(key);
    const partialMatch = entries.find(([rowKey, rowValue]) => {
      const rowKeyNormalized = normalizeHeaderKey(rowKey);
      return (rowKeyNormalized.includes(normalizedKey) || normalizedKey.includes(rowKeyNormalized)) && String(rowValue || '').trim();
    });
    if (partialMatch) return partialMatch[1];
  }

  return '';
}

function columnIndexFromRef(ref) {
  const letters = String(ref || '').match(/^[A-Z]+/i)?.[0].toUpperCase() || '';
  let index = 0;
  for (const ch of letters) {
    index = (index * 26) + (ch.charCodeAt(0) - 64);
  }
  return Math.max(0, index - 1);
}

function decodeXml(bytes) {
  return new TextDecoder('utf-8').decode(bytes);
}

function parseXml(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) {
    throw new Error('Failed to parse XLSX XML content');
  }
  return doc;
}

async function inflateRaw(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function findEndOfCentralDirectory(bytes) {
  for (let i = bytes.length - 22; i >= 0; i--) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) {
      return i;
    }
  }
  return -1;
}

async function unzipXlsx(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);
  const eocdOffset = findEndOfCentralDirectory(bytes);
  if (eocdOffset < 0) throw new Error('Invalid XLSX file');

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const centralDirectoryOffset = view.getUint32(eocdOffset + 16, true);
  const entries = {};
  let pointer = centralDirectoryOffset;

  for (let index = 0; index < totalEntries; index++) {
    if (view.getUint32(pointer, true) !== 0x02014b50) break;

    const compressionMethod = view.getUint16(pointer + 10, true);
    const compressedSize = view.getUint32(pointer + 20, true);
    const fileNameLength = view.getUint16(pointer + 28, true);
    const extraLength = view.getUint16(pointer + 30, true);
    const commentLength = view.getUint16(pointer + 32, true);
    const localHeaderOffset = view.getUint32(pointer + 42, true);
    const fileName = decodeXml(bytes.slice(pointer + 46, pointer + 46 + fileNameLength));

    const localNameLength = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLength = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLength + localExtraLength;
    const compressedBytes = bytes.slice(dataStart, dataStart + compressedSize);

    let fileBytes;
    if (compressionMethod === 0) {
      fileBytes = compressedBytes;
    } else if (compressionMethod === 8) {
      fileBytes = await inflateRaw(compressedBytes);
    } else {
      throw new Error(`Unsupported XLSX compression method: ${compressionMethod}`);
    }

    entries[fileName] = fileBytes;
    pointer += 46 + fileNameLength + extraLength + commentLength;
  }

  return entries;
}

function getSharedStrings(entries) {
  const sharedStringsBytes = entries['xl/sharedStrings.xml'];
  if (!sharedStringsBytes) return [];
  const doc = parseXml(decodeXml(sharedStringsBytes));
  return [...doc.getElementsByTagName('si')].map((si) => {
    const parts = [...si.getElementsByTagName('t')].map((node) => node.textContent || '');
    return parts.join('');
  });
}

function getFirstSheetPath(entries) {
  const workbookBytes = entries['xl/workbook.xml'];
  if (!workbookBytes) return entries['xl/worksheets/sheet1.xml'] ? 'xl/worksheets/sheet1.xml' : null;

  const workbookDoc = parseXml(decodeXml(workbookBytes));
  const firstSheet = [...workbookDoc.getElementsByTagName('sheet')][0];
  if (!firstSheet) return entries['xl/worksheets/sheet1.xml'] ? 'xl/worksheets/sheet1.xml' : null;

  const relId = firstSheet.getAttribute('r:id') || firstSheet.getAttribute('id');
  const relsBytes = entries['xl/_rels/workbook.xml.rels'];
  const relsDoc = relsBytes ? parseXml(decodeXml(relsBytes)) : null;
  const rels = relsDoc ? [...relsDoc.getElementsByTagName('Relationship')].reduce((acc, rel) => {
    acc[rel.getAttribute('Id')] = rel.getAttribute('Target') || '';
    return acc;
  }, {}) : {};

  const target = relId && rels[relId] ? rels[relId] : 'worksheets/sheet1.xml';
  const normalized = String(target || '').replace(/^\/+/, '').replace(/^\.\.\/+/, '');
  const path = normalized.startsWith('xl/') ? normalized : `xl/${normalized}`;
  return entries[path] ? path : (entries['xl/worksheets/sheet1.xml'] ? 'xl/worksheets/sheet1.xml' : null);
}

function parseSheetRows(sheetXml, sharedStrings) {
  const doc = parseXml(sheetXml);
  const rows = [];

  for (const rowEl of [...doc.getElementsByTagName('row')]) {
    const row = {};
    for (const cellEl of [...rowEl.getElementsByTagName('c')]) {
      const ref = cellEl.getAttribute('r') || '';
      const cellType = cellEl.getAttribute('t') || '';
      const cellIndex = columnIndexFromRef(ref);
      let cellValue = '';

      if (cellType === 's') {
        const idx = Number(cellEl.getElementsByTagName('v')[0]?.textContent || '');
        cellValue = sharedStrings[idx] || '';
      } else if (cellType === 'inlineStr') {
        cellValue = [...cellEl.getElementsByTagName('t')].map((node) => node.textContent || '').join('');
      } else if (cellType === 'b') {
        cellValue = cellEl.getElementsByTagName('v')[0]?.textContent === '1' ? 'TRUE' : 'FALSE';
      } else {
        cellValue = cellEl.getElementsByTagName('v')[0]?.textContent || '';
      }

      row[cellIndex] = cellValue;
    }
    rows.push(row);
  }

  return rows;
}

function rowsToObjects(rows) {
  if (!rows.length) return [];

  const headerHints = ['division', 'devision', 'amount', 'fee', 'total', 'price', 'charge', 'category', 'type', 'coach', 'due'];
  let headerRowIndex = -1;
  let bestScore = -1;

  rows.slice(0, Math.min(rows.length, 15)).forEach((row, index) => {
    const values = Object.values(row).map((value) => String(value || '').trim().toLowerCase()).filter(Boolean);
    if (!values.length) return;
    const score = values.reduce((total, value) => {
      const hintBonus = headerHints.some((hint) => value.includes(hint)) ? 3 : 0;
      return total + 1 + hintBonus;
    }, 0);
    if (score > bestScore) {
      bestScore = score;
      headerRowIndex = index;
    }
  });

  if (headerRowIndex < 0) return [];

  const headerRow = rows[headerRowIndex];
  const headers = [];
  Object.entries(headerRow).forEach(([index, value]) => {
    headers[Number(index)] = String(value || '').trim();
  });

  const objects = [];
  for (const row of rows.slice(headerRowIndex + 1)) {
    const obj = {};
    Object.entries(row).forEach(([index, value]) => {
      const header = headers[Number(index)];
      if (header) obj[header] = value;
    });
    if (Object.values(obj).some((value) => String(value || '').trim())) objects.push(obj);
  }

  return objects;
}

async function parseRefreeFeesXlsx(file) {
  const entries = await unzipXlsx(await file.arrayBuffer());
  const sharedStrings = getSharedStrings(entries);
  const sheetPath = getFirstSheetPath(entries);

  if (!sheetPath) {
    throw new Error('Could not find a worksheet in the XLSX file');
  }

  const sheetXmlBytes = entries[sheetPath];
  if (!sheetXmlBytes) {
    throw new Error('Could not read the first worksheet from the XLSX file');
  }

  const rows = rowsToObjects(parseSheetRows(decodeXml(sheetXmlBytes), sharedStrings));
  const lineItems = rows.map((row) => {
    const category = String(getRowValue(row, ['Category', 'Type', 'Category Name'])).trim();
    if (category && !/refree|referee/i.test(category)) return null;

    const division = String(getRowValue(row, ['Division', 'Devision', 'Division Name'])).trim();
    const amountValue = getRowValue(row, ['Amount', 'Fee', 'Total', 'Price', 'Charge', 'Rate']);
    const amount = parseMoney(amountValue);

    if (!division || !amount) return null;

    return {
      product: 'Refree Fees',
      description: division,
      class: 'Recreational',
      amount,
    };
  }).filter(Boolean);

  if (!lineItems.length) {
    throw new Error('No Refree Fees rows were found in the XLSX file');
  }

  return { lineItems, fillMode: 'confirm-between-rows' };
}

async function parseRefFeesBillXlsx(file) {
  const entries = await unzipXlsx(await file.arrayBuffer());
  const sharedStrings = getSharedStrings(entries);
  const sheetPath = getFirstSheetPath(entries);

  if (!sheetPath) {
    throw new Error('Could not find a worksheet in the XLSX file');
  }

  const sheetXmlBytes = entries[sheetPath];
  if (!sheetXmlBytes) {
    throw new Error('Could not read the first worksheet from the XLSX file');
  }

  const rows = rowsToObjects(parseSheetRows(decodeXml(sheetXmlBytes), sharedStrings));
  const billItems = rows.map((row) => {
    const category = String(getRowValue(row, ['Category', 'CATEGORY'])).trim() || '2240 - Tournament Reg Fees';
    const description = String(getRowValue(row, ['Description', 'DESCRIPTION', 'Devision', 'Division'])).trim();
    const customer = String(getRowValue(row, ['Customer', 'CUSTOMER'])).trim();
    const className = String(getRowValue(row, ['Class', 'CLASS'])).trim() || 'Chelsea';
    const amountValue = getRowValue(row, ['Amount', 'AMOUNT', 'Total', 'TOTAL']);
    const amount = parseMoney(amountValue);

    if (!description || !amount) return null;

    return {
      category,
      description,
      customer,
      class: className,
      amount,
    };
  }).filter(Boolean);

  if (!billItems.length) {
    throw new Error('No bill rows were found in the XLSX file');
  }

  return { billItems, fillMode: 'confirm-between-rows', fillTarget: 'bill', billNo: FIXED_BILL_NO };
}

const REFEREE_FEE_CATEGORY = '2203 - Referee Fees';
const REFEREE_FEE_CLASS = 'Recreational';

async function parseRefereeQueueXlsx(file) {
  const entries = await unzipXlsx(await file.arrayBuffer());
  const sharedStrings = getSharedStrings(entries);
  const sheetPath = getFirstSheetPath(entries);

  if (!sheetPath) {
    throw new Error('Could not find a worksheet in the XLSX file');
  }

  const sheetXmlBytes = entries[sheetPath];
  if (!sheetXmlBytes) {
    throw new Error('Could not read the first worksheet from the XLSX file');
  }

  const rows = rowsToObjects(parseSheetRows(decodeXml(sheetXmlBytes), sharedStrings));
  let skippedCount = 0;

  const queueItems = rows.map((row, i) => {
    const division = String(getRowValue(row, ['Division', 'Devision'])).trim();

    const amountValue = getRowValue(row, ['TOTAL DUE', 'Total Due', 'TTL AMT', 'Ttl Amt', 'TOTAL', 'Total']);
    const amount = parseMoney(amountValue);

    if (!division || !amount) {
      skippedCount++;
      console.warn(`[StinkyWinky] Skipping roster row ${i + 2} (no Division or no usable amount):`, row);
      return null;
    }

    const coach = String(getRowValue(row, ['Coach', 'COACH'])).trim();
    const firstName = String(getRowValue(row, ['First Name', 'FIRST NAME', 'FirstName'])).trim();
    const lastName = String(getRowValue(row, ['Last Name', 'LAST NAME', 'LastName'])).trim();
    const personName = (firstName || lastName) ? `${firstName} ${lastName}`.trim() : coach;

    return {
      category: REFEREE_FEE_CATEGORY,
      description: division,
      class: REFEREE_FEE_CLASS,
      amount,
      label: `${personName || 'Unknown'} - ${division} - ${fmt(amount)}`,
    };
  }).filter(Boolean);

  if (skippedCount > 0) {
    console.warn(`[StinkyWinky] Skipped ${skippedCount} roster row(s) with no Division or no usable amount see warnings above for details.`);
  }

  if (!queueItems.length) {
    throw new Error('No referee roster rows with a Division and a usable amount (TOTAL DUE / TTL AMT) were found in the XLSX file');
  }

  return { queueItems, skippedCount };
}

function splitCSVLine(line) {
  const res = []; let cur = ''; let inQ = false;
  for (const c of line) {
    if (c === '"') { inQ = !inQ; }
    else if (c === ',' && !inQ) { res.push(cur); cur = ''; }
    else { cur += c; }
  }
  res.push(cur);
  return res;
}

function parseCSV(text) {
  const lines = text.split(/\r?\n/);
  let headers = null;
  const rows = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    const cols = splitCSVLine(line);
    if (!headers) { headers = cols.map(h => h.trim()); continue; }
    if (cols.length < 5) continue;
    const obj = {};
    headers.forEach((h, i) => obj[h] = (cols[i] || '').trim());
    if (obj['Order ID'] && obj['Program']) rows.push(obj);
  }
  return rows;
}

function analyzeSC(rows) {
  const buckets = {
    select: { label: 'Select', visaMC: 0, ccFee: 0, volunteerBuyout: 0, earlyBird: 0, count: 0, refunds: [] },
    rec:    { label: 'Recreational', visaMC: 0, ccFee: 0, volunteerBuyout: 0, earlyBird: 0, count: 0, refunds: [] }
  };
  for (const r of rows) {
    const prog = (r['Program'] || '').toLowerCase();
    const key = prog.includes('select') ? 'select' : (prog.includes('rec') ? 'rec' : null);
    if (!key) continue;
    const b = buckets[key];
    b.count++;
    b.visaMC += parseMoney(r['Visa/MC Payments']);
    b.ccFee  += parseMoney(r['CC Fee']);
    b.volunteerBuyout += parseMoney(r['Non-Volunteer Fee']);
    b.earlyBird += Math.abs(parseMoney(r['Early Bird Discount']));
    const ref = Math.abs(parseMoney(r['Visa/MC Refunds']));
    if (ref > 0) b.refunds.push({ name: r['Player Last Name'] || 'Unknown', amount: ref });
  }
  return buckets;
}
function parseGotSport(text) {
  const lines = text.split(/\r?\n/);
  const players = { total: 0, count: 0 };
  const camps = {};

  for (let i = 0; i < lines.length; i++) {
    const parts = lines[i].split('\t');
    if (!/^\d{7,}$/.test(parts[0].trim())) continue;
    if (!parts[1] || (!parts[1].includes('Chelsea') && !parts[1].includes(COMPANY_NAME))) continue;
    const programName = parts[1].trim();
    const amtLineParts = (lines[i + 2] || '').split('\t');
    let amt = parseMoney(amtLineParts[1] || '0');
    let acctLineParts = (lines[i + 9] || '').split('\t');
    if (amt === 0) {
      const alt = (lines[i + 1] || '').split('\t');
      amt = parseMoney(alt[1] || '0');
      if (amt === 0) continue;
      acctLineParts = (lines[i + 8] || '').split('\t');
    }
    const acctCode = (acctLineParts[2] || acctLineParts[1] || '').trim();
    const is1200 = acctCode.includes('1200');
    const is1202 = acctCode.includes('1202');

    if (is1200) {
      players.total += amt;
      players.count++;
    } else if (is1202) {
      const isElite = /elite/i.test(programName);
      const dateMatch = programName.match(/(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+[\d]+[-–][\d]+/i);
      const dateStr = dateMatch ? dateMatch[0] : '';
      const key = (isElite ? 'ELITE  ' : '') + (dateStr || programName.replace(new RegExp(`Chelsea OC|${COMPANY_NAME}\/Chelsea|Chelsea|Soccer Camp|2026|ELITE`, 'gi'), '').replace(/\s+/g, ' ').trim());
      if (!camps[key]) camps[key] = { label: key, dateStr, isElite, total: 0, count: 0 };
      camps[key].total += amt;
      camps[key].count++;
    }
  }
  return { players, camps };
}

function buildLineItems(gsData, scData) {
  const lines = [];

  if (gsData) {
    if (gsData.players.total > 0) {
      lines.push({
        product:     'Player Registration Fee',
        description: 'Player Registration Fee',
        class:       'Chelsea',
        amount:      gsData.players.total,
      });
    }
    Object.values(gsData.camps).sort((a, b) => a.label.localeCompare(b.label)).forEach(c => {
      const product = 'Camp Registration Fee';
      let desc = '';
      if (c.isElite) {
        desc = c.dateStr
          ? `${product} - ${c.dateStr} ELITE`
          : `${product} - ${c.label}`;
      } else {
        desc = c.dateStr
          ? `${product} - ${c.dateStr}`
          : `${product} - ${c.label}`;
      }

      lines.push({
        product,
        description: desc,
        class:       'Chelsea',
        amount:      c.total,
      });
    });
  }

  if (scData) {
    ['select', 'rec'].forEach(key => {
      const b = scData[key];
      if (b.count === 0) return;
      const className = key === 'select' ? 'Select' : 'Recreational';

      if (b.visaMC > 0) {
        lines.push({
          product:     'Player Registration Fee',
          description: 'Player Registration Fee',
          class:       className,
          amount:      b.visaMC,
        });
      }
      if (b.ccFee > 0) {
        lines.push({
          product:     'CC Processing Fee',
          description: 'CC Processing Fee',
          class:       className,
          amount:      -(b.ccFee),
        });
      }
      if (b.volunteerBuyout > 0) {
        lines.push({
          product:     'Volunteer Buyout',
          description: 'Volunteer Buyout',
          class:       className,
          amount:      b.volunteerBuyout,
        });
      }
      if (b.earlyBird > 0) {
        lines.push({
          product:     'Early Bird Discount',
          description: 'Early Bird Discount',
          class:       className,
          amount:      -b.earlyBird,
        });
      }
      b.refunds.forEach(rf => {
        lines.push({
          product:     'Player Registration Fee',
          description: `Player Registration Fee refund for ${rf.name}`,
          class:       className,
          amount:      -(rf.amount),
        });
      });
    });
  }

  return lines;
}

let csvText = null;
let selectedSpreadsheetFile = null;
let selectedFillMode = '';
let selectedBillSpreadsheetFile = null;
let selectedPdfFiles = [];
let billFileNames = [];
let currentBillIndex = 0;
let currentBillResult = null;

const dropZone  = document.getElementById('drop-zone');
const csvInput  = document.getElementById('csv-input');
const statusEl  = document.getElementById('status');
const summaryEl = document.getElementById('summary');

const tabSalesBtn = document.getElementById('tab-sales-btn');
const tabBillsBtn = document.getElementById('tab-bills-btn');
const tabSales = document.getElementById('tab-sales');
const tabBills = document.getElementById('tab-bills');

const pdfInput = document.getElementById('pdf-input');
const pdfZone = document.getElementById('pdf-drop-zone');
const pdfFileList = document.getElementById('pdf-file-list');
const uploadPdfsBtn = document.getElementById('upload-pdfs-btn');
const parseBillBtn = document.getElementById('parse-bill-btn');
const doneBillBtn = document.getElementById('done-bill-btn');
const billStatusEl = document.getElementById('bill-status');
const billSummaryEl = document.getElementById('bill-summary');
const billOutputEl = document.getElementById('bill-output');

csvInput.addEventListener('change', () => {
  const file = csvInput.files[0];
  if (!file) return;
  if (file.name.toLowerCase().endsWith('.xlsx')) {
    selectedSpreadsheetFile = file;
    selectedBillSpreadsheetFile = null;
    selectedFillMode = 'confirm-between-rows';
    csvText = null;
    document.getElementById('fname').textContent = file.name;
    return;
  }
  selectedBillSpreadsheetFile = null;
  selectedSpreadsheetFile = null;
  selectedFillMode = '';
  readCSV(file);
});
dropZone.addEventListener('dragover', e => { e.preventDefault(); dropZone.style.borderColor = 'var(--accent-rec)'; });
dropZone.addEventListener('dragleave', () => { dropZone.style.borderColor = ''; });
dropZone.addEventListener('drop', e => {
  e.preventDefault(); dropZone.style.borderColor = '';
  const f = e.dataTransfer.files[0];
  if (!f) return;
  if (f.name.toLowerCase().endsWith('.xlsx')) {
    selectedSpreadsheetFile = f;
    selectedBillSpreadsheetFile = null;
    selectedFillMode = 'confirm-between-rows';
    csvText = null;
    document.getElementById('fname').textContent = f.name;
    return;
  }
  selectedBillSpreadsheetFile = null;
  if (f.name.toLowerCase().endsWith('.csv')) readCSV(f);
});

pdfInput.addEventListener('change', () => {
  const files = Array.from(pdfInput.files || []);
  selectedPdfFiles = files.filter((file) => file.name.toLowerCase().endsWith('.pdf'));
  selectedBillSpreadsheetFile = files.find((file) => file.name.toLowerCase().endsWith('.xlsx')) || null;
  renderPdfFileList();
});
pdfZone.addEventListener('dragover', (e) => { e.preventDefault(); pdfZone.style.borderColor = 'var(--accent-rec)'; });
pdfZone.addEventListener('dragleave', () => { pdfZone.style.borderColor = ''; });
pdfZone.addEventListener('drop', (e) => {
  e.preventDefault(); pdfZone.style.borderColor = '';
  const files = Array.from(e.dataTransfer.files || []);
  selectedPdfFiles = files.filter((file) => file.name.toLowerCase().endsWith('.pdf'));
  selectedBillSpreadsheetFile = files.find((file) => file.name.toLowerCase().endsWith('.xlsx')) || null;
  renderPdfFileList();
});

document.getElementById('parse-btn').addEventListener('click', () => {
  const pasteText = document.getElementById('gs-paste').value.trim();
  if (!pasteText && !csvText && !selectedSpreadsheetFile) {
    showStatus('Paste GotSport data or upload a CSV or XLSX first.', 'err');
    return;
  }

  let gsData = null, scData = null;

  (async () => {
    if (pasteText) gsData = parseGotSport(pasteText);
    if (selectedSpreadsheetFile) {
      const result = await parseRefreeFeesXlsx(selectedSpreadsheetFile);
      const lineItems = result.lineItems;
      selectedFillMode = result.fillMode || 'confirm-between-rows';
      chrome.storage.local.set({ lineItems, fillMode: selectedFillMode, fillTarget: 'sales' }, () => {
        try {
          window.localStorage.setItem('stinkyWinkyLineItems', JSON.stringify(lineItems));
          window.localStorage.setItem('stinkyWinkyFillMode', selectedFillMode);
          window.localStorage.setItem('stinkyWinkyFillTarget', 'sales');
        } catch (err) {
          console.warn('[StinkyWinky] Failed localStorage fallback', err);
        }
        showStatus(`${lineItems.length} line items saved! Open a QBO Sales Receipt and hit the fill button.`, 'ok');
        showSummary(lineItems);
      });
      return;
    }

    if (csvText) {
      const rows = parseCSV(csvText);
      if (!rows.length) { showStatus('No valid rows found in CSV.', 'err'); return; }
      scData = analyzeSC(rows);
    }
    const lineItems = buildLineItems(gsData, scData);
    if (!lineItems.length) { showStatus('No line items found - check your data.', 'err'); return; }

    selectedFillMode = '';
    chrome.storage.local.set({ lineItems, fillMode: selectedFillMode, fillTarget: 'sales' }, () => {
      try {
        window.localStorage.setItem('stinkyWinkyLineItems', JSON.stringify(lineItems));
        window.localStorage.setItem('stinkyWinkyFillMode', selectedFillMode);
        window.localStorage.setItem('stinkyWinkyFillTarget', 'sales');
      } catch (err) {
        console.warn('[StinkyWinky] Failed localStorage fallback', err);
      }
      showStatus(`${lineItems.length} line items saved! Open a QBO Sales Receipt and hit the fill button.`, 'ok');
      showSummary(lineItems);
    });
  })().catch((e) => {
    showStatus('Parse error: ' + e.message, 'err');
  });
});

uploadPdfsBtn.addEventListener('click', async () => {
  if (selectedBillSpreadsheetFile) {
    try {
      showBillStatus(`Parsing ${selectedBillSpreadsheetFile.name}...`, 'ok');
      const parsed = await parseRefereeQueueXlsx(selectedBillSpreadsheetFile);
      const queueItems = parsed.queueItems || [];

      chrome.storage.local.set({
        refereeQueueItems: queueItems,
        refereeQueueIndex: 0,
        billLineItems: [], 
        billFillTarget: 'bill-queue',
      }, () => {
        try {
          window.localStorage.setItem('stinkyWinkyRefereeQueueItems', JSON.stringify(queueItems));
          window.localStorage.setItem('stinkyWinkyRefereeQueueIndex', '0');
          window.localStorage.setItem('stinkyWinkyBillFillTarget', 'bill-queue');
          window.localStorage.removeItem('stinkyWinkyBillLineItems');
        } catch (err) {
          console.warn('[StinkyWinky] Failed localStorage fallback', err);
        }

        const total = queueItems.reduce((sum, item) => sum + item.amount, 0);
        billOutputEl.textContent = JSON.stringify(queueItems.slice(0, 5), null, 2) + (queueItems.length > 5 ? `\n... (${queueItems.length} total)` : '');
        const skippedNote = parsed.skippedCount ? `<div class="sum-row"><span class="sum-label">Skipped rows</span><span class="sum-val warn">${parsed.skippedCount}</span></div>` : '';
        billSummaryEl.innerHTML = `
          <div class="sum-row"><span class="sum-label">File</span><span class="sum-val">${selectedBillSpreadsheetFile.name}</span></div>
          <div class="sum-row"><span class="sum-label">Queue items</span><span class="sum-val green">${queueItems.length}</span></div>
          <div class="sum-row"><span class="sum-label">Total</span><span class="sum-val green">${fmt(total)}</span></div>
          <div class="sum-row"><span class="sum-label">Up first</span><span class="sum-val blue">${queueItems[0]?.label || ''}</span></div>
          ${skippedNote}
        `;
        billSummaryEl.classList.add('show');
        billFileNames = [];
        updateBillControls();
        showBillStatus(`Loaded ${queueItems.length} bills into the queue, starting from #1.${parsed.skippedCount ? ` (${parsed.skippedCount} row(s) skipped see console.)` : ''} Go to a Bill page and click Fill.`, 'ok');
        selectedBillSpreadsheetFile = null;
        selectedPdfFiles = [];
        pdfInput.value = '';
        renderPdfFileList();
      });
      return;
    } catch (error) {
      showBillStatus('XLSX parse failed: ' + (error.message || 'unknown error'), 'err');
      return;
    }
  }

  if (!selectedPdfFiles.length) {
    showBillStatus('Select one or more PDF files first.', 'err');
    return;
  }
  try {
    showBillStatus(`Uploading ${selectedPdfFiles.length} PDF(s)...`, 'ok');
    const response = await uploadPdfs(selectedPdfFiles);
    billFileNames = response.fileNames || [];
    currentBillIndex = 0;
    renderPdfFileList();
    if (!billFileNames.length) {
      showBillStatus('No PDFs were uploaded.', 'err');
      updateBillControls();
      return;
    }
    showBillStatus(`Uploaded ${billFileNames.length} PDF(s). Parsing first bill...`, 'ok');
    selectedPdfFiles = [];
    pdfInput.value = '';
    await parseCurrentBill();
  } catch (error) {
    showBillStatus('Upload failed: ' + (error.message || 'unknown error'), 'err');
  }
});

parseBillBtn.addEventListener('click', async () => {
  try {
    await parseCurrentBill();
  } catch (error) {
    showBillStatus('Parse failed: ' + (error.message || 'unknown error'), 'err');
  }
});

doneBillBtn.addEventListener('click', async () => {
  if (!currentBillResult) {
    showBillStatus('Parse a bill before marking it done.', 'err');
    return;
  }
  try {
    showBillStatus(`Moving ${currentBillResult.fileName} to done_pdfs...`, 'ok');
    const doneResponse = await fetch(`${API_ROOT}/api/bills/done`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileName: currentBillResult.fileName }),
    });
    const doneData = await doneResponse.json();
    if (!doneResponse.ok) throw new Error(doneData.message || 'Failed to move PDF to done_pdfs');

    billFileNames = doneData.remaining || billFileNames.filter((name) => name !== currentBillResult.fileName);
    currentBillResult = null;
    billOutputEl.textContent = '';
    billSummaryEl.classList.remove('show');

    if (billFileNames.length > 0) {
      currentBillIndex = 0;
      showBillStatus(`Moved file. Parsing next bill (${billFileNames[0]})...`, 'ok');
      renderPdfFileList();
      await parseCurrentBill();
    } else {
      renderPdfFileList();
      showBillStatus('All uploaded bills are done.', 'ok');
      updateBillControls();
    }
  } catch (error) {
    showBillStatus('Done action failed: ' + (error.message || 'unknown error'), 'err');
  }
});

tabSalesBtn.addEventListener('click', () => setActiveTab('sales'));
tabBillsBtn.addEventListener('click', () => setActiveTab('bills'));

function setActiveTab(tab) {
  const salesActive = tab === 'sales';
  tabSalesBtn.classList.toggle('active', salesActive);
  tabBillsBtn.classList.toggle('active', !salesActive);
  tabSales.classList.toggle('hidden', !salesActive);
  tabBills.classList.toggle('hidden', salesActive);
}

function showBillStatus(msg, type) {
  billStatusEl.textContent = msg;
  billStatusEl.className = 'status ' + type;
}

function renderPdfFileList() {
  if (!selectedPdfFiles.length && !billFileNames.length) {
    pdfFileList.textContent = 'No PDF files selected or pending.';
    return;
  }

  if (selectedPdfFiles.length) {
    pdfFileList.textContent = selectedPdfFiles.map((file) => file.name).join(', ');
    return;
  }

  pdfFileList.textContent = billFileNames.map((name, index) => {
    if (index === currentBillIndex) return `▶ ${name}`;
    return name;
  }).join('\n');
}

async function uploadPdfs(files) {
  const formData = new FormData();
  files.forEach((file) => formData.append('files', file));
  const response = await fetch(`${API_ROOT}/api/bills/upload`, {
    method: 'POST',
    body: formData,
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || 'Upload failed');
  }
  return data;
}

async function parseCurrentBill() {
  if (!billFileNames.length) {
    const listResponse = await fetch(`${API_ROOT}/api/bills/list`);
    const listData = await listResponse.json();
    if (listResponse.ok) {
      billFileNames = listData.fileNames || [];
      currentBillIndex = 0;
    }
  }

  if (!billFileNames.length) {
    showBillStatus('No bill PDFs found in the local pdfs folder.', 'err');
    updateBillControls();
    return;
  }

  const fileName = billFileNames[currentBillIndex];
  showBillStatus(`Parsing ${fileName}...`, 'ok');
  const response = await fetch(`${API_ROOT}/api/bills/parse?fileName=${encodeURIComponent(fileName)}`);
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || 'Bill parse failed');
  }

  currentBillResult = data.result;
  renderBillResult();
  updateBillControls();
  showBillStatus(`Parsed ${fileName}. Review and click Yes when done.`, 'ok');
}

function renderBillResult() {
  if (!currentBillResult) {
    billOutputEl.textContent = '';
    billSummaryEl.classList.remove('show');
    return;
  }

  billOutputEl.textContent = JSON.stringify(currentBillResult, null, 2);
  const itemCount = currentBillResult.items ? Object.keys(currentBillResult.items).length : 0;
  billSummaryEl.innerHTML = `
    <div class="sum-row"><span class="sum-label">File</span><span class="sum-val">${currentBillResult.fileName}</span></div>
    <div class="sum-row"><span class="sum-label">Position</span><span class="sum-val">${currentBillIndex + 1}/${billFileNames.length}</span></div>
    <div class="sum-row"><span class="sum-label">Total</span><span class="sum-val green">${fmt(currentBillResult.total || 0)}</span></div>
    <div class="sum-row"><span class="sum-label">Item entries</span><span class="sum-val blue">${itemCount}</span></div>
  `;
  billSummaryEl.classList.add('show');
}

function updateBillControls() {
  const pending = billFileNames.length > 0;
  parseBillBtn.disabled = !pending;
  doneBillBtn.disabled = !currentBillResult;
}

function showStatus(msg, type) {
  statusEl.textContent = msg;
  statusEl.className = 'status ' + type;
}

function showSummary(lineItems) {
  const total = lineItems.reduce((s, l) => s + l.amount, 0);
  summaryEl.innerHTML = `
    <div class="sum-row"><span class="sum-label">Line items ready</span><span class="sum-val green">${lineItems.length}</span></div>
    <div class="sum-row"><span class="sum-label">Total</span><span class="sum-val white">${fmt(total)}</span></div>
    ${lineItems.map(l => `
      <div class="sum-row">
        <span class="sum-label" style="max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${l.description}">${l.description}</span>
        <span class="sum-val" style="font-size:.7rem;color:var(--muted);margin-right:6px">${l.class}</span>
        <span class="sum-val ${l.amount < 0 ? 'warn' : 'green'}">${fmt(l.amount)}</span>
      </div>`).join('')}
  `;
  summaryEl.classList.add('show');
}

chrome.storage.local.get(['lineItems'], result => {
  if (result.lineItems && result.lineItems.length > 0) {
    showSummary(result.lineItems);
    showStatus(`${result.lineItems.length} line items saved,open a QBO Sales Receipt to fill`, 'ok');
  }
});

function readCSV(file) {
  const r = new FileReader();
  r.onload = e => {
    csvText = e.target.result;
    selectedSpreadsheetFile = null;
    selectedFillMode = '';
    document.getElementById('fname').textContent = file.name;
  };
  r.readAsText(file);
}

document.addEventListener('DOMContentLoaded', async () => {
  setActiveTab('sales');
  renderPdfFileList();
  updateBillControls();
  try {
    const response = await fetch(`${API_ROOT}/api/bills/list`);
    const data = await response.json();
    if (response.ok) {
      billFileNames = data.fileNames || [];
      renderPdfFileList();
      updateBillControls();
    }
  } catch {
  }
});

document.getElementById('clear-btn').addEventListener('click', () => {
  chrome.storage.local.remove([
    'lineItems', 'fillMode', 'fillTarget',
    'billLineItems', 'billFillMode', 'billFillTarget', 'billNo',
    'refereeQueueItems', 'refereeQueueIndex',
  ], () => {
    summaryEl.classList.remove('show');
    summaryEl.innerHTML = '';
    billSummaryEl.classList.remove('show');
    billSummaryEl.innerHTML = '';
    billOutputEl.textContent = '';
    showStatus('Cleared.', 'ok');
    showBillStatus('Cleared.', 'ok');
    document.getElementById('gs-paste').value = '';
    csvText = null;
    selectedSpreadsheetFile = null;
    selectedFillMode = '';
    selectedBillSpreadsheetFile = null;
    selectedPdfFiles = [];
    billFileNames = [];
    currentBillIndex = 0;
    currentBillResult = null;
    csvInput.value = '';
    pdfInput.value = '';
    document.getElementById('fname').textContent = '';
    renderPdfFileList();
    updateBillControls();
    try {
      window.localStorage.removeItem('stinkyWinkyLineItems');
      window.localStorage.removeItem('stinkyWinkyFillMode');
      window.localStorage.removeItem('stinkyWinkyFillTarget');
      window.localStorage.removeItem('stinkyWinkyBillLineItems');
      window.localStorage.removeItem('stinkyWinkyBillFillMode');
      window.localStorage.removeItem('stinkyWinkyBillFillTarget');
      window.localStorage.removeItem('stinkyWinkyBillNo');
      window.localStorage.removeItem('stinkyWinkyRefereeQueueItems');
      window.localStorage.removeItem('stinkyWinkyRefereeQueueIndex');
    } catch (err) {
      console.warn('[StinkyWinky] Failed to clear localStorage fallback', err);
    }
  });
});