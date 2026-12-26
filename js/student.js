/* SAMS - Student app (works in any phone browser; can be installed to home screen) */
(function () {
  const S = window.SAMS;
  const { $, $$, esc, toast, modal, rpc, options, pct, pctText, fmtDate, fmtDateTime } = S;
  const app = $("#app");
  const st = { token: localStorage.getItem("sams_st_token"), me: null, tab: "home", scanner: null, lastUnread: null, poll: null };

  // ---------- device identity ----------
  // The phone is recognised by a random ID kept in THREE places (localStorage, cookie, IndexedDB), so that
  // clearing one of them does not make SAMS think it is a new phone. A hardware "fingerprint" (same for every
  // browser on the same phone) lets the admin see that a change request is really the same phone.
  const DID = "sams_device_id";
  const idb = (mode, fn) => new Promise((res) => {
    try {
      const rq = indexedDB.open("sams", 1);
      rq.onupgradeneeded = () => rq.result.createObjectStore("kv");
      rq.onsuccess = () => { try { const tx = rq.result.transaction("kv", mode); const r = fn(tx.objectStore("kv")); tx.oncomplete = () => res(r && r.result); tx.onerror = () => res(null); } catch (e) { res(null); } };
      rq.onerror = () => res(null);
    } catch (e) { res(null); }
  });
  const getCookie = () => (document.cookie.match(/(?:^|; )sams_did=([^;]+)/) || [])[1];
  const setCookie = (v) => { document.cookie = `sams_did=${v}; max-age=315360000; path=/; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`; };
  let didCache = null;
  async function deviceId() {
    if (didCache) return didCache;
    let id = null;
    try { id = localStorage.getItem(DID); } catch (e) { /* */ }
    if (!id) id = getCookie();
    if (!id) id = await idb("readonly", (os) => os.get(DID));
    if (!id) {
      const rnd = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
      id = (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36)) + "-" + rnd;
    }
    try { localStorage.setItem(DID, id); } catch (e) { /* */ }
    setCookie(id);
    await idb("readwrite", (os) => os.put(id, DID));
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* */ }   // ask the browser not to clear SAMS data
    didCache = id;
    return id;
  }
  async function phoneModel() {
    try { if (navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) {
      const h = await navigator.userAgentData.getHighEntropyValues(["model", "platformVersion"]);
      return { model: h.model || "", ver: h.platformVersion || "" };
    } } catch (e) { /* */ }
    return { model: "", ver: "" };
  }
  async function fingerprint() {
    let gpu = "";
    try { const c = document.createElement("canvas").getContext("webgl"); const ext = c && c.getExtension("WEBGL_debug_renderer_info");
      gpu = ext ? c.getParameter(ext.UNMASKED_RENDERER_WEBGL) : (c ? c.getParameter(c.RENDERER) : ""); } catch (e) { /* */ }
    const pm = await phoneModel();
    const parts = [/iPhone|iPad/.test(navigator.userAgent) ? "ios" : /Android/.test(navigator.userAgent) ? "android" : navigator.platform,
      pm.model, Math.min(screen.width, screen.height), Math.max(screen.width, screen.height), devicePixelRatio,
      navigator.hardwareConcurrency || "", navigator.deviceMemory || "", navigator.maxTouchPoints || "", gpu,
      Intl.DateTimeFormat().resolvedOptions().timeZone];
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(parts.join("|")));
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
  }
  // Is this a mobile PHONE? (SAMS refuses tablets and computers.) Phones have a touch screen whose
  // shorter side is below 600 px; tablets (incl. iPads, which may call themselves "Macintosh") are 600 px or more.
  function deviceKind() {
    const ua = navigator.userAgent, touch = (navigator.maxTouchPoints || 0) > 0;
    const short = Math.min(screen.width || 0, screen.height || 0);
    const iPad = /iPad/.test(ua) || (/Macintosh/.test(ua) && touch);
    if (iPad) return "tablet";
    if (!touch) return "computer";
    return short > 0 && short < 600 ? "phone" : "tablet";
  }
  const isPhone = () => deviceKind() === "phone";

  async function deviceLabel() {
    const ua = navigator.userAgent, pm = await phoneModel();
    const os = /Android/.test(ua) ? "Android" + (pm.ver ? " " + pm.ver.split(".")[0] : / Android ([\d.]+)/.test(ua) ? " " + / Android ([\d.]+)/.exec(ua)[1] : "")
      : /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? "iPad" : /iPhone/.test(ua) ? "iPhone" : /Windows/.test(ua) ? "Windows" : /Mac/.test(ua) ? "Mac" : "Other";
    const uaModel = ((/Android [\d.]+; ([^;)]+)/.exec(ua) || [])[1] || "").trim();
    const model = pm.model || (uaModel && uaModel !== "K" ? uaModel : "");
    const br = /EdgA?\//.test(ua) ? "Edge" : /SamsungBrowser/.test(ua) ? "Samsung Internet" : /CriOS|Chrome/.test(ua) ? "Chrome" : /Firefox|FxiOS/.test(ua) ? "Firefox" : /Safari/.test(ua) ? "Safari" : "Browser";
    const inApp = /WhatsApp|Instagram|FBAN|FBAV|FB_IAB|Telegram|Snapchat|Line\/|; wv\)/i.test(ua);
    const where = matchMedia("(display-mode: standalone)").matches || navigator.standalone ? " (app)" : inApp ? " (inside WhatsApp/other app)" : "";
    return `${os}${model ? " · " + model : ""} · ${br}${where} · ${screen.width}x${screen.height}`;
  }

  async function call(name, args) {
    try { return await rpc(name, { p_token: st.token, ...args }); }
    catch (e) { if (/SESSION_EXPIRED/.test(e.message || "")) { logout(true); throw new Error("Please log in again."); } throw e; }
  }

  // ---------- install to home screen ----------
  let installEvt = null;
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; drawInstall(); });
  window.addEventListener("appinstalled", () => { installEvt = null; drawInstall(); toast("SAMS installed – open it from your home screen.", "success", 6000); });
  const UA = navigator.userAgent;
  const isIOS = /iPhone|iPad|iPod/.test(UA) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  // WhatsApp / Instagram / Facebook / Telegram open links in their own mini-browser, which cannot install apps
  const inAppBrowser = /WhatsApp|Instagram|FBAN|FBAV|FB_IAB|Telegram|Snapchat|Line\/|; wv\)/i.test(UA);

  function installHtml() {
    if (isStandalone()) return "";
    const link = location.origin + location.pathname;
    if (inAppBrowser) return `<div class="install-card warn"><b>Open SAMS in ${isIOS ? "Safari" : "Chrome"}</b>
      <p>You opened this link inside WhatsApp (or another app), which cannot install SAMS.</p>
      <p>${isIOS ? "Tap the <b>⋯</b> or <b>Share</b> icon → <b>Open in Safari</b>." : "Tap <b>⋮</b> (top right) → <b>Open in Chrome</b> / <b>Open in browser</b>."}
      Or copy the link and paste it in ${isIOS ? "Safari" : "Chrome"}:</p>
      <div class="copy-row"><input value="${esc(link)}" readonly id="ilink"><button class="btn small" id="icopy">Copy</button></div></div>`;
    if (installEvt) return `<div class="install-card"><b>Install the SAMS app</b><p>Adds a SAMS icon to your home screen – opens like a normal app.</p>
      <button class="btn primary block" id="ibtn">⬇ Install SAMS</button></div>`;
    if (isIOS) return `<div class="install-card"><b>Add SAMS to your Home Screen (iPhone)</b>
      <ol><li>Open this page in <b>Safari</b>.</li><li>Tap the <b>Share</b> button <span class="ios-share">⬆</span> (bottom of the screen).</li>
      <li>Scroll down and tap <b>Add to Home Screen</b> → <b>Add</b>.</li><li>Open SAMS from the new icon and register / log in <b>there</b>.</li></ol></div>`;
    return `<div class="install-card"><b>Add SAMS to your Home Screen</b>
      <p class="small">Opened from WhatsApp? First tap <b>⋮</b> → <b>Open in Chrome</b>.</p>
      <ol><li>Open this page in <b>Chrome</b>.</li><li>Tap <b>⋮</b> (top right).</li><li>Tap <b>Add to Home screen</b> or <b>Install app</b> → <b>Install</b>.</li></ol>
      <p class="small">Samsung Internet: tap <b>☰</b> → <b>Add page to</b> → <b>Home screen</b>.</p></div>`;
  }
  function drawInstall() {
    const box = $("#installBox"); if (!box) return;
    box.innerHTML = installHtml();
    const b = $("#ibtn"); if (b) b.onclick = async () => { installEvt.prompt(); try { await installEvt.userChoice; } catch (e) { /* ignore */ } installEvt = null; drawInstall(); };
    const c = $("#icopy"); if (c) c.onclick = async () => { try { await navigator.clipboard.writeText($("#ilink").value); toast("Link copied – paste it in your browser", "success"); } catch (e) { $("#ilink").select(); } };
  }

  // ---------- boot ----------
  async function boot() {
    S.registerSW();
    if (!S.configured) { app.innerHTML = `<div class="auth-card"><h1>SAMS is not set up yet</h1><p>Ask your teacher for the correct link.</p></div>`; return; }
    if (!st.token) return renderAuth("login");
    try { st.me = await call("student_me"); } catch (e) { if (!st.token) return; toast(S.errMsg(e), "error"); return renderOffline(); }
    st.lastUnread = st.me.unread;
    renderShell();
    refreshDeviceDetails();
    startPolling();
  }

  function renderOffline() {
    app.innerHTML = `<div class="auth-card"><img src="icons/sams-192.png" class="logo" alt=""><h1>No connection</h1>
      <p>SAMS needs internet (mobile data is fine) to mark attendance.</p><button class="btn primary block" id="rt">Try again</button></div>`;
    $("#rt").onclick = boot;
  }

  // Keep the registered phone's model / fingerprint up to date (at most once a day, silently)
  async function refreshDeviceDetails() {
    try {
      if (!st.me || st.me.device !== "active") return;
      const last = Number(localStorage.getItem("sams_dev_refresh") || 0), kind = deviceKind();
      if (Date.now() - last < 20 * 3600 * 1000 && localStorage.getItem("sams_kind_sent") === kind) return;
      await call("student_device_refresh", { p_label: await deviceLabel(), p_fingerprint: await fingerprint(), p_kind: kind });
      localStorage.setItem("sams_dev_refresh", String(Date.now())); localStorage.setItem("sams_kind_sent", kind);
    } catch (e) { /* not important – try again next time */ }
  }

  // ---------- login / registration ----------
  async function renderAuth(mode) {
    const iOS = /iPhone|iPad/.test(navigator.userAgent);
    const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
    let batches = [];
    if (mode === "register") { try { batches = await rpc("public_batches"); } catch (e) { toast(S.errMsg(e), "error"); } }
    app.innerHTML = `<div class="auth-card student">
      <img src="icons/sams-192.png" class="logo" alt="SAMS"><h1>SAMS</h1><p class="muted">Smart Attendance Management System</p>
      <div class="seg"><button class="${mode === "login" ? "on" : ""}" data-m="login">Login</button><button class="${mode === "register" ? "on" : ""}" data-m="register">New registration</button></div>
      <div id="installBox"></div>
      ${iOS && !standalone && !inAppBrowser ? `<div class="note small">iPhone: add SAMS to the Home Screen <b>first</b>, then register / log in from the home-screen icon – and always open SAMS from that icon. Otherwise your phone may be treated as a new device.</div>` : ""}
      ${!iOS && !inAppBrowser ? `<div class="note small">Always open SAMS the <b>same way</b> (the SAMS icon or Chrome). Opening it from WhatsApp or another browser makes your phone look like a new device.</div>` : ""}
      ${!isPhone() ? `<div class="note error small"><b>SAMS works only on your mobile phone.</b> Tablets and computers cannot be registered or used to mark attendance.
        Please open this link on your phone.</div>` : ""}
      ${inAppBrowser ? `<div class="note small"><b>Login and registration are not possible inside WhatsApp / other apps</b>, because your phone would not be recognised later.
        Open this page in ${iOS ? "Safari" : "Chrome"} (see above), then log in there.</div>` : mode === "login" ? `<form id="f">
          <label>Mobile number (as given to the college)<input name="id" type="tel" inputmode="tel" required autocomplete="username" placeholder="10-digit mobile number"></label>
          <label>Password<input name="pw" type="password" required autocomplete="current-password"></label>
          <button class="btn primary block big">Log in</button></form>
          <p class="small muted">Forgot password or changed phone? Meet your teacher – they will reset your registration.</p>`
        : `<form id="f">
          <label>MBBS batch<select name="batch" required>${options(batches, "id", "name", (batches[0] || {}).id, "Select batch")}</select></label>
          <label>Roll number<input name="roll" required></label>
          <label>Mobile number (as in college records)<input name="contact" type="tel" inputmode="tel" required placeholder="10-digit mobile number"></label>
          <label>Create password (min 6)<input name="pw" type="password" minlength="6" required autocomplete="new-password"></label>
          <label>Confirm password<input name="pw2" type="password" minlength="6" required autocomplete="new-password"></label>
          <button class="btn primary block big">Register this phone</button></form>
          <p class="small muted">This phone will be your registered device. Attendance can be marked only from it.</p>`}
    </div>`;
    $$("[data-m]").forEach((b) => (b.onclick = () => renderAuth(b.dataset.m)));
    drawInstall();
    if (!$("#f")) return;
    $("#f").onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const btn = $("button[type=submit],form button", e.target); btn.disabled = true;
      try {
        let r;
        if (mode === "login") {
          r = await rpc("student_login", { p_identifier: f.get("id"), p_password: f.get("pw"), p_device_id: await deviceId(),
            p_device_label: await deviceLabel(), p_fingerprint: await fingerprint(), p_kind: deviceKind() });
          if (!r.ok) throw new Error(r.error);
        } else {
          if (f.get("pw") !== f.get("pw2")) throw new Error("Passwords do not match");
          r = await rpc("student_register", { p_batch_id: Number(f.get("batch")), p_roll_no: f.get("roll"), p_contact: f.get("contact"),
            p_password: f.get("pw"), p_device_id: await deviceId(), p_device_label: await deviceLabel(), p_fingerprint: await fingerprint(), p_kind: deviceKind() });
        }
        st.token = r.token; localStorage.setItem("sams_st_token", r.token);
        if (r.device === "pending") toast(mode === "register"
          ? "Registered, but this phone looks like a phone already registered to another student. Please meet your teacher to get it approved."
          : "This phone/browser is not your registered device. A request was sent to your teacher.", "warn", 9000);
        else toast(`Welcome, ${r.name}`, "success");
        boot();
      } catch (er) { toast(S.errMsg(er), "error", 6000); btn.disabled = false; }
    };
  }

  async function logout(silent) {
    stopScanner(); clearInterval(st.poll);
    if (!silent && st.token) { try { await rpc("student_logout", { p_token: st.token }); } catch (e) { /* ignore */ } }
    st.token = null; st.me = null; localStorage.removeItem("sams_st_token");
    renderAuth("login");
  }

  // ---------- shell ----------
  function renderShell() {
    const me = st.me;
    app.innerHTML = `<div class="m-app">
      <header class="m-head"><img src="icons/sams-192.png" alt=""><div><b>SAMS</b><span>${esc(me.name)} · ${esc(me.roll_no)}</span></div></header>
      ${!isPhone() && !me.allow_nonphone ? `<div class="banner warn">⚠ This is not a mobile phone. Attendance can be marked only from <b>your own mobile phone</b>
        (not a tablet or computer). If your registered device is a tablet, meet your teacher to register your phone.</div>` : ""}
      ${me.device !== "active" ? `<div class="banner warn">⚠ SAMS does not recognise this phone/browser as your registered device${me.device === "pending" ? " – a change request is waiting for approval" : ""}. You can view attendance but cannot mark it.
        <br><small>${me.device_note ? "This phone looks like a phone already registered to another student. Please meet your teacher – each student must use their own phone."
          : "Same phone as before? You probably opened SAMS from WhatsApp, another browser, or (iPhone) Safari instead of the home-screen icon. Next time open SAMS from the place you registered. Your teacher / admin can approve this request."}</small></div>` : ""}
      <section id="view" class="m-view"></section>
      <nav class="m-nav">
        ${[["home", "⌂", "Home"], ["month", "▦", "Monthly"], ["alerts", "🔔", "Alerts"], ["profile", "☺", "Profile"]].map(([id, ic, lb]) =>
          `<button data-t="${id}" class="${st.tab === id ? "on" : ""}"><span>${ic}${id === "alerts" && me.unread ? `<i class="badge">${me.unread}</i>` : ""}</span>${lb}</button>`).join("")}
      </nav></div>`;
    $$("[data-t]").forEach((b) => (b.onclick = () => { st.tab = b.dataset.t; renderShell(); }));
    ({ home: vHome, month: vMonth, alerts: vAlerts, profile: vProfile })[st.tab]();
  }

  // ---------- home ----------
  async function vHome() {
    const v = $("#view");
    v.innerHTML = `<button class="scan-btn" id="scan" ${st.me.device !== "active" || (!isPhone() && !st.me.allow_nonphone) ? "disabled" : ""}><span>⌖</span>Scan QR to mark attendance</button>
      <div id="sum"><p class="muted center">Loading your attendance…</p></div><div id="installBox"></div>`;
    $("#scan").onclick = openScanner;
    drawInstall();
    try {
      const data = await call("student_summary");
      const depts = (data || []).filter((d) => (d.rows || []).length);
      $("#sum").innerHTML = depts.length ? depts.map(deptCard).join("") : `<div class="card"><p class="muted">No attendance recorded yet.</p></div>`;
    } catch (e) { $("#sum").innerHTML = `<p class="muted center">${esc(S.errMsg(e))}</p>`; }
  }

  function deptCard(d) {
    let tp = 0, tt = 0, pp = 0, ptt = 0;
    d.rows.forEach((r) => { if (r.category === "practical") { pp += r.present; ptt += r.total; } else { tp += r.present; tt += r.total; } });
    const th = pct(tp, tt), pr = pct(pp, ptt);
    const ring = (val, thr, label) => val === null ? "" : `<div class="ring ${val < thr ? "bad" : val < thr + 5 ? "warn" : "good"}" style="--p:${val}">
      <b>${val.toFixed(0)}%</b><span>${label}</span><small>need ${thr}%</small></div>`;
    const short = (th !== null && th < d.theory_threshold) || (pr !== null && pr < d.practical_threshold);
    return `<div class="card dept ${short ? "short" : ""}"><h3>${esc(d.department)}</h3>
      <div class="rings">${ring(th, d.theory_threshold, "Theory")}${ring(pr, d.practical_threshold, "Practical")}</div>
      ${short ? `<p class="warn-text">⚠ Attendance shortage – attend all classes to become eligible.</p>` : ""}
      ${d.prior ? `<p class="small muted">Includes attendance before SAMS (${S.fmtDate(d.prior.from)} – ${S.fmtDate(d.prior.upto)}).</p>` : ""}
      <table class="tbl small">${d.rows.map((r) => `<tr><td>${esc(r.label)}</td><td>${r.present}/${r.total}</td><td>${pctText(pct(r.present, r.total))}</td></tr>`).join("")}</table></div>`;
  }

  // ---------- scanner ----------
  async function openScanner() {
    const ov = document.createElement("div");
    ov.className = "scan-overlay";
    ov.innerHTML = `<div class="scan-top"><b>Point camera at the QR on the screen</b><button class="icon-btn light" id="sx">✕</button></div>
      <div class="reader-wrap"><div id="reader"></div><div class="scan-frame"><i></i><i></i><i></i><i></i></div></div>
      <div class="zoom-bar hide" id="zbar">
        <button class="zbtn" data-z="out" aria-label="Zoom out">−</button>
        <input type="range" id="zr" min="1" max="1" step="0.1" value="1" aria-label="Zoom">
        <button class="zbtn" data-z="in" aria-label="Zoom in">+</button>
        <span id="zv">1.0×</span>
      </div>
      <div class="zoom-quick hide" id="zq"></div>
      <p class="scan-tip" id="stip">The whole screen is scanned – the QR does not need to fit inside the corners.<br>Sitting far away? Use <b>zoom</b> (slider or pinch with two fingers).</p>`;
    document.body.appendChild(ov);
    $("#sx").onclick = () => { stopScanner(); ov.remove(); };
    let busy = false;
    try {
      const fmt = window.Html5QrcodeSupportedFormats ? [Html5QrcodeSupportedFormats.QR_CODE] : undefined;
      st.scanner = new Html5Qrcode("reader", { verbose: false, formatsToSupport: fmt,
        experimentalFeatures: { useBarCodeDetectorIfSupported: true } });   // phone's built-in fast QR reader when available
      await st.scanner.start({ facingMode: "environment" }, {
          fps: 15, disableFlip: true,                                      // no qrbox = the WHOLE camera picture is searched
          videoConstraints: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } }  // high resolution = sharper small QR
        },
        async (text) => {
          if (busy) return; busy = true;
          if (navigator.vibrate) navigator.vibrate(40);
          await stopScanner();
          ov.remove();
          submitScan(text);
        }, () => {});
      setupZoom(ov);
    } catch (e) {
      ov.remove(); stopScanner();
      toast("Camera not available. Allow camera permission for this site in browser settings.", "error", 7000);
    }
  }

  // Real CAMERA zoom (sharp) instead of zooming the screen (blurred)
  function setupZoom(ov) {
    let caps = {};
    try { caps = st.scanner.getRunningTrackCapabilities() || {}; } catch (e) { caps = {}; }
    try { st.scanner.applyVideoConstraints({ advanced: [{ focusMode: "continuous" }] }).catch(() => {}); } catch (e) { /* not supported */ }
    if (!caps.zoom || !(caps.zoom.max > (caps.zoom.min || 1))) {
      $("#stip", ov).innerHTML = "The whole screen is scanned – the QR does not need to fit inside the corners.<br>" +
        "This phone does not allow camera zoom here: hold the phone steady, or ask the teacher to show the QR in full screen.";
      return;
    }
    const min = caps.zoom.min || 1, max = Math.min(caps.zoom.max, 10), step = caps.zoom.step || 0.1;
    const zr = $("#zr", ov), zv = $("#zv", ov);
    zr.min = min; zr.max = max; zr.step = step;
    let cur = min, pending = null;
    const apply = (v) => {
      cur = Math.max(min, Math.min(max, Number(v)));
      zr.value = cur; zv.textContent = cur.toFixed(1) + "×";
      localStorage.setItem("sams_zoom", cur);
      clearTimeout(pending);
      pending = setTimeout(() => { try { st.scanner && st.scanner.applyVideoConstraints({ advanced: [{ zoom: cur }] }).catch(() => {}); } catch (e) { /* ignore */ } }, 60);
    };
    $("#zbar", ov).classList.remove("hide");
    const quick = [1, 2, 3, 5].filter((q) => q >= min && q <= max);
    if (max > quick[quick.length - 1]) quick.push(Math.floor(max));
    $("#zq", ov).innerHTML = quick.map((q) => `<button class="zbtn small" data-q="${q}">${q}×</button>`).join("");
    $("#zq", ov).classList.remove("hide");
    $$("[data-q]", ov).forEach((b) => (b.onclick = () => apply(b.dataset.q)));
    zr.oninput = () => apply(zr.value);
    $("[data-z=in]", ov).onclick = () => apply(cur + 0.5);
    $("[data-z=out]", ov).onclick = () => apply(cur - 0.5);
    // pinch with two fingers on the camera picture = camera zoom
    let d0 = 0, z0 = cur;
    const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const wrap = $(".reader-wrap", ov);
    wrap.addEventListener("touchstart", (e) => { if (e.touches.length === 2) { d0 = dist(e.touches); z0 = cur; } }, { passive: true });
    wrap.addEventListener("touchmove", (e) => { if (e.touches.length === 2 && d0) { e.preventDefault(); apply(z0 * dist(e.touches) / d0); } }, { passive: false });
    wrap.addEventListener("touchend", () => { d0 = 0; });
    apply(Number(localStorage.getItem("sams_zoom")) || min);   // remember the student's zoom for next class
  }
  async function stopScanner() {
    if (st.scanner) { try { await st.scanner.stop(); st.scanner.clear(); } catch (e) { /* already stopped */ } st.scanner = null; }
  }

  async function submitScan(text) {
    const res = document.createElement("div");
    res.className = "result-overlay";
    res.innerHTML = `<div class="spinner"></div><p>Marking attendance…</p>`;
    document.body.appendChild(res);
    let r;
    try { r = await call("mark_attendance", { p_qr: text, p_kind: deviceKind() }); } catch (e) { r = { ok: false, message: S.errMsg(e) }; }
    if (navigator.vibrate) navigator.vibrate(r.ok ? 120 : [80, 60, 80]);
    res.className = "result-overlay " + (r.ok ? "ok" : "bad");
    res.innerHTML = `<div class="big-icon">${r.ok ? "✓" : "✕"}</div><h2>${esc(r.message)}</h2>
      ${r.detail ? `<p>${esc(r.detail)}</p>` : ""}${r.time ? `<p class="small">at ${esc(r.time)}</p>` : ""}
      <button class="btn block big light" id="rc">${r.ok ? "Done" : "Try again"}</button>`;
    $("#rc").onclick = () => { res.remove(); if (!r.ok) openScanner(); else { st.tab = "home"; refreshMe().then(renderShell); } };
  }

  // ---------- monthly ----------
  async function vMonth() {
    const v = $("#view");
    const ym = st.month || S.thisMonth();
    v.innerHTML = `<div class="card"><label>Month<input type="month" id="mo" value="${ym}" max="${S.thisMonth()}"></label><div id="ml"><p class="muted">Loading…</p></div></div>`;
    $("#mo").onchange = (e) => { st.month = e.target.value; vMonth(); };
    try {
      const [from, to] = S.monthRange(ym);
      const list = await call("student_attendance", { p_from: from, p_to: to });
      const byType = {};
      list.forEach((x) => { if (x.status === "open") return; const k = x.department + " · " + x.type_label;
        const w = Number(x.weight) || 1;
        byType[k] = byType[k] || { p: 0, t: 0 }; byType[k].t += w; if (x.status === "present") byType[k].p += w; });
      // a 2-hour practical counts as 2 attendances
      const wsum = (a) => a.reduce((n, x) => n + (Number(x.weight) || 1), 0);
      const P = wsum(list.filter((x) => x.status === "present")), T = wsum(list.filter((x) => x.status !== "open"));
      $("#ml").innerHTML = list.length ? `<div class="month-total"><b>${P}/${T}</b> attendances in ${esc(S.monthLabel(ym))} (${pctText(pct(P, T))})</div>
        <table class="tbl small">${Object.entries(byType).map(([k, c]) => `<tr><td>${esc(k)}</td><td>${c.p}/${c.t}</td><td>${pctText(pct(c.p, c.t))}</td></tr>`).join("")}</table>
        <h3>Day-wise</h3><ul class="daylist">${list.map((x) => `<li class="${x.status}"><span class="d">${fmtDate(x.date)}<small>${esc(x.time)}</small></span>
          <span class="c">${esc(x.department)} · ${esc(x.type_label)}${x.weight > 1 ? ` (×${x.weight})` : ""}${x.group ? " · Gr " + esc(x.group) : ""}${x.topic ? `<small>${esc(x.topic)}</small>` : ""}</span>
          <span class="s">${x.status === "present" ? "Present" : x.status === "open" ? "Open" : "Absent"}</span></li>`).join("")}</ul>`
        : `<p class="muted">No classes recorded in this month.</p>`;
    } catch (e) { $("#ml").innerHTML = `<p class="muted">${esc(S.errMsg(e))}</p>`; }
  }

  // ---------- alerts ----------
  async function vAlerts() {
    const v = $("#view");
    const canNotify = "Notification" in window;
    v.innerHTML = `${canNotify && Notification.permission !== "granted" ? `<div class="card"><p class="small">Get a pop-up when your attendance is marked or if you have a shortage.</p>
      <button class="btn block" id="en">Enable notifications</button></div>` : ""}<div id="nl"><p class="muted center">Loading…</p></div>`;
    const en = $("#en"); if (en) en.onclick = async () => { const p = await Notification.requestPermission(); toast(p === "granted" ? "Notifications enabled" : "Permission not given"); vAlerts(); };
    try {
      const list = await call("student_notifications");
      $("#nl").innerHTML = list.length ? list.map((n) => `<div class="notif ${n.kind} ${n.is_read ? "" : "unread"}"><b>${esc(n.title)}</b>
        <p>${esc(n.body || "")}</p><small>${fmtDateTime(n.created_at)}</small></div>`).join("") : `<p class="muted center">No notifications yet.</p>`;
      if (st.me.unread) { await call("student_mark_read"); st.me.unread = 0; st.lastUnread = 0; const b = $(".badge"); if (b) b.remove(); }
    } catch (e) { $("#nl").innerHTML = `<p class="muted center">${esc(S.errMsg(e))}</p>`; }
  }

  // ---------- profile ----------
  function vProfile() {
    const me = st.me;
    $("#view").innerHTML = `<div class="card"><h3>${esc(me.name)}</h3>
      <table class="tbl small"><tr><td>Roll no</td><td>${esc(me.roll_no)}</td></tr><tr><td>Batch</td><td>${esc(me.batch)}</td></tr><tr><td>Practical group</td><td>${esc(me.group || "–")}${(me.dept_groups || []).map((g) => `<br><span class="small">${esc(g.department)}: <b>${esc(g.group)}</b></span>`).join("")}</td></tr>
      <tr><td>Mobile</td><td>${esc(me.mobile || "–")}</td></tr><tr><td>Email</td><td>${esc(me.email || "–")}</td></tr>
      <tr><td>This phone</td><td>${me.device === "active" ? "✓ Registered device" : me.device === "pending" ? "Change request pending" : "Not registered"}</td></tr></table></div>
      <div class="card"><h3>Change password</h3><form id="pf"><label>Current<input type="password" name="o" required></label>
        <label>New (min 6)<input type="password" name="n" minlength="6" required></label><button class="btn block">Update password</button></form></div>
      <div class="card small"><b>Changed your phone?</b> Log in on the new phone – a request goes to your teacher automatically. Meet your teacher to get it approved.</div>
      <button class="btn danger block" id="lo">Log out</button>`;
    $("#pf").onsubmit = async (e) => { e.preventDefault(); const f = new FormData(e.target);
      try { await call("student_change_password", { p_old: f.get("o"), p_new: f.get("n") }); toast("Password changed", "success"); e.target.reset(); }
      catch (er) { toast(S.errMsg(er), "error"); } };
    $("#lo").onclick = () => modal({ title: "Log out?", body: "<p>You will need your password to log in again on this phone.</p>",
      actions: [{ label: "Cancel", kind: "ghost", onClick: (c) => c() }, { label: "Log out", kind: "danger", onClick: (c) => { c(); logout(); } }] });
  }

  // ---------- background refresh + local notifications ----------
  async function refreshMe() {
    try {
      const me = await call("student_me");
      const prev = st.lastUnread;
      st.me = me; st.lastUnread = me.unread;
      if (prev !== null && me.unread > prev) notifyNew();
      const btn = $("[data-t=alerts] span");
      if (btn) btn.innerHTML = "🔔" + (me.unread ? `<i class="badge">${me.unread}</i>` : "");
    } catch (e) { /* offline */ }
  }
  async function notifyNew() {
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    try {
      const list = await call("student_notifications");
      const n = list.find((x) => !x.is_read); if (!n) return;
      const reg = await navigator.serviceWorker.getRegistration();
      const opts = { body: n.body || "", icon: "icons/sams-192.png", badge: "icons/sams-192.png", tag: "sams-" + n.id };
      if (reg) reg.showNotification(n.title, opts); else new Notification(n.title, opts);
    } catch (e) { /* ignore */ }
  }
  function startPolling() {
    clearInterval(st.poll);
    st.poll = setInterval(() => { if (document.visibilityState === "visible") refreshMe(); }, 30000);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && st.token) refreshMe(); });
  }

  boot();
})();
