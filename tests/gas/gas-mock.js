/*
 * Google Apps Script（GAS）の模擬環境。gas/*.gs と同じ vm コンテキストの中で実行する。
 *
 * 目的: 本番のスプレッドシートに触れずに、gas/Code.gs の計算をそのまま動かして確かめる。
 * 本物のスプレッドシートと同じ動きで、計算結果に影響するものを再現している。
 *   - 文字列を書くと、セルの表示形式が '@'（書式なしテキスト）でない限り、
 *     日付・年月・時刻・数値・TRUE/FALSE に自動で変換される（'2026-04' は 2026/4/1 の日付になる）
 *   - 「=」「+」で始まる文字列は数式とみなされる（数値以外は、値を '#ERROR!' にする）。先頭に ' を付ければ文字のまま入る
 *   - チェックボックスの入力規則を付けた空セルは FALSE になり、getLastRow に数えられる
 *   - 範囲外の getRange、行数・列数の合わない setValues は例外になる
 *   - セルを結合すると、最初の空でない値だけが左上に残る。固定した行・列をまたぐ結合は例外になる
 * 見た目だけの操作（色・罫線・列幅など）は何もしない。
 *
 * __host（harness.mjs が渡す）: now() / hmacSha256(value, key) / uuid() / log(text) / steps（反映とロックの順番の記録）
 */
