# ランチャーのテスト

`launcher.html` を実際のブラウザ（Chromium）で開き、仮の本を並べて動きを確かめる。元の HTML は変更しない。

## 準備
- Playwright（Chromium）が使える Node 環境

## 実行
- `node tests/launcher/run.js` … 全部（1分ほど）
- `node tests/launcher/run.js --only revised,secret` … 一部だけ
- `node tests/launcher/run.js --target <別の版.html>` … 別の版を試す

1つでも失敗すると、終了コードが 1 になる。

## グループ
- shelf: 本を使って戻す・使わずに戻す・隠す
- revised: 「改訂」の札の冊数と並び、閉じた本を猫が運ぶ動き
- secret: シークレットの本が合言葉なしで出ないか、閉じた本を猫が急いで運ぶか
- gift: 猫が本を持ってきて、返しに行く動き

## 分からないこと
- iPhone の実機での見え方、動きのなめらかさ、音

機能を変えた時は、テストも合わせて直す。
