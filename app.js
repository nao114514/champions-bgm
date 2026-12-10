(function () {
  "use strict";

  var CFG = self.APP_CONFIG;
  function $(s) { return document.querySelector(s); }
  function $all(s) { return Array.prototype.slice.call(document.querySelectorAll(s)); }

  /* ---- 名前とバージョン（表示はすべて textContent） ---- */
  document.title = CFG.APP_NAME;
  $("#appName").textContent = CFG.APP_NAME;
  $("#version").textContent = "v" + CFG.APP_VERSION;
  $("#verInfo").textContent = "v" + CFG.APP_VERSION;

  /* ---- タブ切り替え ---- */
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

  /* ---- 設定の保存（v0.1はlocalStorage。v0.2でIndexedDBへ移行する） ---- */
  function load(k, d) {
    try { var v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; }
  }
  function save(k, v) {
    try { localStorage.setItem(k, v); } catch (e) { /* 保存できなくても動作は続ける */ }
  }

  var mode = load("linkMode", "A");
  if (["A", "B", "C"].indexOf(mode) < 0) mode = "A";
  $all('input[name="lm"]').forEach(function (r) {
    r.checked = r.value === mode;
    r.addEventListener("change", function () {
      if (r.checked) { mode = r.value; save("linkMode", mode); refresh(); }
    });
  });

  /* ---- URL解析と開始位置 ---- */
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

  var MAX_SEC = 86399; // 23:59:59

  function refresh() {
    var raw = $("#url").value;
    var id = parseId(raw);
    var sec = parseSec($("#sec").value);
    var a = $("#openLink");
    var msg = "";

    if (raw.trim() !== "" && !id) {
      msg = "動画のURLまたはIDを認識できません。";
    } else if (isNaN(sec) || sec < 0 || sec > MAX_SEC) {
      msg = "開始位置は0〜86399秒（または 分:秒）で入力してください。";
    }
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
    if (mode === "C") {
      href = "https://youtu.be/" + id + (sec > 0 ? "?t=" + sec : "");
    } else {
      href = "https://www.youtube.com/watch?v=" + id + (sec > 0 ? "&t=" + sec + "s" : "");
    }
    a.href = href;
    if (mode === "B") {
      a.target = "_blank";
      a.rel = "noopener";
    } else {
      a.removeAttribute("target");
      a.removeAttribute("rel");
    }
    a.removeAttribute("aria-disabled");
    a.classList.remove("off");
    $("#preview").textContent = "方式" + mode + "： " + href;
  }
  $("#url").addEventListener("input", refresh);
  $("#sec").addEventListener("input", refresh);
  refresh();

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

    navigator.serviceWorker.register("sw.js").then(function (r) {
      reg = r;
      if (reg.waiting && navigator.serviceWorker.controller) showWaiting();
    }).catch(function () {
      swState.textContent = "登録に失敗";
    });

    navigator.serviceWorker.addEventListener("controllerchange", function () {
      if (applying) { window.location.reload(); }
      else { swState.textContent = "有効"; }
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
      }).then(function () {
        btnUpdate.disabled = false;
      });
    });

    btnApply.addEventListener("click", function () {
      if (!reg || !reg.waiting) return;
      applying = true;
      reg.waiting.postMessage("SKIP_WAITING");
    });
  }
})();