(function () {
  const RealDate = Date;
  class GasDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(__host.now());
      else super(...args);
    }
    static now() { return __host.now(); }
  }
  globalThis.Date = GasDate;

  const isDate = v => v instanceof RealDate;
  const copyValue = v => (isDate(v) ? new GasDate(v.getTime()) : v);

  // ---- セルに書いた値の自動変換（スプレッドシートに手で入力したのと同じ扱い） ----
  function coerce(value, format) {
    // 計算の間違いで出る値。何が書かれるかを当てにせず、書こうとしたら例外にする
    if (value === null || value === undefined || Number.isNaN(value) || (isDate(value) && isNaN(value.getTime()))) {
      throw new Error('セルに書けない値です: ' + value);
    }
    if (typeof value === 'number') return isFinite(value) ? value : '#NUM!';
    if (typeof value === 'boolean') return value;
    if (isDate(value)) return copyValue(value);
    if (typeof value !== 'string') return String(value);
    if (format === '@') return value;
    const s = value.trim();
    if (s === '') return value;
    if (s[0] === "'") return s.slice(1);
    if (/^(true|false)$/i.test(s)) return s.toLowerCase() === 'true';
    if (/^[+-]?(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$/.test(s) || /^[+-]?\.\d+$/.test(s)) return Number(s.replace(/,/g, ''));
    if (/^[+-]?\d+(\.\d+)?%$/.test(s)) return Number(s.slice(0, -1)) / 100;
    if (/^[=+]/.test(s)) return '#ERROR!';
    let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
    if (m) {
      const d = new GasDate(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
      return d.getMonth() === +m[2] - 1 && d.getDate() === +m[3] ? d : value;
    }
    m = s.match(/^(\d{4})[-/](\d{1,2})$/);
    if (m && +m[2] >= 1 && +m[2] <= 12) return new GasDate(+m[1], +m[2] - 1, 1);
    m = s.match(/^(\d{1,2})\/(\d{1,2})$/);
    if (m && +m[1] >= 1 && +m[1] <= 12) {
      const d = new GasDate(new GasDate().getFullYear(), +m[1] - 1, +m[2]);
      return d.getMonth() === +m[1] - 1 ? d : value;
    }
    m = s.match(/^(\d{1,3}):([0-5]\d)(?::([0-5]\d))?$/);
    if (m) return new GasDate(1899, 11, 30, +m[1], +m[2], +(m[3] || 0));
    return value;
  }

  const NO_OP_RANGE = [
    'setFontWeight', 'setFontColor', 'setFontColors', 'setFontSize', 'setFontFamily', 'setBackground', 'setBackgrounds',
    'setHorizontalAlignment', 'setVerticalAlignment', 'setBorder', 'setWrap', 'setNote', 'breakApart', 'activate',
  ];

  class Range {
    constructor(sheet, row, col, numRows, numCols) {
      this.sheet_ = sheet; this.row_ = row; this.col_ = col; this.numRows_ = numRows; this.numCols_ = numCols;
    }
    getRow() { return this.row_; }
    getColumn() { return this.col_; }
    getNumRows() { return this.numRows_; }
    getNumColumns() { return this.numCols_; }
    getSheet() { return this.sheet_; }
    getValue() { return copyValue(this.sheet_.cell_(this.row_, this.col_)); }
    getValues() {
      const out = [];
      for (let r = 0; r < this.numRows_; r++) {
        const row = [];
        for (let c = 0; c < this.numCols_; c++) row.push(copyValue(this.sheet_.cell_(this.row_ + r, this.col_ + c)));
        out.push(row);
      }
      return out;
    }
    setValue(v) { this.each_((r, c) => this.sheet_.write_(r, c, v)); return this; }
    setValues(values) {
      if (!Array.isArray(values) || values.length !== this.numRows_) {
        throw new Error('データの行数が範囲の行数と一致しません。データは ' + (values && values.length) + ' 行、範囲は ' + this.numRows_ + ' 行です。');
      }
      values.forEach(row => {
        if (row.length !== this.numCols_) {
          throw new Error('データの列数が範囲の列数と一致しません。データは ' + row.length + ' 列、範囲は ' + this.numCols_ + ' 列です。');
        }
      });
      values.forEach((row, r) => row.forEach((v, c) => this.sheet_.write_(this.row_ + r, this.col_ + c, v)));
      return this;
    }
    setNumberFormat(f) { this.each_((r, c) => this.sheet_.setFormat_(r, c, f)); return this; }
    setNumberFormats(ff) {
      if (ff.length !== this.numRows_ || ff.some(row => row.length !== this.numCols_)) throw new Error('setNumberFormats: 範囲と大きさが一致しません');
      ff.forEach((row, r) => row.forEach((f, c) => this.sheet_.setFormat_(this.row_ + r, this.col_ + c, f)));
      return this;
    }
    getNumberFormat() { return this.sheet_.format_(this.row_, this.col_); }
    setDataValidation(rule) {
      if (rule && rule.checkbox) this.each_((r, c) => { if (this.sheet_.cell_(r, c) === '') this.sheet_.put_(r, c, false); });
      return this;
    }
    clearContent() { this.each_((r, c) => this.sheet_.put_(r, c, '')); return this; }
    // セルの結合: 最初の空でない値が左上に残り、ほかは空になる
    merge() {
      const crosses = (from, count, frozen) => from <= frozen && from + count - 1 > frozen;
      if (crosses(this.row_, this.numRows_, this.sheet_.frozenRows_) || crosses(this.col_, this.numCols_, this.sheet_.frozenCols_)) {
        throw new Error('固定された行・列と、固定されていない行・列は結合できません');
      }
      let first = '';
      this.each_((r, c) => { const v = this.sheet_.cell_(r, c); if (first === '' && v !== '') first = v; this.sheet_.put_(r, c, ''); });
      this.sheet_.put_(this.row_, this.col_, first);
      return this;
    }
    each_(fn) {
      for (let r = 0; r < this.numRows_; r++) for (let c = 0; c < this.numCols_; c++) fn(this.row_ + r, this.col_ + c);
    }
  }
  NO_OP_RANGE.forEach(name => { Range.prototype[name] = function () { return this; }; });

  class Sheet {
    constructor(ss, name) {
      this.ss_ = ss; this.name_ = name; this.rows_ = []; this.formats_ = [];
      this.maxRows_ = 1000; this.maxCols_ = 26; this.hidden_ = false; this.frozenRows_ = 0; this.frozenCols_ = 0;
    }
    cell_(r, c) { const row = this.rows_[r - 1]; const v = row ? row[c - 1] : ''; return v === undefined ? '' : v; }
    put_(r, c, v) {
      while (this.rows_.length < r) this.rows_.push([]);
      const row = this.rows_[r - 1];
      while (row.length < c) row.push('');
      row[c - 1] = v;
    }
    write_(r, c, v) { this.put_(r, c, coerce(v, this.format_(r, c))); }
    format_(r, c) { const row = this.formats_[r - 1]; return (row && row[c - 1]) || ''; }
    setFormat_(r, c, f) {
      while (this.formats_.length < r) this.formats_.push([]);
      this.formats_[r - 1][c - 1] = f;
    }
    getName() { return this.name_; }
    setName(name) {
      if (this.ss_.getSheetByName(name) && this.ss_.getSheetByName(name) !== this) throw new Error('シート名「' + name + '」は既に存在します');
      this.name_ = name; return this;
    }
    getParent() { return this.ss_; }
    getLastRow() {
      for (let r = this.rows_.length; r >= 1; r--) if (this.rows_[r - 1].some(v => v !== '' && v !== undefined)) return r;
      return 0;
    }
    getLastColumn() {
      let max = 0;
      this.rows_.forEach(row => { for (let c = row.length; c > max; c--) if (row[c - 1] !== '' && row[c - 1] !== undefined) { max = c; break; } });
      return max;
    }
    getMaxRows() { return this.maxRows_; }
    getMaxColumns() { return this.maxCols_; }
    getRange(row, col, numRows, numCols) {
      if (typeof row !== 'number') throw new Error('この模擬環境の getRange は行番号・列番号だけに対応しています');
      const nr = numRows === undefined ? 1 : numRows;
      const nc = numCols === undefined ? 1 : numCols;
      if (!(row >= 1) || !(col >= 1) || !(nr >= 1) || !(nc >= 1)) throw new Error('範囲の行番号・列番号・行数・列数は 1 以上にしてください');
      if (row + nr - 1 > this.maxRows_ || col + nc - 1 > this.maxCols_) throw new Error('範囲の座標がシートの大きさを超えています');
      return new Range(this, row, col, nr, nc);
    }
    getDataRange() { return new Range(this, 1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn())); }
    appendRow(values) {
      const r = this.getLastRow() + 1;
      if (r > this.maxRows_) this.maxRows_ = r;
      if (values.length > this.maxCols_) this.maxCols_ = values.length;
      values.forEach((v, i) => this.write_(r, i + 1, v));
      return this;
    }
    insertColumnsAfter(after, n) {
      if (after < this.maxCols_) {
        this.rows_.forEach(row => { if (row.length > after) row.splice(after, 0, ...new Array(n).fill('')); });
        this.formats_.forEach(row => { if (row && row.length > after) row.splice(after, 0, ...new Array(n).fill('')); });
      }
      this.maxCols_ += n; return this;
    }
    insertRowsAfter(after, n) { this.rows_.splice(after, 0, ...Array.from({ length: n }, () => [])); this.maxRows_ += n; return this; }
    deleteRow(r) { this.rows_.splice(r - 1, 1); this.formats_.splice(r - 1, 1); this.maxRows_--; return this; }
    deleteRows(r, n) {
      if (!(r >= 1 && n >= 1) || r + n - 1 > this.maxRows_) throw new Error('削除する行がシートの大きさを超えています');
      if (this.maxRows_ - n <= this.frozenRows_) throw new Error('固定していない行をすべて削除することはできません');
      this.rows_.splice(r - 1, n); this.formats_.splice(r - 1, n); this.maxRows_ -= n; return this;
    }
    deleteColumns(c, n) {
      if (!(c >= 1 && n >= 1) || c + n - 1 > this.maxCols_) throw new Error('削除する列がシートの大きさを超えています');
      if (this.maxCols_ - n <= this.frozenCols_) throw new Error('固定していない列をすべて削除することはできません');
      this.rows_.concat(this.formats_).forEach(row => { if (row) row.splice(c - 1, n); });
      this.maxCols_ -= n; return this;
    }
    clear() { this.rows_ = []; this.formats_ = []; return this; }
    clearContents() { this.rows_ = []; return this; }
    clearFormats() { this.formats_ = []; return this; }
    hideSheet() { this.hidden_ = true; return this; }
    showSheet() { this.hidden_ = false; return this; }
    isSheetHidden() { return this.hidden_; }
    setFrozenRows(n) { this.frozenRows_ = n; return this; }
    setFrozenColumns(n) { this.frozenCols_ = n; return this; }
  }
  ['setColumnWidth', 'setColumnWidths', 'setRowHeight', 'setTabColor', 'activate', 'autoResizeColumn']
    .forEach(name => { Sheet.prototype[name] = function () { return this; }; });

  class Spreadsheet {
    constructor() { this.sheets_ = []; }
    getId() { return 'mock-spreadsheet'; }
    getSheetByName(name) { return this.sheets_.find(s => s.name_ === name) || null; }
    getSheets() { return this.sheets_.slice(); }
    insertSheet(name) {
      if (this.getSheetByName(name)) throw new Error('シート名「' + name + '」は既に存在します');
      const s = new Sheet(this, name); this.sheets_.push(s); return s;
    }
    deleteSheet(sheet) { this.sheets_ = this.sheets_.filter(s => s !== sheet); }
    getSpreadsheetTimeZone() { return 'Asia/Tokyo'; }
  }
  const book = new Spreadsheet();
  globalThis.__book = book;

  globalThis.SpreadsheetApp = {
    openById: () => book,
    getActiveSpreadsheet: () => book,
    getActive: () => book,
    flush: () => { __host.steps.push('反映'); },
    getUi: () => { if (!__host.ui) throw new Error('この状況では SpreadsheetApp.getUi() を呼び出せません'); return __host.ui; },
    newDataValidation: () => { const rule = { checkbox: false }; const b = { requireCheckbox: () => { rule.checkbox = true; return b; }, build: () => rule }; return b; },
    BorderStyle: { SOLID: 'SOLID', SOLID_MEDIUM: 'SOLID_MEDIUM' },
  };

  // ---- 日付の書式（Java の SimpleDateFormat のうち、使っている記号だけ） ----
  const formatters = {}; // 作るのに時間がかかるので、タイムゾーンごとに使い回す
  function formatDate(date, tz, pattern) {
    if (!isDate(date) || isNaN(date.getTime())) throw new Error('formatDate に無効な日付が渡されました');
    const parts = {};
    formatters[tz] = formatters[tz] || new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short',
    });
    formatters[tz].formatToParts(date).forEach(p => { parts[p.type] = p.value; });
    const num = { y: parts.year, M: parts.month, d: parts.day, H: parts.hour, m: parts.minute, s: parts.second };
    return pattern.replace(/'([^']*)'|y+|M+|d+|H+|m+|s+|E+/g, (tok, quoted) => {
      if (quoted !== undefined) return quoted;
      if (tok[0] === 'E') return parts.weekday;
      const v = num[tok[0]];
      if (tok[0] === 'y') return tok.length === 2 ? v.slice(-2) : v;
      return tok.length >= 2 ? v.padStart(tok.length, '0') : String(Number(v));
    });
  }

  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function utf8(text) { return Array.from(unescape(encodeURIComponent(text)), ch => ch.charCodeAt(0)); }
  function base64Encode(data) {
    const bytes = typeof data === 'string' ? utf8(data) : Array.from(data, b => b & 0xff);
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const a = bytes[i], b = bytes[i + 1], c = bytes[i + 2];
      out += B64[a >> 2] + B64[((a & 3) << 4) | ((b || 0) >> 4)] +
        (b === undefined ? '=' : B64[((b & 15) << 2) | ((c || 0) >> 6)]) + (c === undefined ? '=' : B64[c & 63]);
    }
    return out;
  }
  function base64Decode(text) {
    const clean = String(text).replace(/=+$/, '');
    const out = [];
    let buf = 0, bits = 0;
    for (const ch of clean) {
      const v = B64.indexOf(ch);
      if (v < 0) throw new Error('base64Decode: 不正な文字列です');
      buf = (buf << 6) | v; bits += 6;
      if (bits >= 8) { bits -= 8; const b = (buf >> bits) & 0xff; out.push(b > 127 ? b - 256 : b); }
    }
    return out;
  }
  globalThis.Utilities = {
    formatDate, base64Encode, base64Decode,
    getUuid: () => __host.uuid(),
    sleep: () => {},
    computeHmacSha256Signature: (value, key) => Array.from(__host.hmacSha256(
      typeof value === 'string' ? utf8(value) : value, typeof key === 'string' ? utf8(key) : key)),
  };

  // ---- 設定・キャッシュ・ロック・トリガー・メール ----
  function store() {
    const map = new Map();
    return {
      map,
      api: {
        getProperty: k => (map.has(k) ? map.get(k) : null),
        setProperty: (k, v) => { map.set(k, String(v)); },
        deleteProperty: k => { map.delete(k); },
        getProperties: () => Object.fromEntries(map),
        setProperties: o => { Object.keys(o).forEach(k => map.set(k, String(o[k]))); },
        getKeys: () => Array.from(map.keys()),
      },
    };
  }
  const scriptProps = store();
  globalThis.PropertiesService = { getScriptProperties: () => scriptProps.api };
  const cache = new Map();
  const cacheApi = {
    get: k => { const e = cache.get(k); return e && e.until > __host.now() ? e.value : null; },
    put: (k, v, sec) => { cache.set(k, { value: String(v), until: __host.now() + (sec || 600) * 1000 }); },
    remove: k => { cache.delete(k); },
  };
  globalThis.CacheService = { getScriptCache: () => cacheApi };
  // __host.lockBusy: true なら、すべてのロックがほかの処理に使われている。'user' か 'script' なら、その種類だけ
  const lockOf = kind => {
    const isBusy = () => __host.lockBusy === true || __host.lockBusy === kind;
    return {
      tryLock: () => !isBusy(),
      waitLock: () => { if (isBusy()) throw new Error('ロックのタイムアウト'); },
      releaseLock: () => { __host.steps.push('ロックを外す'); },
      hasLock: () => true,
    };
  };
  const scriptLock = lockOf('script');
  const userLock = lockOf('user');
  globalThis.LockService = { getScriptLock: () => scriptLock, getUserLock: () => userLock };
  const triggers = [];
  globalThis.ScriptApp = {
    getProjectTriggers: () => triggers.slice(),
    deleteTrigger: t => { const i = triggers.indexOf(t); if (i >= 0) triggers.splice(i, 1); },
    newTrigger: handler => {
      const b = new Proxy({}, {
        get: (_, prop) => (prop === 'create'
          ? () => { const t = { getHandlerFunction: () => handler, getUniqueId: () => String(triggers.length + 1) }; triggers.push(t); return t; }
          : () => b),
      });
      return b;
    },
  };
  globalThis.Session = {
    getScriptTimeZone: () => 'Asia/Tokyo',
    getActiveUser: () => ({ getEmail: () => '' }),
    getEffectiveUser: () => ({ getEmail: () => '' }),
  };
  globalThis.Logger = { log: (...a) => __host.log(a.join(' ')) };
  globalThis.console = { log: (...a) => __host.log(a.join(' ')), warn: (...a) => __host.log(a.join(' ')), error: (...a) => __host.log(a.join(' ')) };
  globalThis.MailApp = { sendEmail: (...a) => { __host.mail(JSON.stringify(a)); }, getRemainingDailyQuota: () => 100 };

  // ---- 応答 ----
  globalThis.ContentService = {
    MimeType: { JSON: 'application/json', TEXT: 'text/plain' },
    createTextOutput: text => {
      let content = text || ''; let mime = 'text/plain';
      const out = { setContent: c => { content = c; return out; }, getContent: () => content, setMimeType: m => { mime = m; return out; }, getMimeType: () => mime };
      return out;
    },
  };
})();
