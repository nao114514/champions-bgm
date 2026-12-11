/* IndexedDB の薄いラッパー。
   tracks   : キーは videoId
   settings : { key, value } 形式 */
(function () {
  "use strict";

  var NAME = "champions-bgm";
  var VERSION = 1;
  var dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!self.indexedDB) { reject(new Error("IndexedDB非対応")); return; }
      var r = indexedDB.open(NAME, VERSION);
      r.onupgradeneeded = function () {
        var db = r.result;
        if (!db.objectStoreNames.contains("tracks")) db.createObjectStore("tracks", { keyPath: "videoId" });
        if (!db.objectStoreNames.contains("settings")) db.createObjectStore("settings", { keyPath: "key" });
      };
      r.onsuccess = function () { resolve(r.result); };
      r.onerror = function () { reject(r.error); };
      r.onblocked = function () { reject(new Error("DBがブロックされました")); };
    });
    dbPromise.catch(function () { dbPromise = null; });
    return dbPromise;
  }

  function req(r) {
    return new Promise(function (resolve, reject) {
      r.onsuccess = function () { resolve(r.result); };
      r.onerror = function () { reject(r.error); };
    });
  }

  function txDone(tx) {
    return new Promise(function (resolve, reject) {
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error); };
      tx.onabort = function () { reject(tx.error || new Error("中断されました")); };
    });
  }

  function getAllTracks() {
    return open().then(function (db) {
      return req(db.transaction("tracks", "readonly").objectStore("tracks").getAll());
    });
  }

  function getSetting(key) {
    return open().then(function (db) {
      return req(db.transaction("settings", "readonly").objectStore("settings").get(key));
    }).then(function (row) { return row ? row.value : undefined; });
  }

  function setSetting(key, value) {
    return open().then(function (db) {
      var tx = db.transaction("settings", "readwrite");
      tx.objectStore("settings").put({ key: key, value: value });
      return txDone(tx);
    });
  }

  function putTracks(list) {
    return open().then(function (db) {
      var tx = db.transaction("tracks", "readwrite");
      var s = tx.objectStore("tracks");
      list.forEach(function (t) { s.put(t); });
      return txDone(tx);
    });
  }

  function deleteTrack(videoId) {
    return open().then(function (db) {
      var tx = db.transaction("tracks", "readwrite");
      tx.objectStore("tracks").delete(videoId);
      return txDone(tx);
    });
  }

  function clearTracks() {
    return open().then(function (db) {
      var tx = db.transaction("tracks", "readwrite");
      tx.objectStore("tracks").clear();
      return txDone(tx);
    });
  }

  /* 復元。すべて1回のトランザクションで行うため、途中で失敗すると何も変わらない。
     mode "merge"  : 同じ videoId は metaFetchedAt が新しい方を採用（同じ・不明なら既存を残す）
     mode "replace": 現在の tracks を全消去してから書き込む */
  function applyBackup(tracks, mode, settings) {
    return open().then(function (db) {
      var tx = db.transaction(["tracks", "settings"], "readwrite");
      var ts = tx.objectStore("tracks");
      var ss = tx.objectStore("settings");
      var stats = { added: 0, updated: 0, unchanged: 0 };
      var finished = txDone(tx);

      try {
        if (mode === "replace") {
          ts.clear();
          tracks.forEach(function (t) { ts.put(t); stats.added++; });
          if (settings && settings.linkMode) ss.put({ key: "linkMode", value: settings.linkMode });
          return finished.then(function () { return stats; });
        }

        var all = ts.getAll();
        all.onsuccess = function () {
          var existing = Object.create(null);
          all.result.forEach(function (t) { existing[t.videoId] = t; });
          tracks.forEach(function (t) {
            var e = existing[t.videoId];
            if (!e) { ts.put(t); stats.added++; }
            else if ((t.metaFetchedAt || 0) > (e.metaFetchedAt || 0)) { ts.put(t); stats.updated++; }
            else { stats.unchanged++; }
          });
        };
        return finished.then(function () { return stats; });
      } catch (err) {
        /* 途中で例外が出たら、トランザクションを中断して何も変えない */
        try { tx.abort(); } catch (ignore) { /* すでに終了 */ }
        return finished.then(function () { throw err; }, function () { throw err; });
      }
    });
  }

  self.DB = {
    getAllTracks: getAllTracks,
    getSetting: getSetting,
    setSetting: setSetting,
    putTracks: putTracks,
    deleteTrack: deleteTrack,
    clearTracks: clearTracks,
    applyBackup: applyBackup
  };
})();
