# コピペnote（CopyPasteNote）

Markdownをnoteの記事編集画面で使える装飾付き本文に変換するブラウザ拡張機能です。

## 動作確認版を読み込む

### Edge

1. Edgeの `edge://extensions` を開き、開発者モードを有効にします。
2. 「展開して読み込み」を選び、ビルド済みの `dist/edge` フォルダを指定します。

すでに読み込んでいる場合は、必要な原文を控えてから `edge://extensions` のコピペnoteを再読み込みします。

### Firefox 153以降

1. `about:debugging#/runtime/this-firefox` を開きます。
2. 「一時的なアドオンを読み込む」を選び、`dist/firefox/manifest.json` を指定します。一時アドオンはFirefoxを再起動すると解除されます。

### Android版Firefox 153以降

デスクトップ版Firefoxと同じ `dist/firefox` を使います。Android端末での一時読み込みには、PCから `web-ext run -t firefox-android --source-dir dist/firefox` を実行します。端末の接続と詳細は[Mozillaの開発手順](https://extensionworkshop.com/documentation/develop/developing-extensions-for-firefox-for-android/)を参照してください。

Firefoxの拡張機能メニューから「コピペnote」を開き、変換とコピー、ブラウザ内のnoteへの貼り付けを確認します。ChatGPTの回答ボタンをタップして転送を試す場合は、設定の「コピー時にShiftを必須にする」をオフにします。Androidでの実機確認は未実施です。note公式がAndroidのブラウザとして案内している推奨環境はGoogle Chromeです。 [noteの推奨環境](https://www.help-note.com/hc/ja/articles/360008947573)

### 共通の確認手順

ツールバーの拡張機能メニューから「コピペnote」を開きます。変換画面を新規に開くと、表示中のタブのすぐ右に表示されます。原文欄に下の試験文を入れ、「変換結果をコピー」でnoteに手動貼り付けするか、「noteで記事作成」で新規記事への入力を確認します。記事作成にはnoteへのアクセス許可が必要です。

「メインページに『noteで記事作成』ボタンを表示する」の初期値はONです。変換とコピーだけを使う場合は、設定でチェックを外して「設定を適用」を押すと、開いている変換画面でもボタンが非表示になります。

「コピー時の表の出力形式」は既定で「コードブロック」です。HTMLの表を扱えるエディタへ貼り付ける場合は「HTMLテーブル」を選んで設定を適用します。選択はプレビューと「変換結果をコピー」に反映されます。「noteで記事作成」と自動転送では、表の原文をコードブロックにして送ります。

Markdownのリンクを変換するときは、`utm_source=chatgpt.com` だけをURLのクエリから取り除きます。同じURLがリンクの表示文字列になっている場合は表示にも反映します。

ChatGPTからのコピーに引用元バッジが残る場合、変換結果から取り除きます。アイコンの段落に続くラベルが一行で、その後に空行が2行以上ある形式では、`OpenAI Help Center` や `Google の AI` のようなラベルも対象です。アイコンから出典と照合できる `mamagirl ママガール+3` や `note（ノート）` などのラベルにも対応しています。周囲の本文や見出しは保持します。

ChatGPT由来と判別できる `note（ノート）` の引用リンクは、その記事URLを引用があった段落の下に1件ずつ独立した行で出力します。同じ段落内の同一URLは1件にまとめます。noteの編集画面でURL行の末尾にカーソルを置き、Enterキーを押すとリンクカードにできます。

Geminiのコピーに残る `[cite_start]`、`[cite_end]`、`[cite: 1]` や `[cite: 2, 4]` のような引用マーカーは、本文の通常テキストから取り除きます。マーカーがコードブロックを閉じる行の末尾に付いている場合も、その行でコードブロックを閉じます。

```markdown
## 動作確認

**太字**と[リンク](https://note.com/)を試す。

| 項目 | 結果 |
| --- | --- |
| 表 | コードブロックとして保持 |
```

自動転送を試す場合は、変換画面の「設定」でURL監視を有効にし、確認したいChatGPT会話のURLを1行で登録します。短い回答で試すときは最小文字数チェックを外します。設定を適用して権限を許可し、登録した会話でShiftを押しながら回答のコピーボタンを押します。初期設定では、条件を満たしたコピーからnoteの新規記事を直接開きます。「noteを開く前に変換ウィンドウで確認する」を選ぶと、原文が変換画面に表示されます。

変換はブラウザ内で行います。監視は初期状態でOFFです。noteに入力した本文は、noteの機能で新規下書きとして自動保存される場合があります。

## 開発

Node.js 20以上で `npm ci`、`npm run build` を実行すると `dist/edge` と `dist/firefox` に展開済み拡張ができます。アイコンは `icons/app.ico` 内のPNGを抽出して同梱します。`npm test` でビルドとテストを実行します。

Edge・Firefox（デスクトップ・Android）向けの動作確認版です。設定画面に、読み込んだ拡張機能のバージョン番号が表示されます。変換画面と設定画面のライト／ダーク配色は、ブラウザに適用されている配色設定に従います。先行検証と実装後の確認状況は[検証記録](spec/verification/0.1.0-results.md)を参照してください。

## ライセンス

Copyright (c) 2026 るみなー先生

本プロジェクトは GNU General Public License バージョン3のみに基づいて配布されます。SPDX識別子は `GPL-3.0-only` です。全文は [LICENSE](LICENSE) を参照してください。

Markdownパーサの Marked 18.4.1 はMITライセンスです。展開済み拡張には、著作権表示を含むMarkedのライセンスファイルを `vendor/marked-LICENSE.txt` として収録しています。
