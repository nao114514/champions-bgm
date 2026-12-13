(function () {
  "use strict";

  var CFG = self.APP_CONFIG;
  function $(s) { return document.querySelector(s); }
  function $all(s) { return Array.prototype.slice.call(document.querySelectorAll(s)); }
  function noop() {}

  /* ---- 名前とバージョン（外部由来の文字列はすべて textContent で表示） ---- */
  document.title = CFG.APP_NAME;
  $("#appName").textContent = CFG.APP_NAME;
  $("#version").textContent = "v" + CFG.APP_VERSION;
  $("#verInfo").textContent = "v" + CFG.APP_VERSION;

  /* ---- タブ ---- */
  var tabs = $all(".tab");
  var panels = $all(".panel");
  function showTab(name) {
    tabs.forEach(function (t) {
      var on = t.getAttribute("data-tab") === name;
      t.classList.toggle("on", on);
      t.setAttribute("aria-current", on ? "page" : "false");
    });
    panels.forEach(function (p) { p.hidden = p.id !== "p-" + name; });
    window.scrollTo(0, 0);
  }
  tabs.forEach(function (t) {
    t.addEventListener("click", function () { showTab(t.getAttribute("data-tab")); });
  });

  /* ---- 再生方式（IndexedDBに保存。v0.1のlocalStorageからは自動で引き継ぐ） ---- */
  var mode = "A";
  function applyMode(m) {
    if (["A", "B", "C"].indexOf(m) < 0) m = "A";
    mode = m;
    $all('input[name="lm"]').forEach(function (r) { r.checked = r.value === m; });
    renderLib();
    updateSearchLink();
    if (sheetTrack) updateSheetLink();
  }
  $all('input[name="lm"]').forEach(function (r) {
    r.addEventListener("change", function () {
      if (!r.checked) return;
      mode = r.value;
      DB.setSetting("linkMode", mode).catch(noop);
      renderLib();
      updateSearchLink();
      if (sheetTrack) updateSheetLink();
    });
  });
  function loadMode() {
    return DB.getSetting("linkMode").then(function (v) {
      if (v) return v;
      var legacy = null;
      try { legacy = localStorage.getItem("linkMode"); } catch (e) { /* 無視 */ }
      if (legacy) {
        DB.setSetting("linkMode", legacy).catch(noop);
        try { localStorage.removeItem("linkMode"); } catch (e) { /* 無視 */ }
      }
      return legacy;
    });
  }

  /* ---- データ表示 ---- */
  var dirty = false;          // このセッションでデータを変えたか（バックアップ後はfalse）
  var lastBackupAt = 0;
  var trackCount = 0;
  var pending = null;         // 検証済みの復元内容
  var fileText = "";
  var dbBroken = false;
  var tracks = [];            // 登録済みの全曲（画面表示用）

  function fmtTime(ms) {
    try { return new Date(ms).toLocaleString("ja-JP"); } catch (e) { return String(ms); }
  }
  function dbFail() {
    dbBroken = true;
    $("#cnt").textContent = "利用できません";
    $("#lastBk").textContent = "-";
    $("#exportMsg").textContent = "この環境ではデータを保存できません。";
  }
  function isBackedUp() {
    return !dirty && lastBackupAt > 0 && (Date.now() - lastBackupAt) < 10 * 60 * 1000;
  }

  function updateGate() {
    var need = trackCount > 0 && !isBackedUp();
    $("#gateRow").hidden = !need;
    if (!need) $("#noBk").checked = false;
    var msg = "";
    if (trackCount === 0) msg = "現在のデータは空です。";
    else if (need) msg = "現在のデータをまだバックアップしていません。先に「バックアップを書き出す」を押すか、下のチェックを入れてください。";
    else msg = "現在のデータはバックアップ済みです。";
    $("#gateMsg").textContent = msg;
    $("#btnRestore").disabled = !(pending && (!need || $("#noBk").checked));
  }

  function refreshData() {
    return Promise.all([DB.getAllTracks(), DB.getSetting("lastBackupAt")]).then(function (r) {
      trackCount = r[0].length;
      lastBackupAt = r[1] || 0;
      $("#cnt").textContent = trackCount + " 件";
      $("#lastBk").textContent = lastBackupAt ? fmtTime(lastBackupAt) : "なし";
      tracks = r[0];
      renderLib();
      checkDup();
      updateGate();
    }).catch(dbFail);
  }

  function initPersist() {
    var el = $("#persist");
    if (!(navigator.storage && navigator.storage.persist)) { el.textContent = "非対応"; return; }
    var already = navigator.storage.persisted ? navigator.storage.persisted() : Promise.resolve(false);
    already.then(function (p) { return p ? true : navigator.storage.persist(); })
      .then(function (ok) { el.textContent = ok ? "保護あり" : "未許可（バックアップを推奨）"; })
      .catch(function () { el.textContent = "確認できません"; });
  }

  /* ---- バックアップの書き出し ---- */
  function markBackedUp(msg) {
    lastBackupAt = Date.now();
    dirty = false;
    DB.setSetting("lastBackupAt", lastBackupAt).catch(noop);
    $("#lastBk").textContent = fmtTime(lastBackupAt);
    $("#exportMsg").textContent = msg;
    updateGate();
  }

  function showText(json) {
    $("#exportText").value = json;
    $("#exportBox").hidden = false;
    $("#exportMsg").textContent = "共有メニューを使えませんでした。下のテキストをコピーして保存してください。";
  }

  $("#btnExport").addEventListener("click", function () {
    if (dbBroken) return;
    $("#exportMsg").textContent = "";
    $("#exportBox").hidden = true;
    DB.getAllTracks().then(function (tracks) {
      var json = Backup.build(tracks, { linkMode: mode }, CFG.APP_VERSION);
      var file = null;
      try { file = new File([json], Backup.fileName(new Date()), { type: "application/json" }); } catch (e) { file = null; }
      var canShare = file && navigator.share && navigator.canShare && navigator.canShare({ files: [file] });
      if (!canShare) { showText(json); return; }
      return navigator.share({ files: [file] }).then(function () {
        markBackedUp("共有メニューから保存しました。");
      }, function (e) {
        if (e && e.name === "AbortError") { $("#exportMsg").textContent = "キャンセルしました。"; return; }
        showText(json);
      });
    }).catch(function () {
      $("#exportMsg").textContent = "書き出せませんでした。";
    });
  });

  $("#btnCopy").addEventListener("click", function () {
    var ta = $("#exportText");
    var done = function () { markBackedUp("コピーしました。メモなどに貼り付けて保存してください。"); };
    var manual = function () {
      ta.focus();
      ta.select();
      $("#exportMsg").textContent = "自動コピーできませんでした。選択された文字を長押ししてコピーしてください。";
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(ta.value).then(done, manual);
    } else {
      manual();
    }
  });

  /* ---- 復元 ---- */
  $("#fileIn").addEventListener("change", function () {
    var f = this.files && this.files[0];
    fileText = "";
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) { $("#rErr").textContent = "ファイルが大きすぎます（5MBまで）。"; return; }
    var reader = new FileReader();
    reader.onload = function () { fileText = String(reader.result || ""); $("#rErr").textContent = ""; };
    reader.onerror = function () { $("#rErr").textContent = "ファイルを読み込めませんでした。"; };
    reader.readAsText(f);
  });

  function hideRestoreBox() {
    pending = null;
    $("#rBox").hidden = true;
    updateGate();
  }
  $("#pasteIn").addEventListener("input", hideRestoreBox);
  $("#fileIn").addEventListener("change", hideRestoreBox);
  $("#noBk").addEventListener("change", updateGate);

  $("#btnCheck").addEventListener("click", function () {
    $("#rMsg").textContent = "";
    $("#rErr").textContent = "";
    hideRestoreBox();
    var text = $("#pasteIn").value.trim() !== "" ? $("#pasteIn").value : fileText;
    var r = Backup.parse(text);
    if (r.error) { $("#rErr").textContent = r.error; return; }
    if (r.tracks.length === 0) {
      $("#rErr").textContent = "復元できるデータがありません（除外 " + r.skipped + " 件）。";
      return;
    }
    DB.getAllTracks().then(function (existing) {
      var keys = Object.create(null);
      existing.forEach(function (t) { keys[t.videoId] = true; });
      var overlap = r.tracks.filter(function (t) { return keys[t.videoId]; }).length;
      pending = r;
      $("#rSummary").textContent = "有効 " + r.tracks.length + " 件（除外 " + r.skipped +
        " 件、ファイル内の重複 " + r.dupInFile + " 件、現在のデータと重複 " + overlap + " 件）";
      $("#rBox").hidden = false;
      updateGate();
    }).catch(function () { $("#rErr").textContent = "現在のデータを読み取れませんでした。"; });
  });

  $("#btnRestore").addEventListener("click", function () {
    if (!pending) return;
    var m = document.querySelector('input[name="rm"]:checked').value;
    if (m === "replace") {
      if (!window.confirm("現在の登録データをすべて消して、バックアップの内容に置き換えます。よろしいですか？")) return;
      if (!window.confirm("本当に置き換えますか？この操作は元に戻せません。")) return;
    }
    var p = pending;
    $("#btnRestore").disabled = true;
    DB.applyBackup(p.tracks, m, p.settings).then(function (st) {
      dirty = true;
      $("#rMsg").textContent = "復元しました（追加 " + st.added + "／更新 " + st.updated + "／変更なし " + st.unchanged + "）。";
      $("#pasteIn").value = "";
      fileText = "";
      $("#fileIn").value = "";
      hideRestoreBox();
      if (m === "replace" && p.settings && p.settings.linkMode) applyMode(p.settings.linkMode);
      return refreshData();
    }).catch(function () {
      $("#rMsg").textContent = "復元に失敗しました。現在のデータは変更されていません。";
      updateGate();
    });
  });

  /* ---- URL解析・開始位置・再生リンク ---- */
  var MAX_SEC = 86399;
  var YT_HOSTS = ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "www.youtu.be"];

  // 戻り値: { id, startSec(null=指定なし) } または null
  function parseUrl(s) {
    s = (s || "").trim();
    if (s === "") return null;
    if (/^[A-Za-z0-9_-]{11}$/.test(s)) return { id: s, startSec: null };
    var u = null;
    try { u = new URL(/^https?:\/\//i.test(s) ? s : "https://" + s); } catch (e) { return null; }
    var host = u.hostname.toLowerCase();
    if (YT_HOSTS.indexOf(host) < 0) return null;
    var id = "";
    var parts = u.pathname.split("/").filter(function (x) { return x !== ""; });
    if (host.indexOf("youtu.be") >= 0) {
      id = parts[0] || "";
    } else if (parts[0] === "watch") {
      id = u.searchParams.get("v") || "";
    } else if (["shorts", "embed", "live", "v"].indexOf(parts[0]) >= 0) {
      id = parts[1] || "";
    }
    if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
    var t = u.searchParams.get("t") || u.searchParams.get("start");
    var st = null;
    if (t) {
      if (/^\d+$/.test(t)) st = parseInt(t, 10);
      else {
        var m = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/i);
        if (m && (m[1] || m[2] || m[3])) st = (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0);
      }
      if (st !== null && (st < 0 || st > MAX_SEC)) st = null;
    }
    return { id: id, startSec: st };
  }

  // 秒数。空欄は0。解釈できなければ NaN
  function parseSec(s) {
    s = (s || "").trim();
    if (s === "") return 0;
    if (/^\d+$/.test(s)) return parseInt(s, 10);
    var m = s.match(/^(\d{1,4}):([0-5]?\d)$/);
    if (m) return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
    return NaN;
  }
  // 範囲チェック。問題なければ空文字、あれば理由
  function secError(sec, duration) {
    if (isNaN(sec)) return "開始位置は秒（例 90）または 分:秒（例 1:30）で入力してください。";
    var max = duration > 0 ? duration - 1 : MAX_SEC;
    if (sec < 0 || sec > max) return "開始位置は0〜" + max + "秒の範囲で入力してください。";
    return "";
  }
  /* 開始位置0秒のときは t=1 を付ける（t=0 だとYouTubeが視聴位置から再生するため。実機で確認済み） */
  function buildLink(id, sec, m) {
    if (m === "C") return "https://youtu.be/" + id + "?t=" + (sec > 0 ? sec : 1);
    return "https://www.youtube.com/watch?v=" + id + "&t=" + (sec > 0 ? sec : 1) + "s";
  }
  function setLinkAttrs(a, id, sec) {
    a.href = buildLink(id, sec, mode);
    if (mode === "B") { a.target = "_blank"; a.rel = "noopener"; }
    else { a.removeAttribute("target"); a.removeAttribute("rel"); }
    a.removeAttribute("aria-disabled");
    a.classList.remove("off");
  }
  function disableLink(a) {
    a.removeAttribute("href");
    a.removeAttribute("target");
    a.removeAttribute("rel");
    a.setAttribute("aria-disabled", "true");
    a.classList.add("off");
  }
  function thumbFor(id) { return "https://i.ytimg.com/vi/" + id + "/mqdefault.jpg"; }
  function fmtSec(n) {
    var h = Math.floor(n / 3600), m = Math.floor((n % 3600) / 60), s = n % 60;
    var p = function (x) { return (x < 10 ? "0" : "") + x; };
    return h > 0 ? h + ":" + p(m) + ":" + p(s) : m + ":" + p(s);
  }

  /* ---- YouTubeで検索（APIは使わず、検索結果のページを開くだけ） ---- */
  function updateSearchLink() {
    var q = $("#searchQ").value.trim().slice(0, 100);
    var a = $("#searchLink");
    if (q === "") { disableLink(a); return; }
    a.href = "https://www.youtube.com/results?search_query=" + encodeURIComponent(q);
    if (mode === "B") { a.target = "_blank"; a.rel = "noopener"; }
    else { a.removeAttribute("target"); a.removeAttribute("rel"); }
    a.removeAttribute("aria-disabled");
    a.classList.remove("off");
  }
  $("#searchQ").addEventListener("input", updateSearchLink);

  /* ---- 登録 ---- */
  var cur = null;          // 入力中のURLの解析結果 { id, startSec }
  var meta = null;         // { title, channel, fetched(bool) }
  var secEdited = false;   // 開始位置を手で触ったか
  var metaToken = 0;
  var urlTimer = null;
  var isDup = false;

  function findTrack(id) {
    for (var i = 0; i < tracks.length; i++) if (tracks[i].videoId === id) return tracks[i];
    return null;
  }

  function updateAddBtn() {
    var sec = parseSec($("#addSec").value);
    var err = cur ? secError(sec, 0) : "";
    $("#addErr").textContent = err;
    $("#btnAdd").disabled = !(cur && !err && !isDup && !dbBroken);
  }

  function checkDup() {
    if (!cur) { isDup = false; updateAddBtn(); return; }
    isDup = !!findTrack(cur.id);
    if (isDup) $("#addMsg").textContent = "登録済みです。";
    else if ($("#addMsg").textContent === "登録済みです。") $("#addMsg").textContent = "";
    updateAddBtn();
  }

  function showPreview() {
    var box = $("#prev");
    if (!cur) { box.hidden = true; return; }
    box.hidden = false;
    $("#prevImg").src = thumbFor(cur.id);
    $("#prevTitle").textContent = meta && meta.title ? meta.title : "（タイトル未取得）";
    $("#prevCh").textContent = meta && meta.channel ? meta.channel : "";
    $("#metaState").textContent = !meta ? "タイトルを取得中…" :
      (meta.fetched ? "自動取得：成功" : "自動取得：失敗（タイトルは登録後に編集できます）");
  }

  function fetchMeta(id) {
    var token = ++metaToken;
    meta = null;
    showPreview();
    var ctl = null, timer = null;
    try { ctl = new AbortController(); timer = setTimeout(function () { ctl.abort(); }, 6000); } catch (e) { ctl = null; }
    var url = "https://www.youtube.com/oembed?format=json&url=" +
      encodeURIComponent("https://www.youtube.com/watch?v=" + id);
    var p;
    try { p = fetch(url, ctl ? { signal: ctl.signal } : {}); } catch (e) { p = Promise.reject(e); }
    p.then(function (res) {
      if (!res.ok) throw new Error("http");
      return res.json();
    }).then(function (j) {
      if (timer) clearTimeout(timer);
      if (token !== metaToken) return;
      var title = typeof j.title === "string" ? j.title.slice(0, 200) : "";
      var ch = typeof j.author_name === "string" ? j.author_name.slice(0, 200) : "";
      meta = { title: title, channel: ch, fetched: !!title };
      showPreview();
    }).catch(function () {
      if (timer) clearTimeout(timer);
      if (token !== metaToken) return;
      meta = { title: "", channel: "", fetched: false };
      showPreview();
    });
  }

  function onUrlChange() {
    var raw = $("#addUrl").value;
    $("#addMsg").textContent = "";
    $("#btnGoLib").hidden = true;
    var r = parseUrl(raw);
    if (!r) {
      cur = null; meta = null; metaToken++;
      isDup = false;
      showPreview();
      $("#addErr").textContent = raw.trim() === "" ? "" : "YouTubeの動画URLを認識できません。";
      $("#btnAdd").disabled = true;
      return;
    }
    $("#addErr").textContent = "";
    var changed = !cur || cur.id !== r.id;
    cur = r;
    if (!secEdited) $("#addSec").value = r.startSec !== null ? String(r.startSec) : "0";
    if (changed) fetchMeta(r.id);
    checkDup();
  }

  $("#addUrl").addEventListener("input", function () {
    if (urlTimer) clearTimeout(urlTimer);
    urlTimer = setTimeout(onUrlChange, 250);
  });
  $("#addSec").addEventListener("input", function () { secEdited = true; updateAddBtn(); });

  $("#btnPaste").addEventListener("click", function () {
    if (!(navigator.clipboard && navigator.clipboard.readText)) {
      $("#addMsg").textContent = "貼り付けできませんでした。入力欄を長押しして貼り付けてください。";
      return;
    }
    navigator.clipboard.readText().then(function (t) {
      $("#addUrl").value = (t || "").trim();
      if (urlTimer) clearTimeout(urlTimer);
      onUrlChange();
    }, function () {
      $("#addMsg").textContent = "貼り付けできませんでした。入力欄を長押しして貼り付けてください。";
    });
  });

  $("#btnAdd").addEventListener("click", function () {
    if (!cur || isDup) return;
    var sec = parseSec($("#addSec").value);
    if (secError(sec, 0)) return;
    var fetched = !!(meta && meta.fetched);
    var rec = {
      videoId: cur.id,
      title: fetched ? meta.title : "",
      channel: meta && meta.channel ? meta.channel : "",
      thumbUrl: thumbFor(cur.id),
      durationSec: null,
      addedAt: Date.now(),
      favorite: false,
      startSec: sec,
      note: "",
      metaFetchedAt: fetched ? Date.now() : null,
      source: "url",
      categories: []
    };
    $("#btnAdd").disabled = true;
    DB.putTracks([rec]).then(function () {
      dirty = true;
      return refreshData();
    }).then(function () {
      $("#addMsg").textContent = "登録しました。";
      $("#btnGoLib").hidden = false;
      $("#addUrl").value = "";
      $("#addSec").value = "0";
      secEdited = false;
      cur = null; meta = null; metaToken++; isDup = false;
      showPreview();
      $("#btnAdd").disabled = true;
    }).catch(function () {
      $("#addMsg").textContent = "登録できませんでした。";
      updateAddBtn();
    });
  });
  $("#btnGoLib").addEventListener("click", function () { showTab("lib"); });

  /* ---- ライブラリ ---- */
  var query = "";
  var favOnly = false;
  var catFilter = "";

  /* ---- カテゴリ（曲の categories に名前で持つ。一覧は曲から集計する） ---- */
  var CAT_MAX_LEN = 30;
  function catsOf(t) { return Array.isArray(t.categories) ? t.categories : []; }
  function allCats() {
    var counts = Object.create(null);
    tracks.forEach(function (t) { catsOf(t).forEach(function (c) { counts[c] = (counts[c] || 0) + 1; }); });
    return Object.keys(counts).sort(function (a, b) { return a < b ? -1 : a > b ? 1 : 0; })
      .map(function (n) { return { name: n, count: counts[n] }; });
  }
  function cleanCatName(s) {
    s = (s || "").trim();
    if (s === "" || s.length > CAT_MAX_LEN || /[\u0000-\u001f\u007f]/.test(s)) return "";
    return s;
  }

  function renderCatBar() {
    var bar = $("#catBar");
    clearEl(bar);
    var cats = allCats();
    if (catFilter && !cats.some(function (c) { return c.name === catFilter; })) catFilter = "";
    bar.hidden = cats.length === 0;
    if (cats.length === 0) return;
    function chip(label, value) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "chip" + (catFilter === value ? " on" : "");
      b.setAttribute("aria-pressed", catFilter === value ? "true" : "false");
      b.textContent = label;
      b.addEventListener("click", function () { catFilter = value; renderLib(); });
      bar.appendChild(b);
    }
    chip("すべて", "");
    cats.forEach(function (c) { chip(c.name, c.name); });
  }

  function renderCatMgr() {
    var ul = $("#catMgr");
    clearEl(ul);
    var cats = allCats();
    $("#catNone").hidden = cats.length > 0;
    cats.forEach(function (c) {
      var li = document.createElement("li");
      li.className = "catrow";
      var inp = document.createElement("input");
      inp.type = "text";
      inp.value = c.name;
      inp.maxLength = CAT_MAX_LEN;
      inp.setAttribute("aria-label", "カテゴリ名");
      var cnt = document.createElement("span");
      cnt.className = "sub";
      cnt.textContent = c.count + "曲";
      var ren = document.createElement("button");
      ren.type = "button";
      ren.className = "sec";
      ren.textContent = "名前を変更";
      ren.addEventListener("click", function () { renameCat(c.name, inp.value); });
      var del = document.createElement("button");
      del.type = "button";
      del.className = "danger";
      del.textContent = "削除";
      del.addEventListener("click", function () { deleteCat(c.name); });
      li.appendChild(inp);
      li.appendChild(cnt);
      li.appendChild(ren);
      li.appendChild(del);
      ul.appendChild(li);
    });
  }

  function changeCats(fn) {
    var changed = [];
    tracks.forEach(function (t) {
      var before = catsOf(t);
      var after = fn(before.slice());
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        var rec = {};
        Object.keys(t).forEach(function (k) { rec[k] = t[k]; });
        rec.categories = after;
        changed.push(rec);
      }
    });
    if (changed.length === 0) return Promise.resolve(0);
    return DB.putTracks(changed).then(function () { dirty = true; return refreshData(); }).then(function () { return changed.length; });
  }
  function uniq(list) {
    var seen = Object.create(null);
    return list.filter(function (x) { if (seen[x]) return false; seen[x] = true; return true; });
  }
  function renameCat(oldName, raw) {
    var nn = cleanCatName(raw);
    var msg = $("#catMsg");
    if (nn === "") { msg.textContent = "名前は1〜" + CAT_MAX_LEN + "文字で入力してください。"; return; }
    if (nn === oldName) { msg.textContent = "名前が変わっていません。"; return; }
    var merge = allCats().some(function (c) { return c.name === nn; });
    changeCats(function (list) {
      return uniq(list.map(function (c) { return c === oldName ? nn : c; }));
    }).then(function () {
      if (catFilter === oldName) catFilter = nn;
      renderLib();
      msg.textContent = merge ? "「" + nn + "」と統合しました。" : "名前を変更しました。";
    }).catch(function () { msg.textContent = "変更できませんでした。"; });
  }
  function deleteCat(name) {
    if (!window.confirm("カテゴリ「" + name + "」を削除します。曲は消えません。よろしいですか？")) return;
    changeCats(function (list) { return list.filter(function (c) { return c !== name; }); }).then(function () {
      if (catFilter === name) catFilter = "";
      renderLib();
      $("#catMsg").textContent = "カテゴリを削除しました。";
    }).catch(function () { $("#catMsg").textContent = "削除できませんでした。"; });
  }

  function matches(t) {
    if (favOnly && !t.favorite) return false;
    if (catFilter && catsOf(t).indexOf(catFilter) < 0) return false;
    if (query === "") return true;
    var hay = ((t.title || "") + " " + (t.channel || "")).toLowerCase();
    return hay.indexOf(query) >= 0;
  }

  function renderLib() {
    var ul = $("#libList");
    while (ul.firstChild) ul.removeChild(ul.firstChild);
    var all = tracks.slice().sort(function (a, b) { return b.addedAt - a.addedAt; });
    var list = all.filter(matches);
    $("#libEmpty").hidden = all.length > 0;
    $("#libNone").hidden = !(all.length > 0 && list.length === 0);
    $("#libCount").textContent = all.length > 0 ?
      (list.length === all.length ? all.length + "件" : list.length + " / " + all.length + "件") : "";
    list.forEach(function (t) { ul.appendChild(buildRow(t)); });
    renderCatBar();
    renderCatMgr();
    renderHome(all);
  }

  /* 一覧の1行（ライブラリとホームで共通） */
  function buildRow(t) {
    var li = document.createElement("li");
    li.className = "row";
    var img = document.createElement("img");
    img.className = "thumb";
    img.alt = "";
    img.loading = "lazy";
    img.src = thumbFor(t.videoId);
    li.appendChild(img);

    var main = document.createElement("button");
    main.type = "button";
    main.className = "rowmain";
    var tt = document.createElement("span");
    tt.className = "rt";
    tt.textContent = (t.favorite ? "★ " : "") + (t.title || "（タイトル未取得）");
    var cc = document.createElement("span");
    cc.className = "rc";
    cc.textContent = (t.channel ? t.channel + "／" : "") + "開始 " + fmtSec(t.startSec || 0);
    main.appendChild(tt);
    main.appendChild(cc);
    main.addEventListener("click", function () { openSheet(t.videoId); });
    li.appendChild(main);

    var a = document.createElement("a");
    a.className = "btn play";
    a.setAttribute("aria-label", "再生（YouTubeで開く）");
    a.textContent = "▶";
    setLinkAttrs(a, t.videoId, t.startSec || 0);
    li.appendChild(a);
    return li;
  }

  /* ---- ホーム ---- */
  var HOME_RECENT = 3;
  var HOME_FAV_FIRST = 5;
  var HOME_FAV_MAX = 20;
  var favExpanded = false;

  function clearEl(el) { while (el.firstChild) el.removeChild(el.firstChild); }

  // all = 登録の新しい順の全曲
  function renderHome(all) {
    var favs = all.filter(function (t) { return t.favorite; });
    var has = all.length > 0;
    $("#homeEmpty").hidden = has;
    $("#homeStats").hidden = !has;
    $("#homeRecent").hidden = !has;
    $("#homeFav").hidden = favs.length === 0;
    $("#hmCount").textContent = all.length + " 曲";
    $("#hmFavCount").textContent = favs.length + " 曲";

    var rl = $("#hmRecent");
    clearEl(rl);
    all.slice(0, HOME_RECENT).forEach(function (t) { rl.appendChild(buildRow(t)); });

    var fl = $("#hmFav");
    clearEl(fl);
    var shownMax = Math.min(favs.length, HOME_FAV_MAX);
    var limit = favExpanded ? shownMax : Math.min(shownMax, HOME_FAV_FIRST);
    favs.slice(0, limit).forEach(function (t) { fl.appendChild(buildRow(t)); });
    $("#hmFavNote").textContent = favs.length > 0 ? "（" + limit + " / " + favs.length + "曲を表示）" : "";

    var more = $("#hmMore");
    if (!favExpanded && shownMax > HOME_FAV_FIRST) {
      more.hidden = false;
      more.textContent = "もっと見る（残り" + (shownMax - HOME_FAV_FIRST) + "曲）";
    } else if (favExpanded && shownMax > HOME_FAV_FIRST) {
      more.hidden = false;
      more.textContent = "閉じる";
    } else {
      more.hidden = true;
    }
    $("#hmLib").hidden = favs.length <= HOME_FAV_MAX;
  }

  $("#hmMore").addEventListener("click", function () { favExpanded = !favExpanded; renderLib(); });
  $("#hmLib").addEventListener("click", function () {
    favOnly = true;
    var b = $("#favOnly");
    b.setAttribute("aria-pressed", "true");
    b.classList.add("on");
    renderLib();
    showTab("lib");
  });
  $("#goAdd").addEventListener("click", function () {
    showTab("add");
    $("#addUrl").focus();
  });
  $("#goSearch").addEventListener("click", function () {
    showTab("add");
    $("#searchQ").focus();
  });

  var qTimer = null;
  $("#libQ").addEventListener("input", function () {
    if (qTimer) clearTimeout(qTimer);
    qTimer = setTimeout(function () {
      query = $("#libQ").value.trim().toLowerCase();
      renderLib();
    }, 150);
  });
  $("#favOnly").addEventListener("click", function () {
    favOnly = !favOnly;
    this.setAttribute("aria-pressed", favOnly ? "true" : "false");
    this.classList.toggle("on", favOnly);
    renderLib();
  });

  /* ---- 詳細シート ---- */
  var sheetTrack = null;
  var sheetFav = false;
  var sheetCats = [];

  function renderShCats() {
    var box = $("#shCats");
    clearEl(box);
    var names = uniq(allCats().map(function (c) { return c.name; }).concat(sheetCats));
    names.sort(function (a, b) { return a < b ? -1 : a > b ? 1 : 0; });
    if (names.length === 0) {
      var p = document.createElement("span");
      p.className = "sub";
      p.textContent = "カテゴリはまだありません。下の欄から追加できます。";
      box.appendChild(p);
      return;
    }
    names.forEach(function (n) {
      var on = sheetCats.indexOf(n) >= 0;
      var b = document.createElement("button");
      b.type = "button";
      b.className = "chip" + (on ? " on" : "");
      b.setAttribute("aria-pressed", on ? "true" : "false");
      b.textContent = n;
      b.addEventListener("click", function () {
        var i = sheetCats.indexOf(n);
        if (i >= 0) sheetCats.splice(i, 1); else sheetCats.push(n);
        renderShCats();
      });
      box.appendChild(b);
    });
  }
  $("#shCatAdd").addEventListener("click", function () {
    var nn = cleanCatName($("#shCatNew").value);
    if (nn === "") { $("#shCatErr").textContent = "カテゴリ名は1〜" + CAT_MAX_LEN + "文字で入力してください。"; return; }
    $("#shCatErr").textContent = "";
    if (sheetCats.indexOf(nn) < 0) sheetCats.push(nn);
    $("#shCatNew").value = "";
    renderShCats();
  });

  function showFav() {
    var b = $("#shFav");
    b.textContent = sheetFav ? "★ お気に入り（タップで解除）" : "☆ お気に入りに追加";
    b.setAttribute("aria-pressed", sheetFav ? "true" : "false");
    b.classList.toggle("on", sheetFav);
  }
  $("#shFav").addEventListener("click", function () { sheetFav = !sheetFav; showFav(); });

  function sheetSec() { return parseSec($("#shSec").value); }
  function updateSheetLink() {
    if (!sheetTrack) return;
    var sec = sheetSec();
    var err = secError(sec, sheetTrack.durationSec || 0);
    $("#shErr").textContent = err;
    var a = $("#shPlay");
    if (err) disableLink(a); else setLinkAttrs(a, sheetTrack.videoId, sec);
    $("#shSave").disabled = !!err;
  }
  function openSheet(id) {
    var t = findTrack(id);
    if (!t) return;
    sheetTrack = t;
    sheetFav = !!t.favorite;
    sheetCats = catsOf(t).slice();
    $("#shCatErr").textContent = "";
    $("#shCatNew").value = "";
    renderShCats();
    showFav();
    $("#shTitle").value = t.title || "";
    $("#shCh").value = t.channel || "";
    $("#shSec").value = String(t.startSec || 0);
    $("#sheet").hidden = false;
    updateSheetLink();
  }
  function closeSheet() {
    sheetTrack = null;
    $("#sheet").hidden = true;
  }
  $("#shSec").addEventListener("input", updateSheetLink);
  $all("#sheet [data-step]").forEach(function (b) {
    b.addEventListener("click", function () {
      var cur2 = sheetSec();
      if (isNaN(cur2)) cur2 = sheetTrack ? sheetTrack.startSec || 0 : 0;
      var next = cur2 + parseInt(b.getAttribute("data-step"), 10);
      var max = sheetTrack && sheetTrack.durationSec > 0 ? sheetTrack.durationSec - 1 : MAX_SEC;
      if (next < 0) next = 0;
      if (next > max) next = max;
      $("#shSec").value = String(next);
      updateSheetLink();
    });
  });
  $("#shClose").addEventListener("click", closeSheet);
  $("#sheet").addEventListener("click", function (e) { if (e.target === this) closeSheet(); });
  $("#shSave").addEventListener("click", function () {
    if (!sheetTrack) return;
    var sec = sheetSec();
    if (secError(sec, sheetTrack.durationSec || 0)) return;
    var rec = {};
    Object.keys(sheetTrack).forEach(function (k) { rec[k] = sheetTrack[k]; });
    rec.title = $("#shTitle").value.trim().slice(0, 200);
    rec.channel = $("#shCh").value.trim().slice(0, 200);
    rec.startSec = sec;
    rec.favorite = sheetFav;
    rec.categories = sheetCats.slice();
    DB.putTracks([rec]).then(function () {
      dirty = true;
      closeSheet();
      return refreshData();
    }).catch(function () {
      $("#shErr").textContent = "保存できませんでした。";
    });
  });

  /* ---- 削除と元に戻す ---- */
  var undoRec = null;
  var undoTimer = null;
  function hideUndo() {
    if (undoTimer) { clearTimeout(undoTimer); undoTimer = null; }
    $("#undo").hidden = true;
    undoRec = null;
  }
  function showUndo(rec) {
    hideUndo();
    undoRec = rec;
    $("#undoMsg").textContent = "「" + (rec.title || "（タイトル未取得）").slice(0, 20) + "」を削除しました。";
    $("#undo").hidden = false;
    undoTimer = setTimeout(hideUndo, 10000);
  }
  $("#shDel").addEventListener("click", function () {
    if (!sheetTrack) return;
    var rec = sheetTrack;
    DB.deleteTrack(rec.videoId).then(function () {
      dirty = true;
      closeSheet();
      showUndo(rec);
      return refreshData();
    }).catch(function () {
      $("#shErr").textContent = "削除できませんでした。";
    });
  });
  $("#btnUndo").addEventListener("click", function () {
    var rec = undoRec;
    if (!rec) return;
    hideUndo();
    DB.putTracks([rec]).then(function () {
      dirty = true;
      return refreshData();
    }).catch(function () {
      $("#addMsg").textContent = "元に戻せませんでした。";
    });
  });

  /* ---- 全削除 ---- */
  $("#btnWipe").addEventListener("click", function () {
    if (!window.confirm("登録データをすべて削除します。よろしいですか？")) return;
    DB.clearTracks().then(function () { dirty = true; hideUndo(); return refreshData(); }).catch(dbFail);
  });

  /* ---- 表示モード ---- */
  var standalone = window.navigator.standalone === true ||
    (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);
  $("#dispMode").textContent = standalone ? "ホーム画面アプリ" : "Safari（ブラウザ）";

  /* ---- Service Worker と更新 ---- */
  var swState = $("#swState");
  var updState = $("#updState");
  var btnUpdate = $("#btnUpdate");
  var btnApply = $("#btnApply");
  var reg = null;
  var applying = false;

  function showWaiting() {
    updState.textContent = "新しい版があります。";
    btnApply.hidden = false;
  }
  function waitInstalled(worker) {
    return new Promise(function (resolve) {
      if (worker.state === "installed" || worker.state === "activated") { resolve(); return; }
      worker.addEventListener("statechange", function () {
        if (worker.state === "installed" || worker.state === "redundant") resolve();
      });
    });
  }

  if (!("serviceWorker" in navigator)) {
    swState.textContent = "非対応";
    btnUpdate.disabled = true;
    updState.textContent = "この環境では更新確認を使えません。";
  } else {
    swState.textContent = navigator.serviceWorker.controller ? "有効" : "準備中（一度閉じて開き直すと有効）";
    navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then(function (r) {
      reg = r;
      if (reg.waiting && navigator.serviceWorker.controller) showWaiting();
    }).catch(function () { swState.textContent = "登録に失敗"; });

    navigator.serviceWorker.addEventListener("controllerchange", function () {
      if (applying) window.location.reload();
      else swState.textContent = "有効";
    });

    btnUpdate.addEventListener("click", function () {
      if (!reg) { updState.textContent = "準備中です。少し待ってからもう一度押してください。"; return; }
      btnUpdate.disabled = true;
      updState.textContent = "確認しています…";
      reg.update().then(function () {
        if (reg.installing) return waitInstalled(reg.installing);
      }).then(function () {
        if (reg.waiting) showWaiting();
        else updState.textContent = "最新です（v" + CFG.APP_VERSION + "）。";
      }).catch(function () {
        updState.textContent = "確認できませんでした。通信状況を確認してください。";
      }).then(function () { btnUpdate.disabled = false; });
    });

    btnApply.addEventListener("click", function () {
      if (!reg || !reg.waiting) return;
      applying = true;
      reg.waiting.postMessage("SKIP_WAITING");
    });
  }

  /* ---- 起動 ---- */
  loadMode().then(applyMode).catch(function () { applyMode("A"); dbFail(); });
  refreshData();
  initPersist();
})();
