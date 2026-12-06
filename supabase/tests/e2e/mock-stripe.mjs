// Faux serveur Stripe : enregistre les appels et renvoie des objets plausibles.
import http from "node:http";
const db = { sessions: {}, accounts: {}, transfers: [], refunds: [], calls: [] };
let n = 0; const id = (p) => `${p}_${++n}`;
const send = (res, code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };
http.createServer((req, res) => {
  let body = ""; req.on("data", (c) => body += c); req.on("end", () => {
    const p = Object.fromEntries(new URLSearchParams(body));
    const url = req.url.split("?")[0];
    db.calls.push({ method: req.method, url, p, idem: req.headers["idempotency-key"] });
    if (url === "/__db") return send(res, 200, db);
    if (req.method === "POST" && url === "/v1/checkout/sessions") {
      const s = { id: id("cs_test"), object: "checkout.session", url: "https://checkout.stripe.test/" + n, metadata: {}, params: p };
      for (const [k, v] of Object.entries(p)) { const m = k.match(/^metadata\[(.+)\]$/); if (m) s.metadata[m[1]] = v; }
      db.sessions[s.id] = s; return send(res, 200, s);
    }
    if (req.method === "GET" && url.startsWith("/v1/payment_intents/")) return send(res, 200, { id: url.split("/").pop(), object: "payment_intent", latest_charge: "ch_" + url.split("/").pop() });
    if (req.method === "POST" && url === "/v1/accounts") { const a = { id: id("acct"), object: "account", payouts_enabled: false, capabilities: { transfers: "inactive" } }; db.accounts[a.id] = a; return send(res, 200, a); }
    if (req.method === "GET" && url.startsWith("/v1/accounts/")) { const a = db.accounts[url.split("/").pop()]; return a ? send(res, 200, a) : send(res, 404, { error: { message: "No such account" } }); }
    if (req.method === "DELETE" && url.startsWith("/v1/accounts/")) return send(res, 200, { id: url.split("/").pop(), deleted: true });
    if (req.method === "POST" && /^\/v1\/accounts\/[^/]+\/login_links$/.test(url)) return send(res, 200, { object: "login_link", url: "https://connect.stripe.test/dash" });
    if (req.method === "POST" && url === "/v1/account_links") return send(res, 200, { object: "account_link", url: "https://connect.stripe.test/onboarding" });
    if (req.method === "POST" && url === "/v1/transfers") { const t = { id: id("tr"), object: "transfer", ...p }; db.transfers.push(t); return send(res, 200, t); }
    if (req.method === "POST" && url === "/v1/refunds") { const r = { id: id("re"), object: "refund", ...p }; db.refunds.push(r); return send(res, 200, r); }
    if (req.method === "POST" && url === "/__account") { Object.assign(db.accounts[p.id], { payouts_enabled: true, capabilities: { transfers: "active" } }); return send(res, 200, db.accounts[p.id]); }
    send(res, 404, { error: { message: "mock: route inconnue " + req.method + " " + url } });
  });
}).listen(12111, "0.0.0.0", () => console.log("mock stripe :12111"));
