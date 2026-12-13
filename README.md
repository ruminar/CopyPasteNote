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

### 共通の確認手順

ツールバーの拡張機能メニューから「コピペnote」を開きます。原文欄に下の試験文を入れ、「変換結果をコピー」でnoteに手動貼り付けするか、「noteで記事作成」で新規記事への入力を確認します。記事作成にはnoteへのアクセス許可が必要です。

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

Edge・Firefox向けの動作確認版です。変換と転送は自動テスト済みです。動作確認版のnote・ChatGPTとの結合試験は未実施です。先行検証と実装後の確認状況は[検証記録](spec/verification/0.1.0-results.md)を参照してください。

## ライセンス

Copyright (c) 2026 るみなー先生

本プロジェクトは GNU General Public License バージョン3のみに基づいて配布されます。SPDX識別子は `GPL-3.0-only` です。全文は [LICENSE](LICENSE) を参照してください。

Markdownパーサの Marked 18.4.1 はMITライセンスです。展開済み拡張には、著作権表示を含むMarkedのライセンスファイルを `vendor/marked-LICENSE.txt` として収録しています。
