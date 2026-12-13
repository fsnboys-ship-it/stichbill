// Serve client management on its own origin with no retail service worker.
export function adminPage() {
  const nonce = crypto.randomUUID().replaceAll("-", "");
  return new Response(`<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Super Admin | StitchBill</title>
<style nonce="${nonce}">
*{box-sizing:border-box}body{margin:0;color:#132947;background:#f4f8fc;font:15px/1.5 system-ui,sans-serif}
main{max-width:1320px;margin:auto;padding:32px 4%}header,.row,form{display:flex;flex-wrap:wrap;align-items:center;gap:16px}
header{margin-bottom:24px}img{width:142px}header button{margin-left:auto}
section{background:#fff;border:1px solid #dce6f2;border-radius:16px;padding:24px;margin-bottom:20px;box-shadow:0 4px 16px #24497505}
#login{max-width:430px;margin:10vh auto 0;padding:36px;box-shadow:0 14px 50px #2147770e}
#login img{width:168px;margin-bottom:14px}h1,h2,p{margin:0 0 14px}h1{font-size:26px;letter-spacing:-.7px}header h1{margin:0}h2{font-size:19px}
p,small,th{color:#516988}form{align-items:end}label{display:grid;gap:6px;font-weight:550;flex:1;min-width:150px;font-size:14px}
#login label,#login button{flex-basis:100%}input,select,button{min-width:0;border:1px solid #bdcfe3;border-radius:8px;padding:11px 13px;background:white;font:inherit;color:inherit}
input,select{width:100%;font-weight:400;font-size:16px}button{cursor:pointer;background:#1661da;color:white;border-color:transparent;font-weight:600}button:hover{background:#134ca7;color:white}
button:disabled{opacity:.55;cursor:wait}.lite{background:#edf4ff;color:#1250a4}.green{background:#06795e}
:focus-visible{outline:3px solid #79b6fc;outline-offset:2px}
#message{position:sticky;top:12px;background:#e3f8ee;color:#085944;border-radius:10px;padding:14px;margin:0 auto 16px;max-width:650px;z-index:1}#message.error{background:#fff1f1;color:#99232d}
.scroll{overflow:auto}table{border-collapse:collapse;text-align:left;width:100%;font-size:14px}th,td{padding:12px 10px;white-space:nowrap;border-bottom:1px solid #e6edf5}
th{background:#f5f8fc}td button{padding:7px 10px}td:first-child{font-weight:650}a{color:#1356bf}small{display:block;margin-top:14px}
#link{flex:1;min-width:150px}#assign{margin-bottom:22px}#invite{border-color:#93d8ba}
[hidden]{display:none!important}@media(max-width:600px){section,#login{padding:18px}main{padding:20px 12px}header h1{font-size:20px;order:3;width:100%}}
</style></head><body><main>
<div id="message" role="alert" hidden></div>
<section id="login" hidden>
<img alt="StitchBill" src="/stitchbill-logo.png">
<h1>Super Admin</h1>
<p>Sign in to manage clients and subscriptions.</p>
<form id="signin">
<label>Email<input type="email" name="email" required autocomplete="username" maxlength="254"></label>
<label>Password<input type="password" name="password" required autocomplete="current-password" maxlength="240"></label>
<button>Sign in</button></form>
<small>Use your designated StitchBill owner account.</small>
</section>
<div id="dashboard" hidden>
<header><img alt="StitchBill" src="/stitchbill-logo.png"><h1>Client management</h1><button class="lite" id="logout">Sign out</button></header>
<section id="invite" hidden><h2>Private setup link</h2><p>Share only with the shop owner. This link expires in 24 hours.</p>
<div class="row"><input id="link" aria-label="Private link" readonly><button id="copy">Copy private link</button><button class="lite" id="hide">Hide</button></div></section>
<section><h2>Shops and usage</h2>
<div class="scroll"><table><thead><tr><th>Client</th><th>Shop address</th><th>Plan</th><th>Access</th><th>Through</th><th>Branches</th><th>Active staff</th><th>Bills</th><th>Last sale</th><th>Action</th></tr></thead><tbody id="rows"></tbody></table></div>
<small>Shop links work immediately. Each custom address needs DNS and HTTPS activation.</small></section>
<section id="manage" hidden><h2 id="client"></h2>
<form id="assign"><label>Address before .stichbill.com<input required name="slug" minlength="2" maxlength="48"></label><button>Assign address</button></form>
<form id="subscription">
<label>Plan<select name="plan"><option>trial</option><option>standard</option><option>pro</option></select></label>
<label>Status<select name="status"><option>trial</option><option>active</option><option>suspended</option></select></label>
<label>Access through (India)<input name="date" type="date" required></label>
<button>Update subscription</button><button id="cancel" type="button" class="lite">Cancel</button>
</form><small>Expired or suspended shops have read-only access.</small></section>
<section><h2>New client</h2>
<form id="create"><label>Business name<input required name="name" maxlength="140"></label>
<label>Address before .stichbill.com<input required name="slug" minlength="2" maxlength="48" placeholder="e.g. menscorner"></label>
<button class="green">Create setup link</button></form>
<small>The owner chooses a password and starts a 14-day trial when they open the private link.</small></section>
</div></main>
<script nonce="${nonce}">
"use strict";
const el = id => document.getElementById(id);
const shop = slug => "https://stich-bill-retail.fsnboys-stichbill-2026.workers.dev/shop/" + encodeURIComponent(slug);
const day = ms => Number.isFinite(ms) ? new Date(ms + 19800000).toISOString().slice(0,10) : "—";
let selected = "", timer, busy = false;
function message(value, error=false) {
  const box = el("message");
  box.hidden = !value;
  box.className = error ? "error" : "";
  box.textContent = value;
}
function hideLink() {
  el("link").value = "";
  el("invite").hidden = true;
}
function clearPanel() {
  clearTimeout(timer);
  selected = "";
  hideLink();
  el("rows").replaceChildren();
  el("manage").hidden = el("dashboard").hidden = true;
  el("client").textContent = "";
  document.querySelectorAll("form").forEach(form => form.reset());
  el("login").hidden = false;
  message("");
}
async function api(path, body) {
  const result = await fetch("/api/admin" + path, body ? {
    method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(body)
  } : {cache:"no-store"});
  if (result.status === 401 && path !== "/login") {
    clearPanel();
    if (path === "/session") return null;
    throw Error("Session expired. Please sign in again.");
  }
  const data = await result.json();
  if (!result.ok) throw Error(data.error || "Please try again.");
  return data;
}
async function run(fn) {
  if (busy) return;
  busy = true;
  message("");
  document.querySelectorAll("button").forEach(b => b.disabled = true);
  try { await fn(); } catch (error) { message(error.message, true); }
  finally {
    busy = false;
    document.querySelectorAll("button").forEach(b => b.disabled = false);
  }
}
function edit(c) {
  selected = c.id;
  el("client").textContent = "Subscription and access · " + c.name;
  el("assign").hidden = !!c.slug;
  el("assign").reset();
  const fields = el("subscription").elements;
  fields.plan.value = c.plan;
  fields.status.value = c.status;
  fields.date.value = day(c.expires * 1000);
  el("manage").hidden = false;
  el("manage").scrollIntoView({block:"center"});
}
async function list() {
  const clients = await api("");
  el("rows").replaceChildren();
  for (const c of clients) {
    const tr = el("rows").insertRow();
    tr.insertCell().textContent = c.name;
    const address = tr.insertCell();
    if (c.slug) {
      const a = document.createElement("a");
      a.href = shop(c.slug);
      a.target = "_blank";
      a.rel = "noreferrer";
      a.textContent = c.slug + ".stichbill.com";
      address.append(a);
    } else address.textContent = "Unassigned";
    const status = !c.id ? "Awaiting setup" : c.expires*1000 < Date.now() ? "Expired" : c.status;
    for (const value of [c.plan,status,c.expires && day(c.expires*1000),c.branches,c.staff,c.bills,c.last_bill && day(Date.parse(c.last_bill))])
      tr.insertCell().textContent = value ?? "—";
    const action = document.createElement("button");
    action.className = c.id ? "lite" : "green";
    action.textContent = c.id ? "Manage" : "New setup link";
    action.onclick = () => {
      if (c.id) edit(c);
      else if (confirm("Replace any previous private link for " + c.name + "?"))
        run(() => update({action:"reissue",slug:c.slug}));
    };
    tr.insertCell().append(action);
  }
}
async function update(data) {
  hideLink();
  const result = await api("",data);
  el("manage").hidden = true;
  if (result.token) {
    el("link").value = shop(result.slug) + "#setup=" + result.token;
    el("invite").hidden = false;
    el("invite").scrollIntoView({block:"center"});
  } else message("Changes saved.");
  await list();
}
async function openPanel(session) {
  if (!session) return;
  el("signin").reset();
  el("login").hidden = true;
  el("dashboard").hidden = false;
  timer = setTimeout(() => location.reload(), Math.max(session.remaining, 1) * 1000);
  await list();
}
function bind(id, fn) {
  el(id).onsubmit = event => {
    event.preventDefault();
    run(() => fn(Object.fromEntries(new FormData(el(id)))));
  };
}
bind("signin", async data => openPanel(await api("/login",data)));
bind("create", async data => { await update({...data,action:"invite"}); el("create").reset(); });
bind("assign", data => update({...data,tenant:selected,action:"assign"}));
bind("subscription", data => update({tenant:selected,plan:data.plan,status:data.status,
  expires:Date.parse(data.date + "T23:59:59+05:30")/1000}));
el("logout").onclick = () => run(async () => { await api("/logout",{}); clearPanel(); });
el("hide").onclick = hideLink;
el("link").onfocus = event => event.target.select();
el("cancel").onclick = () => el("manage").hidden = true;
el("copy").onclick = () => run(async () => {
  await navigator.clipboard.writeText(el("link").value);
  message("Link copied.");
});
window.addEventListener("pageshow", e => { if(e.persisted) location.reload(); });
window.addEventListener("focus", () => {
  if (!busy && !el("dashboard").hidden) run(() => api("/session"));
});
run(async () => {
  try { await openPanel(await api("/session")); }
  catch (error) { clearPanel(); throw error; }
});
</script></body></html>`, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; script-src 'nonce-" + nonce +
        "'; style-src 'nonce-" + nonce +
        "'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff"
    }
  });
}
