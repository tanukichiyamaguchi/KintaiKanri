// 書き込みの途中の失敗（Google 側の一時的なエラー）を起こして、データが食い違わないことを確かめる道具。
import assert from 'node:assert/strict';

/** シートの読み書きを数えて、failAt 回目から times 回だけ失敗させる。 */
const FAULTS = `
  var __fault = { count: 0, failAt: 0, times: 0 };
  (function () {
    const wrap = function (target, name) {
      const original = target[name];
      target[name] = function () {
        const n = ++__fault.count - __fault.failAt;
        if (n >= 0 && n < __fault.times) throw new Error('サービスに接続できなくなりました: スプレッドシート');
        return original.apply(this, arguments);
      };
    };
    const sheet = __book.getSheets()[0];
    ['getValue', 'getValues', 'setValue', 'setValues'].forEach(function (name) { wrap(Object.getPrototypeOf(sheet.getRange(1, 1)), name); });
    ['appendRow', 'deleteRow'].forEach(function (name) { wrap(Object.getPrototypeOf(sheet), name); });
    wrap(SpreadsheetApp, 'flush');
  })();
  // シート全体を覚えておいて、元に戻す
  var __copy = function (v) { return Array.isArray(v) ? v.map(__copy) : v; };
  var __saved = __book.getSheets().map(function (sheet) {
    const fields = {};
    Object.keys(sheet).forEach(function (key) { fields[key] = __copy(sheet[key]); });
    return { sheet: sheet, fields: fields };
  });
  var __restore = function () {
    __saved.forEach(function (x) { Object.keys(x.fields).forEach(function (key) { x.sheet[key] = __copy(x.fields[key]); }); });
    invalidatePaidLeaveGrantMarker_();
  };`;

/**
 * シートを今の内容に戻してから、failAt 回目の読み書きから times 回だけ失敗させて run() を行う関数を返す。
 * isDone は、run() がそこまで読み書きせずに終わったとき true
 */
export function faultRunner(shop, run) {
  shop.admin('staff'); // 先にログインしておく
  shop.gas.evaluate(FAULTS);
  return (failAt, times = 1) => {
    shop.gas.evaluate(`__restore(); __fault = { count: 0, failAt: ${failAt}, times: ${times} }`);
    const res = run();
    const count = shop.gas.evaluate('__fault.count');
    shop.gas.evaluate('__fault.times = 0');
    return { res, isDone: count < failAt };
  };
}

/**
 * run() の途中の読み書きを 1 か所ずつ、全部の場所で失敗させる。どこで失敗しても、state() の 1 つずつが
 * 「変わる前」か「変わった後」のどちらかにそろっていて、もう一度行えば「変わった後」になること。
 *  state: 今のデータを文字列にして、配列で返す。2 つ（2 人分）なら、片方の失敗で、もう片方を止めないことも確かめる
 * 戻り値: { errors: 1 か所ずつ失敗させたときの、画面に返した文, runWithFault: faultRunner の関数 }
 */
export function failEverywhere(shop, run, state) {
  const errors = [];
  const results = new Set(); // 1 つずつの、変わったかどうか
  const runWithFault = faultRunner(shop, run);
  const before = state();
  runWithFault(1, 0);
  const after = state();
  before.forEach((was, i) => assert.notEqual(after[i], was));

  for (let failAt = 1; ; failAt++) {
    const { res, isDone } = runWithFault(failAt);
    if (isDone) {
      if (before.length === 2) assert.ok(results.has('true,false') && results.has('false,true'), [...results].join(' / '));
      return { errors, runWithFault };
    }
    state().forEach((now, i) => assert.ok(now === before[i] || now === after[i], `${failAt} 回目の読み書きの失敗: ${now}`));
    results.add(state().map((now, i) => now === after[i]).join());
    // 保存できていないのに、成功と返さない
    if (res && res.success) assert.deepEqual(state(), after, `${failAt} 回目の読み書きの失敗を知らせていない`);
    errors.push(res && res.error);
    run();
    assert.deepEqual(state(), after, `${failAt} 回目の読み書きの失敗の後に、もう一度`);
  }
}
