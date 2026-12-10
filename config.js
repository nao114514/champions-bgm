/* アプリ名とバージョンはここ1か所で管理します。
   ページ(index.html)と Service Worker(sw.js) の両方から読み込まれます。
   名前を変える場合は、manifest.webmanifest と index.html の title 系の記述も合わせて変更してください。 */
self.APP_CONFIG = {
  APP_NAME: "Champions BGM",
  APP_VERSION: "0.2.0"
};
