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
    refresh();
  }
  $all('input[name="lm"]').forEach(function (r) {
    r.addEventListener("change", function () {
      if (!r.checked) return;
      mode = r.value;
      DB.setSetting("linkMode", mode).catch(noop);
      refresh();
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

  /* ---- URL解析と開始位置（v0.1の動作確認用） ---- */
  function parseId(s) {
    s = (s || "").trim();
    var m = s.match(/(?:[?&]v=|youtu\.be\/|\/embed\/|\/shorts\/|\/live\/)([A-Za-z0-9_-]{11})/);
    if (m) return m[1];
    return /^[A-Za-z0-9_-]{11}$/.test(s) ? s : "";
  }
  function parseSec(s) {
    s = (s || "").trim();
    if (s === "") return 0;
    if (/^\d+$/.test(s)) return parseInt(s, 10);
    var m = s.match(/^(\d{1,4}):([0-5]?\d)$/);
    if (m) return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
    return NaN;
  }
  var MAX_SEC = 86399;

  function refresh() {
    var raw = $("#url").value;
    var id = parseId(raw);
    var sec = parseSec($("#sec").value);
    var a = $("#openLink");
    var msg = "";
    if (raw.trim() !== "" && !id) msg = "動画のURLまたはIDを認識できません。";
    else if (isNaN(sec) || sec < 0 || sec > MAX_SEC) msg = "開始位置は0〜86399秒（または 分:秒）で入力してください。";
    $("#err").textContent = msg;

    if (!id || msg) {
      a.removeAttribute("href");
      a.removeAttribute("target");
      a.setAttribute("aria-disabled", "true");
      a.classList.add("off");
      $("#preview").textContent = "";
      return;
    }
    var href;
    if (mode === "C") href = "https://youtu.be/" + id + (sec > 0 ? "?t=" + sec : "");
    else href = "https://www.youtube.com/watch?v=" + id + (sec > 0 ? "&t=" + sec + "s" : "");
    a.href = href;
    if (mode === "B") { a.target = "_blank"; a.rel = "noopener"; }
    else { a.removeAttribute("target"); a.removeAttribute("rel"); }
    a.removeAttribute("aria-disabled");
    a.classList.remove("off");
    $("#preview").textContent = "方式" + mode + "： " + href;
  }
  $("#url").addEventListener("input", refresh);
  $("#sec").addEventListener("input", refresh);
  refresh();

  /* ---- データ表示 ---- */
  var dirty = false;          // このセッションでデータを変えたか（バックアップ後はfalse）
  var lastBackupAt = 0;
  var trackCount = 0;
  var pending = null;         // 検証済みの復元内容
  var fileText = "";
  var dbBroken = false;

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

  function renderDev(list) {
    var ul = $("#devList");
    while (ul.firstChild) ul.removeChild(ul.firstChild);
    list.slice().sort(function (a, b) { return a.addedAt - b.addedAt; }).forEach(function (t) {
      var li = document.createElement("li");
      li.textContent = (t.title || "（無題）") + "／開始" + t.startSec + "秒／" +
        (t.favorite ? "★" : "－") + "／" + t.videoId;
      ul.appendChild(li);
    });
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
      renderDev(r[0]);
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

  /* ---- 開発用（v0.2のみ） ---- */
  $("#btnSeed").addEventListener("click", function () {
    var now = Date.now();
    var starts = [0, 30, 45, 60, 90];
    var list = [];
    for (var i = 1; i <= 5; i++) {
      list.push({
        videoId: "TESTVID000" + i,
        title: "テスト曲" + i,
        channel: "テストチャンネル",
        thumbUrl: "",
        durationSec: 240,
        addedAt: now + i,
        favorite: i === 1 || i === 3,
        startSec: starts[i - 1],
        note: "",
        metaFetchedAt: null,
        source: "url"
      });
    }
    DB.putTracks(list).then(function () { dirty = true; return refreshData(); }).catch(dbFail);
  });

  $("#btnWipe").addEventListener("click", function () {
    if (!window.confirm("登録データをすべて削除します。よろしいですか？")) return;
    DB.clearTracks().then(function () { dirty = true; return refreshData(); }).catch(dbFail);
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
