(function () {
  'use strict';

  const wait = ms => new Promise(r => setTimeout(r, ms));
  function storageGet(keys) {
    return new Promise(resolve => {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local && chrome.storage.local.get) {
        try {
          chrome.storage.local.get(keys, resolve);
          return;
        } catch (e) {
          console.warn('[StinkyWinky] chrome.storage.local.get failed', e);
        }
      }
      resolve({});
    });
  }

  function storageSet(obj) {
    return new Promise(resolve => {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local && chrome.storage.local.set) {
        try {
          chrome.storage.local.set(obj, resolve);
          return;
        } catch (e) {
          console.warn('[StinkyWinky] chrome.storage.local.set failed', e);
        }
      }
      resolve();
    });
  }
  async function loadQueueState() {
    let items = null;
    let index = 0;

    const result = await storageGet(['refereeQueueItems', 'refereeQueueIndex']);
    if (Array.isArray(result.refereeQueueItems) && result.refereeQueueItems.length) {
      items = result.refereeQueueItems;
      index = Number.isFinite(result.refereeQueueIndex) ? result.refereeQueueIndex : 0;
    }

    if (!items) {
      try {
        const raw = window.localStorage.getItem('stinkyWinkyRefereeQueueItems');
        if (raw) {
          items = JSON.parse(raw);
          index = Number(window.localStorage.getItem('stinkyWinkyRefereeQueueIndex') || '0');
        }
      } catch (e) {
        console.warn('[StinkyWinky] localStorage queue read failed', e);
      }
    }

    if (!Array.isArray(items)) items = [];
    if (!Number.isFinite(index) || index < 0) index = 0;

    return { items, index };
  }

  async function saveQueueIndex(newIndex) {
    await storageSet({ refereeQueueIndex: newIndex });
    try {
      window.localStorage.setItem('stinkyWinkyRefereeQueueIndex', String(newIndex));
    } catch (e) {
      console.warn('[StinkyWinky] localStorage queue index write failed', e);
    }
  }

  function setReactValue(el, value) {
    const isContentEditable = el.isContentEditable;
    const isTextarea = el.tagName === 'TEXTAREA';
    const isNumberInput = el.tagName === 'INPUT' && el.type === 'number';
    let normalized = value;

    if (el.tagName === 'SELECT') {
      const target = String(value || '').trim().toLowerCase();
      const option = [...el.options].find(opt => {
        const text = String(opt.textContent || '').trim().toLowerCase();
        const optionValue = String(opt.value || '').trim().toLowerCase();
        return optionValue === target || text === target || text.includes(target);
      });
      if (option) {
        el.value = option.value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        console.warn('[StinkyWinky] Could not find select option for value:', value, 'on', el);
      }
      return;
    }

    if (isNumberInput) {
      const parsed = Number(String(value).replace(/[^0-9.-]+/g, ''));
      if (!Number.isFinite(parsed)) {
        console.warn('[StinkyWinky] Skipping invalid numeric value:', value, 'for', el);
        return;
      }
      normalized = String(parsed);
    }

    if (isContentEditable) {
      el.focus();
      el.textContent = String(normalized);
      el.dispatchEvent(new InputEvent('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }

    const proto = isTextarea
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(el, normalized); else el.value = normalized;
    el.dispatchEvent(new Event('input',  { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function tabOut(el) {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', keyCode: 9, bubbles: true }));
    await wait(150);
  }

  function getLeafNodes() {
    return [...document.querySelectorAll('*')].filter(el => {
      if (el.children.length > 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
  }

  function findFieldByLabel(labelPattern) {
    const labels = getLeafNodes().filter(node => labelPattern.test((node.textContent || '').trim()));
    for (const label of labels) {
      const parent = label.parentElement;
      const nearby = [
        label.querySelector?.('input, textarea, select'),
        label.nextElementSibling?.querySelector?.('input, textarea, select'),
        parent?.querySelector?.('input, textarea, select'),
      ].find(Boolean);
      if (nearby) return nearby;
    }

    return [...document.querySelectorAll('input, textarea, select')].find(el => {
      const meta = `${el.placeholder || ''} ${el.getAttribute('aria-label') || ''} ${el.name || ''} ${el.id || ''}`.toLowerCase();
      return labelPattern.test(meta);
    }) || null;
  }

  async function setPaymentToEFT() {
    const target = 'eft';

    const paymentLabels = [...document.querySelectorAll('label, span, div')].filter(n =>
      /payment\s+method|payment\s+type/i.test((n.textContent || '').toLowerCase())
    );

    for (const lbl of paymentLabels) {
      let sel = lbl.querySelector && lbl.querySelector('select');
      if (!sel && lbl.nextElementSibling) sel = lbl.nextElementSibling.querySelector && lbl.nextElementSibling.querySelector('select');
      if (!sel && lbl.parentElement) sel = lbl.parentElement.querySelector && lbl.parentElement.querySelector('select');

      if (sel && sel.tagName === 'SELECT') {
        for (const opt of sel.options) {
          if ((opt.textContent || '').toLowerCase().includes(target)) {
            sel.value = opt.value;
            sel.dispatchEvent(new Event('change', { bubbles: true }));
            sel.dispatchEvent(new Event('input', { bubbles: true }));
            console.log('[StinkyWinky] Set payment method to EFT via labeled select');
            await wait(150);
            return true;
          }
        }
      }
    }

    const allSelects = [...document.querySelectorAll('select')];
    for (let i = 1; i < allSelects.length; i++) {
      const sel = allSelects[i];
      for (const opt of sel.options) {
        if ((opt.textContent || '').toLowerCase().includes(target)) {
          sel.value = opt.value;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          sel.dispatchEvent(new Event('input', { bubbles: true }));
          console.log('[StinkyWinky] Set payment method to EFT via select #' + i);
          await wait(150);
          return true;
        }
      }
    }

    console.warn('[StinkyWinky] Could not find payment-method control with EFT option');
    return false;
  }

  function getTableHeaderInfo() {
    const allLeafs = getLeafNodes();

    let headerRowY = null;
    const colX = {};

    for (const el of allLeafs) {
      const text = el.textContent.trim().toLowerCase();
      if (text === 'product/service') {
        headerRowY = el.getBoundingClientRect().top;
        break;
      }
    }

    if (headerRowY === null) {
      console.warn('[StinkyWinky] Could not find header row');
      return { headerRowY: null, colX: {} };
    }

    for (const el of allLeafs) {
      const r = el.getBoundingClientRect();
      if (Math.abs(r.top - headerRowY) > 15) continue;
      const text = el.textContent.trim().toLowerCase();
      const cx = r.left + r.width / 2;
      if (text === 'product/service') colX.product = cx;
      else if (text === 'description')   colX.description = cx;
      else if (text === 'qty')           colX.qty = cx;
      else if (text === 'rate')          colX.rate = cx;
      else if (text === 'amount')        colX.amount = cx;
      else if (text === 'class')         colX.class = cx;
      else if (text === 'service date')  colX.serviceDate = cx;
    }

    console.log('[StinkyWinky] Header Y:', headerRowY, 'Col X:', colX);
    return { headerRowY, colX };
  }

  function getBillRowByNumber(rowNumber) {
    return document.querySelector(`[data-testid="table_row_account_line_${rowNumber}"]`);
  }

  function getBillFieldTestIds(rowNumber) {
    return {
      category: `read_only_line_account_${rowNumber}`,
      description: `read_only_account_line_description_${rowNumber}`,
      amount: `read_only_account_line_amount_${rowNumber}`,
      customer: `read_only_account_line_customer_${rowNumber}`,
      class: `read_only_account_line_class_${rowNumber}`,
    };
  }
  function getBillFieldCells(rowNumber) {
    const ids = getBillFieldTestIds(rowNumber);
    const out = {};
    for (const key of Object.keys(ids)) {
      out[key] = document.querySelector(`[data-testid="${ids[key]}"]`);
    }
    return out;
  }

  function getCellByTestId(testid) {
    return document.querySelector(`[data-testid="${testid}"]`);
  }

  function readCellDisplayText(cellEl) {
    if (!cellEl) return '';
    return (cellEl.textContent || '').trim();
  }
  async function closeStrayNewAccountPanel() {
    const heading = [...document.querySelectorAll('h1, h2, h3, div, span')].find(el => {
      const t = (el.textContent || '').trim();
      if (!/^new (account|category|class)$/i.test(t)) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    if (!heading) return false;

    const cancelBtn = [...document.querySelectorAll('button')].find(b => {
      const t = (b.textContent || '').trim();
      const r = b.getBoundingClientRect();
      return /^cancel$/i.test(t) && r.width > 0 && r.height > 0;
    });
    if (cancelBtn) {
      cancelBtn.click();
      await wait(400);
      console.warn('[StinkyWinky] Closed a stray "New account/category" panel left open from a previous attempt');
      return true;
    }
    console.warn('[StinkyWinky] Found a "New account/category" panel but no Cancel button to close it');
    return false;
  }

  async function activateFieldCell(testid) {
    const cellEl = getCellByTestId(testid);
    if (!cellEl) return null;
    cellEl.scrollIntoView({ block: 'center' });
    cellEl.click();
    await wait(250);
    const freshCell = getCellByTestId(testid) || cellEl;
    const inside = freshCell.querySelector?.('input, textarea, [contenteditable="true"], [role="combobox"], [role="textbox"]');
    if (inside) return inside;

    const active = document.activeElement;
    if (active && active !== document.body &&
        (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' ||
         active.isContentEditable || active.getAttribute('role') === 'combobox' ||
         active.getAttribute('role') === 'textbox')) {
      return active;
    }
    const innerDiv = freshCell.querySelector?.('div');
    if (innerDiv) {
      innerDiv.click();
      await wait(250);
      const retryInside = freshCell.querySelector('input, textarea, [contenteditable="true"], [role="combobox"], [role="textbox"]');
      if (retryInside) return retryInside;
      const retryActive = document.activeElement;
      if (retryActive && retryActive !== document.body &&
          (retryActive.tagName === 'INPUT' || retryActive.tagName === 'TEXTAREA' || retryActive.isContentEditable)) {
        return retryActive;
      }
    }

    console.warn('[StinkyWinky] activateFieldCell: no editable control appeared after click', testid);
    return null;
  }
  async function pickMatchingOption(value) {
    await wait(350);
    const target = String(value || '').trim().toLowerCase();
    if (!target) return { picked: false, hadOptions: false };

    const optionSelectors = '[role="option"], [role="listbox"] li, [role="listbox"] div[id], .idsMenu-item, [class*="MenuItem"], [class*="menuItem"]';
    const allOptions = [...document.querySelectorAll(optionSelectors)].filter(el => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    if (!allOptions.length) return { picked: false, hadOptions: false };

    const isAddNewSuggestion = (text) => /^\+|(?:^|\s)add\s|create\s+new|add\s+new/i.test(text);

    const realOptions = allOptions.filter(opt => !isAddNewSuggestion((opt.textContent || '').trim()));

    let exactMatch = null;
    let containsMatch = null;
    for (const opt of realOptions) {
      const text = (opt.textContent || '').trim().toLowerCase();
      if (!text) continue;
      if (text === target) { exactMatch = opt; break; }
      if (!containsMatch && (text.includes(target) || target.includes(text))) containsMatch = opt;
    }

    const best = exactMatch || containsMatch;
    if (best) {
      best.click();
      await wait(200);
      console.log('[StinkyWinky] Picked matching option for', value, '→', best.textContent.trim());
      return { picked: true, hadOptions: true };
    }

    console.warn('[StinkyWinky] pickMatchingOption: no EXISTING account/class matched (may only exist as an "add new" suggestion, meaning it needs to be created manually first):', value,
      'available options:', allOptions.map(o => (o.textContent || '').trim()));
    return { picked: false, hadOptions: true };
  }
  async function fillBillFieldByCell(testid, value, { isNumber = false } = {}) {
    if (!testid || value === undefined || value === null || value === '') return { filled: false };
    if (!getCellByTestId(testid)) return { filled: false };

    const editEl = await activateFieldCell(testid);
    if (!editEl) return { filled: false, reason: 'no editable control appeared' };

    const strValue = isNumber
      ? String((typeof value === 'number') ? value.toFixed(2) : value).replace(/[$,]/g, '')
      : String(value);

    editEl.focus();
    editEl.select?.();
    setReactValue(editEl, strValue);
    await wait(150);

    const pickResult = await pickMatchingOption(strValue);
    if (pickResult.picked) {
    } else if (pickResult.hadOptions) {
      editEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }));
      await wait(200);
      editEl.blur?.();
      await wait(150);
      return { filled: false, reason: 'no existing match — this value may not exist in QBO yet (needs to be created manually)' };
    } else {
      await tabOut(editEl);
    }
    await wait(250);

    const freshCell = getCellByTestId(testid);
    const displayed = readCellDisplayText(freshCell).toLowerCase();
    const expected = strValue.toLowerCase();
    const filled = displayed.length > 0 && (displayed.includes(expected) || expected.includes(displayed));
    if (!filled) {
      console.warn('[StinkyWinky] fillBillFieldByCell: cell still looks empty after fill attempt', { testid, value, displayed });
    }
    return { filled, displayed };
  }
  function findFirstBlankBillRowNumber(maxRows = 20) {
    for (let n = 1; n <= maxRows; n++) {
      const row = getBillRowByNumber(n);
      if (!row) return null;
      const cells = getBillFieldCells(n);
      const catText = readCellDisplayText(cells.category);
      const descText = readCellDisplayText(cells.description);
      const amtText = readCellDisplayText(cells.amount);
      if (!catText && !descText && !amtText) return n;
    }
    return null;
  }
  async function fillBillNoIfBlank(billNo) {
    const el = document.querySelector('[data-testid="reference_no"]');
    if (!el) {
      console.warn('[StinkyWinky] Bill no. field not found (data-testid="reference_no")');
      return false;
    }
    const current = (el.value || '').trim();
    if (current) return false;
    el.click(); el.focus(); await wait(80);
    setReactValue(el, billNo);
    await wait(150);
    await tabOut(el);
    return true;
  }

  function getBillTableHeaderInfo() {
    const allLeafs = getLeafNodes();
    let headerRowY = null;
    const colX = {};

    for (const el of allLeafs) {
      const text = el.textContent.trim().toLowerCase();
      if (text === 'category') {
        headerRowY = el.getBoundingClientRect().top;
        break;
      }
    }

    if (headerRowY === null) {
      console.warn('[StinkyWinky] Could not find bill header row');
      return { headerRowY: null, colX: {} };
    }

    for (const el of allLeafs) {
      const r = el.getBoundingClientRect();
      if (Math.abs(r.top - headerRowY) > 15) continue;
      const text = el.textContent.trim().toLowerCase();
      const cx = r.left + r.width / 2;
      if (text === 'category') colX.category = cx;
      else if (text === 'description') colX.description = cx;
      else if (text === 'amount') colX.amount = cx;
      else if (text === 'customer') colX.customer = cx;
      else if (text === 'class') colX.class = cx;
    }

    console.log('[StinkyWinky] Bill header Y:', headerRowY, 'Col X:', colX);
    return { headerRowY, colX };
  }

  function getLineRows(headerRowY) {
    const cutoff = headerRowY + 20;

    const inputs = [...document.querySelectorAll(
      'input[type="text"], input:not([type]), input[type="number"], textarea, [contenteditable]'
    )].filter(el => {
      if (el.disabled || el.readOnly) return false;
      const r = el.getBoundingClientRect();
      return r.width > 10 && r.height > 0
        && r.top > cutoff
        && r.top < window.innerHeight - 80;
    });

    const buckets = new Map();
    for (const el of inputs) {
      const top = Math.round(el.getBoundingClientRect().top / 12) * 12;
      if (!buckets.has(top)) buckets.set(top, []);
      buckets.get(top).push(el);
    }

    return [...buckets.entries()]
      .filter(([, els]) => els.length >= 2)
      .sort(([a], [b]) => a - b)
      .map(([, els]) => els.sort((a, b) =>
        a.getBoundingClientRect().left - b.getBoundingClientRect().left
      ));
  }

  function getBillLineRowsByBucket(headerRowY) {
    const cutoff = headerRowY + 20;

    const isBillEditable = (el) => {
      if (!el || el.disabled || el.readOnly) return false;
      const r = el.getBoundingClientRect();
      if (r.width <= 4 || r.height <= 0) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
    };

    const inputs = [...document.querySelectorAll(
      'input, textarea, select, [contenteditable]'
    )].filter(el => {
      if (!isBillEditable(el)) return false;
      const r = el.getBoundingClientRect();
      return r.top > cutoff && r.top < window.innerHeight - 80;
    });

    const buckets = new Map();
    for (const el of inputs) {
      const top = Math.round(el.getBoundingClientRect().top / 12) * 12;
      if (!buckets.has(top)) buckets.set(top, []);
      buckets.get(top).push(el);
    }

    return [...buckets.entries()]
      .sort(([a], [b]) => a - b)
      .map(([, els]) => els.sort((a, b) =>
        a.getBoundingClientRect().left - b.getBoundingClientRect().left
      ));
  }

  function getBillLineRows(headerRowY) {
    const bucketRows = getBillLineRowsByBucket(headerRowY);
    if (bucketRows.length > 0) {
      console.log('[StinkyWinky] Bill rows via bucket method:', bucketRows.length);
      return bucketRows;
    }
    const cutoff = headerRowY + 20;
    const isBillEditable = (el) => {
      if (!el || el.disabled || el.readOnly) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
    };

    const rowContainers = [...document.querySelectorAll('tr, [role="row"]')]
      .filter(row => {
        const r = row.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return false;
        return r.top > cutoff;
      })
      .map(row => [...row.querySelectorAll('input, textarea, select, [contenteditable]')].filter(isBillEditable))
      .filter(cells => cells.length >= 2)
      .sort((a, b) => a[0].getBoundingClientRect().top - b[0].getBoundingClientRect().top);

    console.log('[StinkyWinky] Bill rows via tr fallback:', rowContainers.length);
    return rowContainers;
  }

  function closest(rowInputs, targetX, excludes = []) {
    if (!targetX) return null;
    let best = null, bestDist = Infinity;
    for (const el of rowInputs) {
      if (excludes.includes(el)) continue;
      const cx = el.getBoundingClientRect().left + el.getBoundingClientRect().width / 2;
      const d = Math.abs(cx - targetX);
      if (d < bestDist) { bestDist = d; best = el; }
    }
    return bestDist < 160 ? best : null;
  }
  function findVisibleControlNear(headerRowY, textTest) {
    const candidates = [...document.querySelectorAll('button, a')].filter(el => {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return false;
      return textTest((el.textContent || '').trim());
    });
    if (!candidates.length) return null;
    if (headerRowY == null) return candidates[0];

    let best = null, bestDist = Infinity;
    for (const el of candidates) {
      const top = el.getBoundingClientRect().top;
      const dist = Math.abs(top - headerRowY);
      if (dist < bestDist) { bestDist = dist; best = el; }
    }
    return best;
  }

  async function clickAddLines(headerRowY) {
    const btn = findVisibleControlNear(headerRowY, t => /^add\s+lines?$/i.test(t));
    if (btn) { btn.click(); await wait(800); return true; }
    return false;
  }

  async function clickClearAllLines(headerRowY) {
    const btn = findVisibleControlNear(headerRowY, t => /^clear\s+all\s+lines$/i.test(t));
    if (btn) { btn.click(); await wait(700); return true; }
    return false;
  }

  async function fillRow(rowInputs, item, colX) {
    const textInputs = rowInputs.filter(el => !(el.tagName === 'INPUT' && el.type === 'number'));
    const numberInputs = rowInputs.filter(el => el.tagName === 'INPUT' && el.type === 'number');

    const productEl     = closest(textInputs, colX.product);
    let descriptionEl = closest(textInputs, colX.description, [productEl]);
    if (!descriptionEl || descriptionEl === productEl) {
      descriptionEl = rowInputs.find(el => el !== productEl && (
        el.tagName === 'TEXTAREA' || el.isContentEditable || (el.tagName === 'INPUT' && (el.type || 'text') !== 'number')
      )) || null;
    }
    let rateEl        = closest(numberInputs, colX.rate);
    if (!rateEl) rateEl = closest(textInputs, colX.rate);
    if (!rateEl) {
      rateEl = rowInputs.find(el => {
        const meta = (el.placeholder || el.getAttribute('aria-label') || el.name || el.id || '').toLowerCase();
        return /rate|amount|price/.test(meta);
      }) || null;
    }
    const classEl       = colX.class
      ? closest(textInputs, colX.class, [productEl, descriptionEl])
      : textInputs[textInputs.length - 1] || rowInputs[rowInputs.length - 1];

    console.log('[StinkyWinky] Row map:', rowInputs.map((el,i) => ({
      i, left: Math.round(el.getBoundingClientRect().left),
      type: el.type || el.tagName,
      isProduct: el===productEl, isDesc: el===descriptionEl,
      isRate: el===rateEl, isClass: el===classEl
    })));

    if (productEl) {
      productEl.click(); productEl.focus(); await wait(100);
      productEl.select?.();
      setReactValue(productEl, item.product);
      await wait(300);
      await tabOut(productEl);
    }

    if (descriptionEl && descriptionEl !== productEl) {
      descriptionEl.click(); descriptionEl.focus(); await wait(80);
      descriptionEl.select?.();
      setReactValue(descriptionEl, item.description);
      await wait(150);
    }

    if (rateEl && rateEl !== descriptionEl && rateEl !== productEl) {
      rateEl.click(); rateEl.focus(); await wait(80);
      rateEl.select?.();
      const amtStr = (typeof item.amount === 'number') ? String(item.amount.toFixed(2)) : String(item.amount);
      const normalizedAmt = amtStr.replace(/[$,]/g, '');
      setReactValue(rateEl, normalizedAmt);
      await wait(200);
      await tabOut(rateEl);
    } else if (!rateEl) {
      console.warn('[StinkyWinky] Could not locate rate input for row', rowInputs);
    }

    if (classEl && classEl !== rateEl && classEl !== descriptionEl && classEl !== productEl) {
      classEl.click(); classEl.focus(); await wait(100);
      classEl.select?.();
      setReactValue(classEl, item.class);
      await wait(300);
      await tabOut(classEl);
    }
  }

  async function fillBillRow(rowInputs, item, colX) {
    const textInputs = rowInputs.filter(el => !(el.tagName === 'INPUT' && el.type === 'number'));
    const numberInputs = rowInputs.filter(el => el.tagName === 'INPUT' && el.type === 'number');

    const categoryEl = closest(textInputs, colX.category) || closest(rowInputs, colX.category);
    let descriptionEl = closest(textInputs, colX.description, [categoryEl]) || closest(rowInputs, colX.description, [categoryEl]);
    if (!descriptionEl || descriptionEl === categoryEl) {
      descriptionEl = rowInputs.find(el => el !== categoryEl && (
        el.tagName === 'TEXTAREA' || el.isContentEditable || (el.tagName === 'INPUT' && (el.type || 'text') !== 'number') || el.tagName === 'SELECT'
      )) || null;
    }
    let amountEl = closest(numberInputs, colX.amount);
    if (!amountEl) amountEl = closest(textInputs, colX.amount);
    if (!amountEl) {
      amountEl = rowInputs.find(el => {
        const meta = (el.placeholder || el.getAttribute('aria-label') || el.name || el.id || '').toLowerCase();
        return /amount|total|charge|price/.test(meta);
      }) || null;
    }
    const customerEl = item.customer
      ? (closest(textInputs, colX.customer, [categoryEl, descriptionEl, amountEl]) || closest(rowInputs, colX.customer, [categoryEl, descriptionEl, amountEl]))
      : null;
    const classEl = item.class
      ? (closest(textInputs, colX.class, [categoryEl, descriptionEl, amountEl, customerEl]) || closest(rowInputs, colX.class, [categoryEl, descriptionEl, amountEl, customerEl]))
      : null;

    console.log('[StinkyWinky] Bill row map:', rowInputs.map((el,i) => ({
      i, left: Math.round(el.getBoundingClientRect().left),
      type: el.type || el.tagName,
      isCategory: el===categoryEl, isDesc: el===descriptionEl,
      isAmount: el===amountEl, isCustomer: el===customerEl, isClass: el===classEl
    })));

    if (!categoryEl) console.warn('[StinkyWinky] Could not locate CATEGORY input for bill row', rowInputs);
    if (!amountEl) console.warn('[StinkyWinky] Could not locate AMOUNT input for bill row', rowInputs);

    if (categoryEl) {
      categoryEl.click(); categoryEl.focus(); await wait(80);
      categoryEl.select?.();
      setReactValue(categoryEl, item.category);
      await wait(180);
      await tabOut(categoryEl);
    }

    if (descriptionEl && descriptionEl !== categoryEl) {
      descriptionEl.click(); descriptionEl.focus(); await wait(80);
      descriptionEl.select?.();
      setReactValue(descriptionEl, item.description);
      await wait(150);
      await tabOut(descriptionEl);
    }

    if (amountEl && amountEl !== descriptionEl && amountEl !== categoryEl) {
      amountEl.click(); amountEl.focus(); await wait(80);
      amountEl.select?.();
      const amtStr = (typeof item.amount === 'number') ? String(item.amount.toFixed(2)) : String(item.amount);
      setReactValue(amountEl, amtStr.replace(/[$,]/g, ''));
      await wait(200);
      await tabOut(amountEl);
    }

    if (customerEl && customerEl !== amountEl && customerEl !== descriptionEl && customerEl !== categoryEl && item.customer) {
      customerEl.click(); customerEl.focus(); await wait(80);
      customerEl.select?.();
      setReactValue(customerEl, item.customer);
      await wait(160);
      await tabOut(customerEl);
    }

    if (classEl && classEl !== amountEl && classEl !== descriptionEl && classEl !== categoryEl && item.class) {
      classEl.click(); classEl.focus(); await wait(80);
      classEl.select?.();
      setReactValue(classEl, item.class);
      await wait(160);
      await tabOut(classEl);
    }

    await wait(150);

    const readValue = (el) => {
      if (!el) return '';
      if (el.isContentEditable) return (el.textContent || '').trim();
      return (el.value || '').trim();
    };

    return {
      categoryFilled: !!categoryEl && readValue(categoryEl).length > 0,
      amountFilled: !!amountEl && readValue(amountEl).length > 0,
      categoryEl, descriptionEl, amountEl, classEl,
    };
  }
  async function doFill(btn, lineItems, options = {}) {
    const confirmBetweenRows = Boolean(options.confirmBetweenRows);
    btn.disabled = true;
    setStatus(btn, 'Reading table…', 'loading');
    await wait(500);

    const { headerRowY, colX } = getTableHeaderInfo();
    if (headerRowY === null) {
      setStatus(btn, 'Could not find the sales receipt table header.', 'warn');
      btn.disabled = false;
      return;
    }

    for (let i = 0; i < lineItems.length; i++) {
      setStatus(btn, `Row ${i + 1} / ${lineItems.length}…`, 'loading');

      let rows = getLineRows(headerRowY);
      let attempts = 0;
      while (rows.length <= i && attempts < 5) {
        attempts++;
        await clickAddLines(headerRowY);
        rows = getLineRows(headerRowY);
      }

      if (rows.length <= i) {
        setStatus(btn, `Couldn't get row ${i + 1}`, 'warn');
        btn.disabled = false;
        return;
      }

      await fillRow(rows[i], lineItems[i], colX);
      await wait(400);

      if (confirmBetweenRows && i < lineItems.length - 1) {
        const nextBtn = ensureNextButton();
        const goNext = await waitForNextClick(nextBtn, i + 1, lineItems.length);
        if (!goNext) {
          setStatus(btn, `${i + 1} row(s) filled. Stopped at your request.`, 'ok');
          return;
        }
      }
    }

    try {
      await setPaymentToEFT();
    } catch (e) {
      console.warn('[StinkyWinky] setPaymentToEFT failed', e);
    }
    setStatus(btn, `${lineItems.length} rows filled!`, 'ok');
  }

  const REFEREE_BILL_NO = 'Jul 2026 Ref Fees';
  async function doQueueFill(btn) {
    btn.disabled = true;
    setStatus(btn, 'Loading queue…', 'loading', null);

    const { items, index } = await loadQueueState();

    if (!items.length) {
      setStatus(btn, 'No referee queue loaded parse the roster xlsx in the popup first.', 'warn', 'Stinky Winky Fill');
      btn.disabled = false;
      return;
    }

    if (index >= items.length) {
      updateQueuePanel(null, index, items.length);
      setStatus(btn, `All ${items.length} bills done!`, 'ok', `All ${items.length} done`);
      btn.disabled = false;
      return;
    }

    const current = items[index];

    const { headerRowY, colX } = getBillTableHeaderInfo();
    if (headerRowY === null) {
      setStatus(btn, 'Could not find the Category details table make sure you\'re on a Bill page.', 'warn',
        index === 0 ? 'Fill Bill' : `Retry (${index + 1}/${items.length})`);
      btn.disabled = false;
      return;
    }
    try {
      await closeStrayNewAccountPanel();
    } catch (e) {
      console.warn('[StinkyWinky] closeStrayNewAccountPanel failed', e);
    }
    try {
      await fillBillNoIfBlank(REFEREE_BILL_NO);
    } catch (e) {
      console.warn('[StinkyWinky] fillBillNoIfBlank failed', e);
    }

    setStatus(btn, 'Finding blank row…', 'loading', null);

    let rowNumber = findFirstBlankBillRowNumber();
    let attempts = 0;
    while (rowNumber === null && attempts < 5) {
      attempts++;
      await clickAddLines(headerRowY);
      rowNumber = findFirstBlankBillRowNumber();
    }

    let result;
    let accountMissingNote = null;

    if (rowNumber !== null && getBillFieldCells(rowNumber).category && getBillFieldCells(rowNumber).amount) {
      setStatus(btn, `Filling ${current.label || 'bill'}…`, 'loading', null);
      const testIds = getBillFieldTestIds(rowNumber);

      const categoryResult = await fillBillFieldByCell(testIds.category, current.category);
      const descriptionResult = current.description
        ? await fillBillFieldByCell(testIds.description, current.description)
        : { filled: true };
      const amountResult = await fillBillFieldByCell(testIds.amount, current.amount, { isNumber: true });
      const customerResult = current.customer
        ? await fillBillFieldByCell(testIds.customer, current.customer)
        : { filled: true };
      const classResult = current.class
        ? await fillBillFieldByCell(testIds.class, current.class)
        : { filled: true };

      console.log('[StinkyWinky] Bill row', rowNumber, 'fill results:', {
        categoryResult, descriptionResult, amountResult, customerResult, classResult,
      });

      if (!categoryResult.filled && categoryResult.reason && categoryResult.reason.includes('may not exist')) {
        accountMissingNote = `Category "${current.category}" doesn't exist in this file's Chart of Accounts yet — create it manually once, then Retry.`;
      } else if (!categoryResult.filled && categoryResult.reason) {
        accountMissingNote = `Category: ${categoryResult.reason}`;
      }

      result = { categoryFilled: categoryResult.filled, amountFilled: amountResult.filled };
    } else {
      console.warn('[StinkyWinky] testid-based cells unavailable, falling back to bucket method');
      let rows = getBillLineRows(headerRowY);
      let bucketAttempts = 0;
      while (rows.length < 1 && bucketAttempts < 5) {
        bucketAttempts++;
        await clickAddLines(headerRowY);
        rows = getBillLineRows(headerRowY);
      }

      if (!rows.length) {
        setStatus(btn, 'No blank row available. Try clicking "Add lines" yourself, then Fill again.', 'warn',
          `Retry (${index + 1}/${items.length})`);
        btn.disabled = false;
        return;
      }

      setStatus(btn, `Filling ${current.label || 'bill'}…`, 'loading', null);
      result = await fillBillRow(rows[0], current, colX);
    }

    // Just Some Buggy code i will fix later

    // ########################################

    // if (!result.categoryFilled || !result.amountFilled) {
    //   const missing = [
    //     !result.categoryFilled ? 'category' : null,
    //     !result.amountFilled ? 'amount' : null,
    //   ].filter(Boolean).join(' and ');
    //   const message = accountMissingNote
    //     ? ` ${accountMissingNote}`
    //     : `Fill failed could not set ${missing}. Row not counted click Retry.`;
    //   setStatus(btn, message, 'warn', `Retry (${index + 1}/${items.length})`);
    //   updateQueuePanel(current, index, items.length);
    //   btn.disabled = false;
    //   return;
    // }
// ########################################
    const newIndex = index + 1;
    await saveQueueIndex(newIndex);

    const next = items[newIndex];
    updateQueuePanel(next, newIndex, items.length);

    const revertLabel = next
      ? `Next one? (${newIndex + 1}/${items.length})`
      : `All ${items.length} done`;

    setStatus(btn, next
      ? `Filled #${index + 1}! Next one? (${newIndex + 1}/${items.length})`
      : `Filled the last bill (${items.length}/${items.length})!`, 'ok', revertLabel);
    btn.disabled = false;
  }

  async function retryLastQueueFill(retryBtn, fillBtn) {
    const { items, index } = await loadQueueState();
    if (!items.length) return;
    const newIndex = Math.max(0, index - 1);
    if (newIndex === index) return;
    await saveQueueIndex(newIndex);
    updateQueuePanel(items[newIndex], newIndex, items.length);
    fillBtn.textContent = newIndex === 0
      ? `✦ Fill Bill (1/${items.length})`
      : `Next one? (${newIndex + 1}/${items.length})`;
    fillBtn.style.borderColor = '#4ade80';
    fillBtn.style.color = '#4ade80';
    retryBtn.textContent = '↺ Retry';
  }

  function setStatus(btn, msg, type, revertLabel) {
    btn.textContent = msg;
    btn.style.borderColor = type === 'warn' ? '#fb923c' : type === 'ok' ? '#4ade80' : '#60a5fa';
    btn.style.color       = type === 'warn' ? '#fb923c' : type === 'ok' ? '#4ade80' : '#60a5fa';
    if (type !== 'loading') {
      const fallback = revertLabel !== undefined ? revertLabel : 'Stinky Winky Fill';
      setTimeout(() => {
        if (fallback !== null) {
          btn.textContent = fallback;
          btn.style.borderColor = type === 'warn' ? '#fb923c' : '#4ade80';
          btn.style.color = type === 'warn' ? '#fb923c' : '#4ade80';
        }
        btn.disabled = false;
      }, 4000);
    }
  }

  let nextClickResolver = null;
  let nextButton = null;

  function ensureNextButton() {
    if (nextButton && document.body.contains(nextButton)) return nextButton;

    nextButton = document.createElement('button');
    nextButton.id = 'sw-next-btn';
    nextButton.textContent = 'Next one?';
    Object.assign(nextButton.style, {
      position: 'fixed', bottom: '28px', right: '172px',
      zIndex: '2147483647', padding: '11px 18px',
      background: '#0d0f14', border: '2px solid #60a5fa',
      borderRadius: '10px', color: '#60a5fa',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      fontSize: '13px', fontWeight: '700', cursor: 'pointer',
      letterSpacing: '0.03em', boxShadow: '0 4px 28px rgba(0,0,0,0.6)',
      userSelect: 'none', lineHeight: '1', display: 'none',
    });
    nextButton.addEventListener('mouseenter', () => nextButton.style.background = '#161920');
    nextButton.addEventListener('mouseleave', () => nextButton.style.background = '#0d0f14');
    nextButton.addEventListener('click', () => {
      if (nextClickResolver) {
        const resolver = nextClickResolver;
        nextClickResolver = null;
        hideNextButton();
        resolver(true);
      }
    });
    (document.body || document.documentElement).appendChild(nextButton);
    return nextButton;
  }

  function showNextButton(rowNumber, totalRows) {
    const button = ensureNextButton();
    button.textContent = `Next one? (${rowNumber}/${totalRows})`;
    button.style.display = 'block';
  }

  function hideNextButton() {
    if (!nextButton) return;
    nextButton.style.display = 'none';
    nextButton.textContent = 'Next one?';
  }

  function waitForNextClick(button, rowNumber, totalRows) {
    showNextButton(rowNumber, totalRows);
    return new Promise(resolve => {
      nextClickResolver = resolve;
      button.focus();
    });
  }

  function ensureQueuePanel() {
    let panel = document.getElementById('sw-queue-panel');
    if (panel) return panel;
    panel = document.createElement('div');
    panel.id = 'sw-queue-panel';
    Object.assign(panel.style, {
      position: 'fixed', bottom: '78px', right: '28px',
      zIndex: '2147483646', padding: '10px 14px',
      background: '#0d0f14', border: '2px solid #60a5fa',
      borderRadius: '10px', color: '#e5e7eb',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      fontSize: '12px', maxWidth: '260px',
      boxShadow: '0 4px 28px rgba(0,0,0,0.6)', display: 'none',
      lineHeight: '1.4',
    });
    (document.body || document.documentElement).appendChild(panel);
    return panel;
  }

  function updateQueuePanel(item, index, total) {
    const panel = ensureQueuePanel();
    if (!item) {
      if (total) {
        panel.innerHTML = `<strong style="color:#4ade80">All ${total} done</strong>`;
        panel.style.display = 'block';
      } else {
        panel.style.display = 'none';
      }
      return;
    }
    panel.innerHTML = `<strong style="color:#60a5fa">Up next (${index + 1}/${total}):</strong><br>${item.label || item.description || ''}`;
    panel.style.display = 'block';
  }
  let retryButtonEl = null;
  function ensureRetryButton(fillBtn) {
    if (retryButtonEl && document.body.contains(retryButtonEl)) return retryButtonEl;

    retryButtonEl = document.createElement('button');
    retryButtonEl.id = 'sw-retry-btn';
    retryButtonEl.textContent = '↺ Retry';
    retryButtonEl.title = 'Step the queue back one bill so you can redo this page';
    Object.assign(retryButtonEl.style, {
      position: 'fixed', bottom: '28px', right: 'calc(50% - 190px)',
      zIndex: '2147483647', padding: '11px 16px',
      background: '#0d0f14', border: '2px solid #fb923c',
      borderRadius: '10px', color: '#fb923c',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      fontSize: '13px', fontWeight: '700', cursor: 'pointer',
      letterSpacing: '0.03em', boxShadow: '0 4px 28px rgba(0,0,0,0.6)',
      userSelect: 'none', lineHeight: '1', display: 'none',
    });
    retryButtonEl.addEventListener('mouseenter', () => retryButtonEl.style.background = '#161920');
    retryButtonEl.addEventListener('mouseleave', () => retryButtonEl.style.background = '#0d0f14');
    retryButtonEl.addEventListener('click', () => retryLastQueueFill(retryButtonEl, fillBtn));
    (document.body || document.documentElement).appendChild(retryButtonEl);
    return retryButtonEl;
  }

  function injectButton() {
    if (document.getElementById('sw-fill-btn')) return;
    const btn = document.createElement('button');
    btn.id = 'sw-fill-btn';
    btn.textContent = 'Stinky Winky Fill';
    Object.assign(btn.style, {
      position: 'fixed', bottom: '28px', right: '50%',
      zIndex: '2147483647', padding: '11px 20px',
      background: '#0d0f14', border: '2px solid #4ade80',
      borderRadius: '10px', color: '#4ade80',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      fontSize: '13px', fontWeight: '700', cursor: 'pointer',
      letterSpacing: '0.03em', boxShadow: '0 4px 28px rgba(0,0,0,0.6)',
      userSelect: 'none', lineHeight: '1',
    });
    btn.addEventListener('mouseenter', () => btn.style.background = '#161920');
    btn.addEventListener('mouseleave', () => btn.style.background = '#0d0f14');
    btn.addEventListener('click', async () => {
      hideNextButton();

      const queueState = await loadQueueState();
      if (queueState.items.length) {
        await doQueueFill(btn);
        return;
      }

      let items = [];
      let fillMode = '';
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local && chrome.storage.local.get) {
        try {
          const result = await storageGet(['lineItems', 'fillMode']);
          items = result?.lineItems || [];
          fillMode = result?.fillMode || '';
        } catch (e) {
          console.warn('[StinkyWinky] chrome.storage.local.get failed', e);
        }
      }
      if (!items || !items.length) {
        try {
          const salesRaw = window.localStorage.getItem('stinkyWinkyLineItems');
          items = salesRaw ? JSON.parse(salesRaw) : [];
          fillMode = window.localStorage.getItem('stinkyWinkyFillMode') || '';
        } catch (e) {
          console.warn('[StinkyWinky] localStorage fallback parse failed', e);
          items = [];
          fillMode = '';
        }
      }

      if (!items?.length) {
        setStatus(btn, 'Open popup and parse data first!', 'warn');
        return;
      }
      await doFill(btn, items, {
        confirmBetweenRows: fillMode === 'confirm-between-rows',
      });
    });
    (document.body || document.documentElement).appendChild(btn);
    console.log('[StinkyWinky] Button injected into page');

    (async () => {
      const { items, index } = await loadQueueState();
      if (!items.length) return;

      const retryBtn = ensureRetryButton(btn);
      retryBtn.style.display = 'block';

      if (index >= items.length) {
        updateQueuePanel(null, index, items.length);
        btn.textContent = `All ${items.length} done`;
      } else {
        updateQueuePanel(items[index], index, items.length);
        btn.textContent = index === 0
          ? `✦ Fill Bill (1/${items.length})`
          : `Next one? (${index + 1}/${items.length})`;
      }
      btn.style.borderColor = '#4ade80';
      btn.style.color = '#4ade80';
    })();
  }

  if (document.body) injectButton();
  else document.addEventListener('DOMContentLoaded', injectButton);

  new MutationObserver(() => {
    if (!document.getElementById('sw-fill-btn')) injectButton();
  }).observe(document.documentElement, { childList: true, subtree: true });

})();