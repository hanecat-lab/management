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
- hide: シークレットを出したまま裏に回した時と、書き出しの画面に名前が出ないか
- refresh: 一覧の更新で、開いた印と背の色が消えないか・検索中に札を押した時
- gift: 猫が本を持ってきて、返しに行く動き
- changes: 改訂の本に挟む、変更点の紙
- switch: 🏠の長押しで別の本へ移る・検索の改行で開く
- data: 全アプリの書き出しと読み込み、設定の復元と取り消し
- offline: 圏外で棚が開くか、新しい版が控えより先に出るか
- menu: 設定の画面が1画面に収まるか

## 分からないこと
- iPhone の実機での見え方、動きのなめらかさ、音

機能を変えた時は、テストも合わせて直す。
