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

  function getBillLineRows(headerRowY) {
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
        return r.top > cutoff && [...row.querySelectorAll('input, textarea, select, [contenteditable]')].some(isBillEditable);
      })
      .map(row => [...row.querySelectorAll('input, textarea, select, [contenteditable]')].filter(isBillEditable))
      .filter(cells => cells.length > 0)
      .sort((a, b) => a[0].getBoundingClientRect().top - b[0].getBoundingClientRect().top);

    if (rowContainers.length > 0) {
      return rowContainers;
    }

    const inputs = [...document.querySelectorAll(
      'input[type="text"], input:not([type]), input[type="number"], textarea, select, [contenteditable]'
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
      .filter(([, els]) => els.length >= 1)
      .sort(([a], [b]) => a - b)
      .map(([, els]) => els.sort((a, b) =>
        a.getBoundingClientRect().left - b.getBoundingClientRect().left
      ));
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
      setStatus(btn, `⏳ Row ${i + 1} / ${lineItems.length}…`, 'loading');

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
          setStatus(btn, `✓ ${i + 1} row(s) filled. Stopped at your request.`, 'ok');
          return;
        }
      }
    }

    try {
      await setPaymentToEFT();
    } catch (e) {
      console.warn('[StinkyWinky] setPaymentToEFT failed', e);
    }
    setStatus(btn, `✓ ${lineItems.length} rows filled!`, 'ok');
  }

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
      setStatus(btn, `✓ All ${items.length} bills done!`, 'ok', `✓ All ${items.length} done`);
      btn.disabled = false;
      return;
    }

    const current = items[index];

    const { headerRowY, colX } = getBillTableHeaderInfo();
    if (headerRowY === null) {
      setStatus(btn, 'Could not find the Category details table make sure you\'re on a Bill page.', 'warn',
        index === 0 ? 'Fill Bill' : `Next one? (${index + 1}/${items.length})`);
      btn.disabled = false;
      return;
    }

    setStatus(btn, '⏳ Clearing bill…', 'loading', null);
    await clickClearAllLines(headerRowY);

    let rows = getBillLineRows(headerRowY);
    let attempts = 0;
    while (rows.length < 1 && attempts < 5) {
      attempts++;
      await clickAddLines(headerRowY);
      rows = getBillLineRows(headerRowY);
    }

    if (!rows.length) {
      setStatus(btn, 'No blank row available after clearing. Try clicking "Add lines" yourself, then Fill again.', 'warn',
        `Next one? (${index + 1}/${items.length})`);
      btn.disabled = false;
      return;
    }

    setStatus(btn, `⏳ Filling ${current.label || 'bill'}…`, 'loading', null);
    await fillBillRow(rows[0], current, colX);

    const newIndex = index + 1;
    await saveQueueIndex(newIndex);

    const next = items[newIndex];
    updateQueuePanel(next, newIndex, items.length);

    const revertLabel = next
      ? `Next one? (${newIndex + 1}/${items.length})`
      : `✓ All ${items.length} done`;

    setStatus(btn, next
      ? `✓ Filled #${index + 1}! Next one? (${newIndex + 1}/${items.length})`
      : `✓ Filled the last bill (${items.length}/${items.length})!`, 'ok', revertLabel);
    btn.disabled = false;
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
          btn.style.borderColor = '#4ade80';
          btn.style.color = '#4ade80';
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
        panel.innerHTML = `<strong style="color:#4ade80">✓ All ${total} done</strong>`;
        panel.style.display = 'block';
      } else {
        panel.style.display = 'none';
      }
      return;
    }
    panel.innerHTML = `<strong style="color:#60a5fa">Up next (${index + 1}/${total}):</strong><br>${item.label || item.description || ''}`;
    panel.style.display = 'block';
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
    console.log('[StinkyWinky] Button injected ✓');

    (async () => {
      const { items, index } = await loadQueueState();
      if (!items.length) return;
      if (index >= items.length) {
        updateQueuePanel(null, index, items.length);
        btn.textContent = `✓ All ${items.length} done`;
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