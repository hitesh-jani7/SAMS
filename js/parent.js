/* SAMS - Parent app: view your child's attendance and get alerts */
(function () {
  const S = window.SAMS;
  const { $, $$, esc, toast, modal, rpc, options, pct, pctText, fmtDate, fmtDateTime } = S;
  const app = $("#app");
  const st = { token: localStorage.getItem("sams_parent_token"), me: null, child: Number(localStorage.getItem("sams_parent_child")) || null,
    tab: "overview", month: null, period: "month", lastUnread: null, poll: null };

  async function call(name, args) {
    try { return await rpc(name, { p_token: st.token, ...args }); }
    catch (e) { if (/SESSION_EXPIRED/.test(e.message || "")) { logout(true); throw new Error("Please log in again."); } throw e; }
  }

  // ---------- install to home screen ----------
  let installEvt = null;
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; drawInstall(); });
  const UA = navigator.userAgent;
  const isIOS = /iPhone|iPad|iPod/.test(UA) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const inAppBrowser = /WhatsApp|Instagram|FBAN|FBAV|FB_IAB|Telegram|Snapchat|Line\/|; wv\)/i.test(UA);
  function drawInstall() {
    const box = $("#installBox"); if (!box) return;
    if (isStandalone()) { box.innerHTML = ""; return; }
    const link = location.origin + location.pathname;
    if (inAppBrowser) box.innerHTML = `<div class="install-card warn"><b>Open in ${isIOS ? "Safari" : "Chrome"}</b>
      <p>This link is open inside WhatsApp (or another app), which cannot install SAMS.
      ${isIOS ? "Tap <b>⋯</b> / <b>Share</b> → <b>Open in Safari</b>." : "Tap <b>⋮</b> → <b>Open in Chrome</b>."}</p>
      <div class="copy-row"><input value="${esc(link)}" readonly id="ilink"><button class="btn small" id="icopy">Copy</button></div></div>`;
    else if (installEvt) box.innerHTML = `<div class="install-card"><b>Install SAMS Parent</b><p>Adds an icon to your home screen.</p>
      <button class="btn primary block" id="ibtn">⬇ Install</button></div>`;
    else if (isIOS) box.innerHTML = `<div class="install-card"><b>Add to Home Screen (iPhone)</b>
      <ol><li>Open this page in <b>Safari</b>.</li><li>Tap <b>Share</b> <span class="ios-share">⬆</span> → <b>Add to Home Screen</b> → <b>Add</b>.</li></ol></div>`;
    else box.innerHTML = `<div class="install-card"><b>Add to Home Screen</b>
      <ol><li>Open this page in <b>Chrome</b>.</li><li>Tap <b>⋮</b> → <b>Add to Home screen</b> / <b>Install app</b>.</li></ol></div>`;
    const b = $("#ibtn"); if (b) b.onclick = async () => { installEvt.prompt(); try { await installEvt.userChoice; } catch (e) { /* */ } installEvt = null; drawInstall(); };
    const c = $("#icopy"); if (c) c.onclick = async () => { try { await navigator.clipboard.writeText($("#ilink").value); toast("Link copied", "success"); } catch (e) { $("#ilink").select(); } };
  }

  // ---------- boot ----------
  async function boot() {
    S.registerSW();
    if (!S.configured) { app.innerHTML = `<div class="auth-card"><h1>SAMS is not set up yet</h1></div>`; return; }
    if (!st.token) return renderAuth("login");
    try { st.me = await call("parent_me"); } catch (e) {
      if (!st.token) return;
      app.innerHTML = `<div class="auth-card"><h1>No connection</h1><p>${esc(S.errMsg(e))}</p><button class="btn primary block" id="rt">Try again</button></div>`;
      $("#rt").onclick = boot; return;
    }
    if (!st.me.children.some((c) => c.id === st.child)) st.child = (st.me.children[0] || {}).id || null;
    st.lastUnread = st.me.unread;
    renderShell(); startPolling();
  }

  async function renderAuth(mode) {
    let batches = [];
    if (mode === "register") { try { batches = await rpc("public_batches"); } catch (e) { toast(S.errMsg(e), "error"); } }
    app.innerHTML = `<div class="auth-card student">
      <img src="icons/sams-192.png" class="logo" alt="SAMS"><h1>SAMS Parent</h1>
      <p class="muted">See your ward's attendance</p>
      <div class="seg"><button class="${mode === "login" ? "on" : ""}" data-m="login">Login</button><button class="${mode === "register" ? "on" : ""}" data-m="register">New registration</button></div>
      <div id="installBox"></div>
      ${mode === "login" ? `<form id="f">
          <label>Your mobile number or email<input name="id" required autocomplete="username"></label>
          <label>Password<input name="pw" type="password" required autocomplete="current-password"></label>
          <button class="btn primary block big">Log in</button></form>
          <p class="small muted">Forgot your password? Contact the college office – they can reset your parent login.</p>`
        : `<form id="f">
          <label>Your name<input name="name" required></label>
          <label>Your mobile number or email (as given to the college)<input name="contact" required></label>
          <label>Your ward's MBBS batch<select name="batch" required>${options(batches, "id", "name", (batches[0] || {}).id, "Select batch")}</select></label>
          <label>Your ward's roll number<input name="roll" required></label>
          <label>Create password (min 6)<input name="pw" type="password" minlength="6" required autocomplete="new-password"></label>
          <label>Confirm password<input name="pw2" type="password" minlength="6" required autocomplete="new-password"></label>
          <button class="btn primary block big">Register</button></form>
          <p class="small muted">Registration works only with the parent mobile number / email recorded by the college.
          More than one child in the college? Register with one, then use <b>Add child</b>.</p>`}
    </div>`;
    $$("[data-m]").forEach((b) => (b.onclick = () => renderAuth(b.dataset.m)));
    drawInstall();
    $("#f").onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(e.target), btn = $("button", e.target); btn.disabled = true;
      try {
        let r;
        if (mode === "login") {
          r = await rpc("parent_login", { p_identifier: f.get("id"), p_password: f.get("pw") });
          if (!r.ok) throw new Error(r.error);
        } else {
          if (f.get("pw") !== f.get("pw2")) throw new Error("Passwords do not match");
          r = await rpc("parent_register", { p_batch_id: Number(f.get("batch")), p_roll_no: f.get("roll"), p_contact: f.get("contact"),
            p_name: f.get("name"), p_password: f.get("pw") });
          toast(`Registered. You can now see ${r.child}'s attendance.`, "success", 5000);
        }
        st.token = r.token; localStorage.setItem("sams_parent_token", r.token);
        boot();
      } catch (er) { toast(S.errMsg(er), "error", 7000); btn.disabled = false; }
    };
  }

  async function logout(silent) {
    clearInterval(st.poll);
    if (!silent && st.token) { try { await rpc("parent_logout", { p_token: st.token }); } catch (e) { /* */ } }
    st.token = null; st.me = null; localStorage.removeItem("sams_parent_token");
    renderAuth("login");
  }

  const child = () => (st.me.children || []).find((c) => c.id === st.child);

  // ---------- shell ----------
  function renderShell() {
    const me = st.me, c = child();
    app.innerHTML = `<div class="m-app">
      <header class="m-head"><img src="icons/sams-192.png" alt=""><div><b>SAMS Parent</b><span>${esc(me.name || me.mobile || me.email || "")}</span></div></header>
      ${me.children.length > 1 ? `<div class="child-bar">${me.children.map((k) =>
        `<button class="chip ${k.id === st.child ? "on" : ""}" data-child="${k.id}">${esc(k.name)}</button>`).join("")}</div>` : ""}
      ${c ? `<div class="child-head"><b>${esc(c.name)}</b><span>Roll ${esc(c.roll_no)} · ${esc(c.batch)}</span></div>` : ""}
      <section id="view" class="m-view"></section>
      <nav class="m-nav">
        ${[["overview", "◉", "Overview"], ["daily", "▦", "Daily"], ["alerts", "🔔", "Alerts"], ["profile", "☺", "Profile"]].map(([id, ic, lb]) =>
          `<button data-t="${id}" class="${st.tab === id ? "on" : ""}"><span>${ic}${id === "alerts" && me.unread ? `<i class="badge">${me.unread}</i>` : ""}</span>${lb}</button>`).join("")}
      </nav></div>`;
    $$("[data-t]").forEach((b) => (b.onclick = () => { st.tab = b.dataset.t; renderShell(); }));
    $$("[data-child]").forEach((b) => (b.onclick = () => { st.child = Number(b.dataset.child); localStorage.setItem("sams_parent_child", st.child); renderShell(); }));
    if (!c && st.tab !== "profile") {
      $("#view").innerHTML = `<div class="card"><p>No student is linked to your account. Use <b>Profile → Add child</b>.</p></div>`;
      return;
    }
    ({ overview: vOverview, daily: vDaily, alerts: vAlerts, profile: vProfile })[st.tab]();
  }

  // ---------- overview ----------
  async function vOverview() {
    const v = $("#view");
    const ym = st.month || S.thisMonth();
    v.innerHTML = `<div class="seg"><button class="${st.period === "month" ? "on" : ""}" data-p="month">This month</button>
        <button class="${st.period === "all" ? "on" : ""}" data-p="all">Whole term</button></div>
      ${st.period === "month" ? `<label>Month<input type="month" id="mo" value="${ym}" max="${S.thisMonth()}"></label>` : ""}
      <div id="sum"><p class="muted center">Loading…</p></div>`;
    $$("[data-p]", v).forEach((b) => (b.onclick = () => { st.period = b.dataset.p; vOverview(); }));
    const mo = $("#mo"); if (mo) mo.onchange = (e) => { st.month = e.target.value; vOverview(); };
    try {
      const [from, to] = st.period === "month" ? S.monthRange(ym) : [null, null];
      const data = (await call("parent_child_summary", { p_student: st.child, p_from: from, p_to: to })).filter((d) => (d.rows || []).length);
      const alertPct = Number(st.me.alert_pct) || 75;
      $("#sum").innerHTML = data.length ? data.map((d) => deptCard(d, st.period === "month" ? alertPct : null)).join("")
        : `<div class="card"><p class="muted">No classes recorded ${st.period === "month" ? "in " + esc(S.monthLabel(ym)) : "yet"}.</p></div>`;
    } catch (e) { $("#sum").innerHTML = `<p class="muted center">${esc(S.errMsg(e))}</p>`; }
  }

  function deptCard(d, monthLimit) {
    let tp = 0, tt = 0, pp = 0, ptt = 0;
    d.rows.forEach((r) => { if (r.category === "practical") { pp += r.present; ptt += r.total; } else { tp += r.present; tt += r.total; } });
    const th = pct(tp, tt), pr = pct(pp, ptt);
    const tReq = monthLimit ?? d.theory_threshold, pReq = monthLimit ?? d.practical_threshold;
    const ring = (val, thr, label, p, t) => val === null ? "" : `<div class="ring ${val < thr ? "bad" : val < thr + 5 ? "warn" : "good"}" style="--p:${val}">
      <b>${val.toFixed(0)}%</b><span>${label}</span><small>${p}/${t} · need ${thr}%</small></div>`;
    const low = (th !== null && th < tReq) || (pr !== null && pr < pReq);
    return `<div class="card dept ${low ? "short" : ""}"><h3>${esc(d.department)}</h3>
      <div class="rings">${ring(th, tReq, "Theory", tp, tt)}${ring(pr, pReq, "Practical", pp, ptt)}</div>
      ${low ? `<p class="warn-text">⚠ Attendance is below the required level.</p>` : ""}
      ${d.prior ? `<p class="small muted">Includes attendance before SAMS (${S.fmtDate(d.prior.from)} – ${S.fmtDate(d.prior.upto)}).</p>` : ""}
      <table class="tbl small">${d.rows.map((r) => `<tr><td>${esc(r.label)}</td><td>${r.present}/${r.total}</td><td>${pctText(pct(r.present, r.total))}</td></tr>`).join("")}</table></div>`;
  }

  // ---------- daily ----------
  async function vDaily() {
    const v = $("#view");
    const ym = st.month || S.thisMonth();
    v.innerHTML = `<div class="card"><label>Month<input type="month" id="mo" value="${ym}" max="${S.thisMonth()}"></label><div id="dl"><p class="muted">Loading…</p></div></div>`;
    $("#mo").onchange = (e) => { st.month = e.target.value; vDaily(); };
    try {
      const [from, to] = S.monthRange(ym);
      const list = await call("parent_child_attendance", { p_student: st.child, p_from: from, p_to: to });
      if (!list.length) { $("#dl").innerHTML = `<p class="muted">No classes recorded in ${esc(S.monthLabel(ym))}.</p>`; return; }
      const days = {};
      list.forEach((x) => { (days[x.date] = days[x.date] || []).push(x); });
      // a 2-hour practical counts as 2 attendances
      const wsum = (a) => a.reduce((n, x) => n + (Number(x.weight) || 1), 0);
      const done = list.filter((x) => x.status !== "open"), P = wsum(done.filter((x) => x.status === "present")), T = wsum(done);
      $("#dl").innerHTML = `<div class="month-total"><b>${P}/${T}</b> attendances in ${esc(S.monthLabel(ym))} (${pctText(pct(P, T))})</div>` +
        Object.keys(days).sort().reverse().map((dt) => {
          const items = days[dt], p = items.filter((x) => x.status === "present").length, t = items.filter((x) => x.status !== "open").length;
          const cls = t && p === 0 ? "absent" : p === t ? "present" : "partial";
          return `<div class="day-card ${cls}"><div class="day-head"><b>${fmtDate(dt)}</b><span>${t && p === 0 ? "Absent" : `${p}/${t} attended`}</span></div>
            <ul class="daylist">${items.map((x) => `<li class="${x.status}"><span class="d">${esc(x.time)}</span>
              <span class="c">${esc(x.department)} · ${esc(x.type_label)}${x.weight > 1 ? ` (×${x.weight})` : ""}${x.group ? " · Gr " + esc(x.group) : ""}${x.topic ? `<small>${esc(x.topic)}</small>` : ""}</span>
              <span class="s">${x.status === "present" ? "Present" : x.status === "open" ? "Open" : "Absent"}</span></li>`).join("")}</ul></div>`;
        }).join("");
    } catch (e) { $("#dl").innerHTML = `<p class="muted">${esc(S.errMsg(e))}</p>`; }
  }

  // ---------- alerts ----------
  async function vAlerts() {
    const v = $("#view");
    const canNotify = "Notification" in window;
    v.innerHTML = `<p class="small muted">You are alerted when your ward is absent on <b>more than ${esc(st.me.absent_days || 5)} consecutive class days</b>,
      or when monthly Theory or Practical attendance in a subject is <b>below ${esc(st.me.alert_pct || 75)}%</b>.</p>
      ${canNotify && Notification.permission !== "granted" ? `<button class="btn block" id="en">Enable phone notifications</button>` : ""}
      <div id="nl"><p class="muted center">Loading…</p></div>`;
    const en = $("#en"); if (en) en.onclick = async () => { const p = await Notification.requestPermission(); toast(p === "granted" ? "Notifications enabled" : "Permission not given"); vAlerts(); };
    try {
      const list = await call("parent_alerts_list");
      $("#nl").innerHTML = list.length ? list.map((n) => `<div class="notif ${n.kind === "absent_streak" || n.kind === "monthly_low" ? "shortage" : ""} ${n.unread ? "unread" : ""}">
        <b>${esc(n.title)}</b>${st.me.children.length > 1 ? `<span class="tag">${esc(n.child)}</span>` : ""}
        <p>${esc(n.body || "")}</p><small>${fmtDateTime(n.created_at)}</small></div>`).join("") : `<p class="muted center">No alerts. 👍</p>`;
      if (st.me.unread) { await call("parent_mark_read"); st.me.unread = 0; st.lastUnread = 0; const b = $(".badge"); if (b) b.remove(); }
    } catch (e) { $("#nl").innerHTML = `<p class="muted center">${esc(S.errMsg(e))}</p>`; }
  }

  // ---------- profile ----------
  async function vProfile() {
    const me = st.me;
    let batches = []; try { batches = await rpc("public_batches"); } catch (e) { /* */ }
    $("#view").innerHTML = `<div class="card"><h3>${esc(me.name || "Parent")}</h3>
      <table class="tbl small"><tr><td>Login</td><td>${esc(me.mobile || me.email || "")}</td></tr>
      <tr><td>Linked students</td><td>${me.children.map((c) => `${esc(c.name)} (${esc(c.roll_no)})`).join("<br>") || "–"}</td></tr></table></div>
      <div class="card"><h3>Add child</h3><p class="small muted">For another child studying here. Your mobile / email must be recorded as that child's parent contact.</p>
        <form id="af"><label>MBBS batch<select name="batch">${options(batches, "id", "name", (batches[0] || {}).id)}</select></label>
        <label>Roll number<input name="roll" required></label><button class="btn block">Add child</button></form></div>
      <div class="card"><h3>Change password</h3><form id="pf"><label>Current<input type="password" name="o" required></label>
        <label>New (min 6)<input type="password" name="n" minlength="6" required></label><button class="btn block">Update password</button></form></div>
      <div id="installBox"></div>
      <button class="btn danger block" id="lo">Log out</button>`;
    drawInstall();
    $("#af").onsubmit = async (e) => { e.preventDefault(); const f = new FormData(e.target);
      try { const r = await call("parent_add_child", { p_batch_id: Number(f.get("batch")), p_roll_no: f.get("roll") });
        toast(`${r.child} added`, "success"); st.me = await call("parent_me"); renderShell(); }
      catch (er) { toast(S.errMsg(er), "error", 7000); } };
    $("#pf").onsubmit = async (e) => { e.preventDefault(); const f = new FormData(e.target);
      try { await call("parent_change_password", { p_old: f.get("o"), p_new: f.get("n") }); toast("Password changed", "success"); e.target.reset(); }
      catch (er) { toast(S.errMsg(er), "error"); } };
    $("#lo").onclick = () => modal({ title: "Log out?", body: "<p>You will need your password to log in again.</p>",
      actions: [{ label: "Cancel", kind: "ghost", onClick: (c) => c() }, { label: "Log out", kind: "danger", onClick: (c) => { c(); logout(); } }] });
  }

  // ---------- background refresh + phone notifications ----------
  async function refreshMe() {
    try {
      const me = await call("parent_me");
      const prev = st.lastUnread; st.me = me; st.lastUnread = me.unread;
      if (prev !== null && me.unread > prev) notifyNew();
      const b = $("[data-t=alerts] span"); if (b) b.innerHTML = "🔔" + (me.unread ? `<i class="badge">${me.unread}</i>` : "");
    } catch (e) { /* offline */ }
  }
  async function notifyNew() {
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    try {
      const n = (await call("parent_alerts_list")).find((x) => x.unread); if (!n) return;
      const reg = await navigator.serviceWorker.getRegistration();
      const opts = { body: n.body || "", icon: "icons/sams-192.png", tag: "sams-p-" + n.id, data: { url: "parent.html" } };
      if (reg) reg.showNotification(n.title, opts); else new Notification(n.title, opts);
    } catch (e) { /* */ }
  }
  function startPolling() {
    clearInterval(st.poll);
    st.poll = setInterval(() => { if (document.visibilityState === "visible") refreshMe(); }, 60000);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && st.token) refreshMe(); });
  }

  boot();
})();
