/* バックアップJSONの作成と検証。
   APIキーは含めない。未知のフィールドは保持する（将来の拡張用）。 */
(function () {
  "use strict";

  var SCHEMA = 1;
  var MAX_CHARS = 5 * 1024 * 1024;
  var MAX_SEC = 86399;
  var KNOWN = ["videoId", "title", "channel", "thumbUrl", "durationSec", "addedAt",
    "favorite", "startSec", "note", "metaFetchedAt", "source", "categories"];
  var BAD_KEYS = ["__proto__", "constructor", "prototype"];

  function str(v, max) { return typeof v === "string" ? v.slice(0, max) : ""; }
  function isInt(n) { return typeof n === "number" && isFinite(n) && Math.floor(n) === n; }
  function isNum(n) { return typeof n === "number" && isFinite(n); }

  // カテゴリ：文字列の配列。空欄・長すぎる名前・重複・制御文字を含むものは除く（数の上限はなし）
  function cleanCats(v) {
    if (!Array.isArray(v)) return [];
    var seen = Object.create(null), out = [];
    v.forEach(function (x) {
      if (typeof x !== "string") return;
      var n = x.trim();
      if (n === "" || n.length > 30 || /[\u0000-\u001f\u007f]/.test(n) || seen[n]) return;
      seen[n] = true;
      out.push(n);
    });
    return out;
  }

  function cleanTrack(o) {
    if (!o || typeof o !== "object" || Array.isArray(o)) return null;
    if (typeof o.videoId !== "string" || !/^[A-Za-z0-9_-]{11}$/.test(o.videoId)) return null;

    var start = o.startSec === undefined ? 0 : o.startSec;
    if (!isInt(start) || start < 0 || start > MAX_SEC) return null;

    var dur = (o.durationSec === undefined || o.durationSec === null) ? null : o.durationSec;
    if (dur !== null && (!isInt(dur) || dur < 0)) return null;
    if (dur !== null && dur > 0 && start > dur - 1) return null;

    var thumb = str(o.thumbUrl, 500);
    if (thumb && thumb.indexOf("https://") !== 0) thumb = "";

    var t = {
      videoId: o.videoId,
      title: str(o.title, 200),
      channel: str(o.channel, 200),
      thumbUrl: thumb,
      durationSec: dur,
      addedAt: isNum(o.addedAt) ? o.addedAt : Date.now(),
      favorite: o.favorite === true,
      startSec: start,
      note: str(o.note, 500),
      metaFetchedAt: isNum(o.metaFetchedAt) ? o.metaFetchedAt : null,
      source: o.source === "search" ? "search" : "url",
      categories: cleanCats(o.categories)
    };
    Object.keys(o).forEach(function (k) {
      if (KNOWN.indexOf(k) < 0 && BAD_KEYS.indexOf(k) < 0) t[k] = o[k];
    });
    return t;
  }

  function parse(text) {
    if (typeof text !== "string" || text.trim() === "") return { error: "内容が空です。" };
    if (text.length > MAX_CHARS) return { error: "ファイルが大きすぎます（5MBまで）。" };

    var d;
    try { d = JSON.parse(text); } catch (e) { return { error: "JSONとして読み取れません。" }; }
    if (!d || typeof d !== "object" || Array.isArray(d)) return { error: "バックアップの形式ではありません。" };
    if (!isInt(d.schemaVersion) || d.schemaVersion < 1) return { error: "バックアップの形式ではありません（schemaVersionがありません）。" };
    if (d.schemaVersion > SCHEMA) return { error: "このアプリより新しい形式のバックアップです。アプリを更新してから試してください。" };
    if (!Array.isArray(d.tracks)) return { error: "バックアップの形式ではありません（tracksがありません）。" };

    var map = Object.create(null);
    var order = [];
    var skipped = 0;
    var dupInFile = 0;
    d.tracks.forEach(function (raw) {
      var t = cleanTrack(raw);
      if (!t) { skipped++; return; }
      var e = map[t.videoId];
      if (!e) { map[t.videoId] = t; order.push(t.videoId); }
      else {
        dupInFile++;
        if ((t.metaFetchedAt || 0) > (e.metaFetchedAt || 0)) map[t.videoId] = t;
      }
    });

    var settings = {};
    if (d.settings && typeof d.settings === "object" && ["A", "B", "C"].indexOf(d.settings.linkMode) >= 0) {
      settings.linkMode = d.settings.linkMode;
    }

    return {
      tracks: order.map(function (k) { return map[k]; }),
      skipped: skipped,
      dupInFile: dupInFile,
      total: d.tracks.length,
      settings: settings
    };
  }

  function build(tracks, settings, appVersion) {
    return JSON.stringify({
      app: "champions-bgm",
      schemaVersion: SCHEMA,
      exportedAt: new Date().toISOString(),
      appVersion: appVersion,
      tracks: tracks,
      settings: { linkMode: settings && settings.linkMode ? settings.linkMode : "A" }
    }, null, 1);
  }

  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function fileName(d) {
    return "champions-bgm-backup-" + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) +
      "-" + pad(d.getHours()) + pad(d.getMinutes()) + ".json";
  }

  self.Backup = { SCHEMA: SCHEMA, parse: parse, build: build, fileName: fileName };
})();
