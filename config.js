/* アプリ名とバージョンはここ1か所で管理します。
   ページ(index.html)から読み込まれます。
   バージョンを上げるときは、sw.js の VERSION も必ず同じ値にしてください。
   名前を変える場合は、manifest.webmanifest と index.html の title 系の記述も合わせて変更してください。 */
self.APP_CONFIG = {
  APP_NAME: "Champions BGM",
  APP_VERSION: "0.3.1"
};
