// gas/*.gs を、模擬の Google Apps Script 環境で動かすための土台。
// 使い方は *.test.mjs を参照（node --test tests/gas/*.test.mjs）。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

// GAS のタイムゾーン（appsscript.json の Asia/Tokyo）に合わせる
process.env.TZ = 'Asia/Tokyo';

const here = path.dirname(fileURLToPath(import.meta.url));
const gasDir = process.env.GAS_DIR || path.join(here, '..', '..', 'gas');
const mockSource = fs.readFileSync(path.join(here, 'gas-mock.js'), 'utf8');

const toSigned = b => (b > 127 ? b - 256 : b);
const passwordHashes = new Map(); // パスワードの計算はわざと重くしてあるので、同じ組み合わせは使い回す

/**
 * まっさらな GAS 環境を作る。
 * @param {{ now?: string }} options now: 'YYYY-MM-DD HH:mm'（日本時間）。省略時は 2026-12-22 12:00
 */
export function createGas(options = {}) {
  let nowMs = new Date((options.now || '2026-12-22 12:00').replace(' ', 'T') + ':00+09:00').getTime();
  let uuid = 0;
  const logs = [];
  const mails = [];
  const host = {
    now: () => nowMs,
    uuid: () => `id-${++uuid}`,
    log: text => { logs.push(text); },
    mail: json => { mails.push(JSON.parse(json)[0]); },
    hmacSha256: (value, key) => Array.from(
      crypto.createHmac('sha256', Buffer.from(key.map(b => b & 0xff))).update(Buffer.from(value.map(b => b & 0xff))).digest(),
      toSigned),
    passwordHash: (key, calculate) => {
      if (!passwordHashes.has(key)) passwordHashes.set(key, calculate());
      return passwordHashes.get(key);
    },
    lockBusy: false,
    steps: [],
    ui: null,
  };
  const context = vm.createContext({ __host: host });
  const run = (code, filename) => vm.runInContext(code, context, { filename });
  run(mockSource, 'gas-mock.js');
  for (const file of fs.readdirSync(gasDir).filter(f => f.endsWith('.gs')).sort()) {
    run(fs.readFileSync(path.join(gasDir, file), 'utf8'), file);
  }
  run(`hashPassword = (original => (password, salt) => __host.passwordHash(password + '\\n' + salt, () => original(password, salt)))(hashPassword)`, 'test');

  const evaluate = code => run(code, 'test');
  const gas = {
    logs,
    mails,
    host,
    evaluate,
    setNow(text) { nowMs = new Date(text.replace(' ', 'T') + ':00+09:00').getTime(); },
    /** GAS の関数を、JSON で表せる引数で呼ぶ。戻り値も JSON にして返す（本番の通信と同じ）。 */
    call(name, ...args) {
      const json = evaluate(`JSON.stringify((${name})(...${JSON.stringify(args)}))`);
      return json === undefined ? undefined : JSON.parse(json);
    },
    /** 画面からの通信と同じ経路（doGet / doPost）で呼ぶ。 */
    request(action, { params = {}, body } = {}) {
      const event = { parameter: { action, ...params } };
      if (body) event.postData = { contents: JSON.stringify(body) };
      const text = evaluate(`${body ? 'doPost' : 'doGet'}(${JSON.stringify(event)}).getContent()`);
      const result = JSON.parse(text);
      // うまくいったら success: true、断るときは success: false と理由
      if (typeof result.success !== 'boolean' || result.success === !!result.error) throw new Error(action + ' の返事がおかしい: ' + text);
      return result;
    },
    hasSheet: name => evaluate(`!!__book.getSheetByName(${JSON.stringify(name)})`),
    /** シートの中身を、日付は 'YYYY-MM-DD HH:mm' の文字列にして返す。シートがなければ失敗（名前の打ち間違いに気づくように）。 */
    values(name) {
      return JSON.parse(evaluate(`(function () {
        const s = __book.getSheetByName(${JSON.stringify(name)});
        if (!s) throw new Error('シートがない: ' + ${JSON.stringify(name)});
        return JSON.stringify(s.getDataRange().getValues().map(function (row) {
          return row.map(function (v) { return v instanceof Date ? Utilities.formatDate(v, 'Asia/Tokyo', 'yyyy-MM-dd HH:mm') : v; });
        }));
      })()`));
    },
    /** 1 行目を見出しとして、行をオブジェクトの配列で返す。 */
    rows(name) {
      const [head, ...body] = gas.values(name);
      return body.map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
    },
    /** シートを作り直して値を書く（文字列は本物のシートと同じ規則で日付などに変わる。空の行も、そのまま残る）。 */
    setSheet(name, table) {
      evaluate(`(function () {
        const t = ${JSON.stringify(table)};
        let s = __book.getSheetByName(${JSON.stringify(name)});
        if (s) s.clear(); else s = __book.insertSheet(${JSON.stringify(name)});
        t.forEach(function (row, i) { s.getRange(i + 1, 1, 1, row.length).setValues([row]); });
      })()`);
    },
    appendRow(name, row) { evaluate(`getOrCreateSheet(${JSON.stringify(name)}).appendRow(${JSON.stringify(row)})`); },
  };
  return gas;
}
