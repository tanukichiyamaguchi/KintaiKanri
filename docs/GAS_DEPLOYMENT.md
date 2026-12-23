# GAS 自動デプロイのセットアップ手順

これを一度だけ設定すると、以後は本番のブランチ `claude/attendance-tracking-app-PquFH`
への push で `gas/` 配下が変更されるたびに、GitHub Actions が自動で
Apps Script へ反映＋全ウェブアプリのデプロイを更新します（Web App URL は維持）。

設定後は **「Apps Script エディタに Code.gs を貼り付けて保存して再デプロイ」**
という手作業が完全に不要になります。

> 登録するのは、GitHub Secret の **`CLASPRC_JSON`** と、GitHub Variable の **`VITE_API_BASE_URL`** の 2 つだけです。
> デプロイ ID の特定は不要（CI が既存の versioned デプロイを全件自動更新します）。

---

## 一度だけ必要な準備

### clasp の OAuth 資格情報を作る → GitHub Secret に登録

ローカル PC があるなら:

```bash
npm install -g @google/clasp@2.4.2
clasp login
```

ブラウザで **スプレッドシートを所有しているアカウント**で認可すると、
`~/.clasprc.json`（Windows は `%USERPROFILE%\.clasprc.json`）が作成されます。

ローカル環境が無い（クラウド開発等）の場合は、loopback リダイレクト方式の
OAuth フローで取得できます（このリポジトリのアシスタントが代行可能）。
得られる JSON は同じ形式です。

その `~/.clasprc.json` の **中身を全文** コピーし、

GitHub の本リポジトリ → **Settings → Secrets and variables → Actions → New repository secret**

| Name | Value |
| --- | --- |
| `CLASPRC_JSON` | `~/.clasprc.json` の中身（JSON 全文） |

⚠️ これは **パスワード相当の機密**です。GitHub Secret 以外に貼らないでください
（コード・Slack 等も NG）。`.gitignore` で `.clasprc.json` の誤コミットは防止済み。
失効させたい場合は <https://myaccount.google.com/permissions> から «clasp» を取り消し。

### 画面の接続先（ウェブアプリの URL）を GitHub Variable に登録

GitHub の本リポジトリ → **Settings → Secrets and variables → Actions → Variables → New repository variable**

| Name | Value |
| --- | --- |
| `VITE_API_BASE_URL` | ウェブアプリの URL（Apps Script の「デプロイ → デプロイを管理」にある、`/exec` で終わる URL） |

登録していないと、`Deploy to GitHub Pages` が途中で止まります。

### 前提: Apps Script API を ON にしておく（1 回）

スプレッドシート所有者でログインした状態で
<https://script.google.com/home/usersettings> を開き、
**「Google Apps Script API」を ON** にする（clasp の push/deploy に必須）。

---

## これで完了

以降は `gas/` 配下を変更して本番のブランチへ push（マージ）するだけで:

1. 自動テスト（`tests/gas/`）が実行される。1 つでも失敗したら、ここで止まる
2. `clasp push` でスクリプトが Apps Script に反映される
   （メニュー関数「出勤簿を再生成」等は即座に最新コードを使用）
3. CI が `clasp deployments` を読み、**@HEAD を除く全 versioned デプロイ**を
   既存 ID のまま再デプロイ（**URL は変わらない**）。1 つも見つからないときは失敗にして知らせる
4. フロント側からの POST（打刻 等）は次回呼び出しから最新コードで動作する

---

## 動作確認

本番のブランチへマージしたら、GitHub Actions の次の 2 つが **両方とも緑** になったことを確かめます。

| ワークフロー | 反映するもの |
| --- | --- |
| `Deploy GAS (Apps Script)` | サーバー（`gas/`）。`gas/` か `tests/gas/` などが変わったときだけ動く |
| `Deploy to GitHub Pages` | 画面（`frontend/`）。こちらも、サーバーの自動テストに失敗したら反映しない |

画面とサーバーは別々に反映されます。**サーバーのほうだけが赤のときは、画面だけが新しくなり、給与計算などが動きません。**
原因を直してから、Actions の `Deploy GAS (Apps Script)` →「Run workflow」で、もう一度実行してください。
2 つとも緑になるまで、管理者の画面で登録・変更をしないでください（画面とサーバーの版がそろっていない間は、入れた内容の一部が残らないことがあります）。

反映の前から開いていた画面（パソコンのタブも）は、必ず読み込み直します。読み込み直すまでは「0 件」「登録されていません」と
出ることがありますが、データは消えていません。サーバーの反映が終わるまでの数分は、新しい画面にも
「氏名・メール・パスワードは必須です」「未対応のアクションです」と出ることがあります。

画面が使うウェブアプリの版は、Apps Script の「デプロイ → デプロイを管理」で確かめます。
説明が `auto-deploy: <マージしたコミット>` になっていれば最新です。
スプレッドシートのメニュー「勤怠管理 → コードのバージョンを確認」に出るのは、メニューやトリガーが使うコードの版（`CODE_VERSION`）です。

### 最初の 1 回だけ: 自動の処理を設定する

スプレッドシートのメニュー「勤怠管理」から、次の 2 つを実行します（実行したアカウントで動き続けます）。
メニューは、パソコンのブラウザで開いたときだけ出ます（スマホのアプリには出ません）。

- 「出勤簿の自動更新（約10分ごと）を設定」… 打刻・申請・有給を、出勤簿のシートに反映する
- 「提出期限リマインドを毎月1日に自動送信する設定」… 必要なときだけ

### 前の版に戻したいとき

給与を 1 度でも確定した後は、前の版に戻さず、直した版を入れてください。給与の確定がない版（2026 年 12 月より前のもの）は、
給与の画面で「給与計算実行」を押すと、確定した記録を上書きします。どうしても戻すときは、次の順で行います。

1. スプレッドシートのコピーを作る
2. 「スタッフマスター」の「有給残日数」が、すべて数字になっていることを確かめる
3. 戻している間は、給与の画面の「給与計算実行」を押さない

---

## トラブルシュート

### `clasp status` で失敗する
- `CLASPRC_JSON` の値が古い / 切れた → ローカルで再度 `clasp login` し、
  `~/.clasprc.json` の中身で `CLASPRC_JSON` Secret を更新。
- そもそも `.clasp.json` の `scriptId` が違う → Apps Script URL の
  `/d/<scriptId>/edit` の部分が `scriptId`。

### 「デプロイの一覧を取得できませんでした」「番号付きのウェブアプリのデプロイが見つかりませんでした」で失敗する
- コードは Apps Script に届いているが、画面が使うウェブアプリは古いコードのまま。
- 一覧を取得できないのは一時的なことが多いので、Actions の「Run workflow」でもう一度実行する。
- 番号付きのデプロイがないときは、Apps Script の「デプロイ → デプロイを管理」で、ウェブアプリのデプロイがあるかを確かめる。

### Web App URL が変わってしまった
- CI は既存デプロイを `--deploymentId` で in-place 更新するため URL は不変。
  もし手動で `clasp deploy`（ID 指定なし）を実行すると新規 ID＝新 URL が
  発行されるので注意。手動デプロイ時も必ず既存の deploymentId を指定する。

### マニフェスト（appsscript.json）の設定を変えたくない
- このリポジトリにコミットされた `gas/appsscript.json` が **そのまま** Apps
  Script 側を上書きする。現状の設定を残したい場合は、`gas/appsscript.json`
  をローカルで `clasp pull` して取得し、その内容で上書きコミットしてから
  自動デプロイを動かしてください。
