// LAVRAISAP — site connecté à Supabase.
import { createClient } from "./vendor/supabase-js.mjs";
import { SUPABASE_URL, SUPABASE_ANON_KEY, CONTACT_EMAIL } from "./config.js";

/* ============================================================
   Règles du cahier des charges (affichage ; la base les vérifie aussi)
   ============================================================ */
const CATEGORIES = [
  "Boubou", "Pagne / Wax", "Kente", "Bogolan", "Dashiki", "Kaftan / Djellaba",
  "Robe de soirée africaine", "Tenue de soirée", "Tenue de mariage traditionnelle",
  "Ensemble homme", "Tenue enfant", "Accessoires (foulards, gele, sacs)"
];
const SIZES = ["XS", "S", "M", "L", "XL", "XXL", "3XL", "Taille unique", "Enfant"];
const CONDITIONS = ["Neuf avec étiquette", "Neuf sans étiquette", "Très bon état", "Bon état", "Satisfaisant"];
const PRICE = { GREEN: 0.30, ORANGE: 0.50, MAX: 0.80 };
const REASONS = {
  photo: [
    "Photo de mauvaise qualité (résolution trop basse, mal cadrée)",
    "Photo floue",
    "Photo prise en position assise (non adaptée pour valoriser le vêtement)",
    "Photo trop éloignée (le vêtement n'est pas visible correctement)",
    "Photo de groupe (difficile d'identifier l'article concerné)",
    "Photo coupée où seule une partie du vêtement est visible"
  ],
  other: [
    "Présentation négligée ou arrière-plan trop chargé",
    "Mauvais éclairage (rendant les couleurs peu fidèles)",
    "Absence d'informations essentielles dans la description",
    "Non-conformité avec les catégories autorisées (vêtements non africains ou hors thème)"
  ]
};
const STATUS = {
  pending: ["En attente de validation", "st-pending"],
  approved: ["En ligne", "st-approved"],
  changes: ["Modification demandée", "st-changes"],
  refused: ["Refusée", "st-refused"],
  reserved: ["Paiement en cours", "st-pending"],
  sold: ["Vendue", "st-sold"],
  withdrawn: ["Retirée", "st-sold"]
};
const ORDER_STATUS = {
  awaiting_payment: "Paiement en cours", paid: "Payée, à expédier", shipped: "Expédiée",
  completed: "Terminée", disputed: "Litige en cours", cancelled: "Annulée", refused: "Refusée", refunded: "Remboursée"
};
const BOOST_LABELS = { search: "Remontée dans les résultats", home: "Page d'accueil + résultats" };
const MIN_PHOTO_SIDE = 600;
const PAGE = 24;

/* ============================================================
   Outils
   ============================================================ */
const $ = (id) => document.getElementById(id);
const app = $("app");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const eur = (n) => Number(n).toLocaleString("fr-FR", { style: "currency", currency: "EUR" });
const round2 = (n) => Math.round(n * 100) / 100;
const num = (v) => parseFloat(String(v ?? "").replace(/\s/g, "").replace(",", "."));
const frNum = (n) => String(n).replace(".", ",");
const date = (d) => new Date(d).toLocaleDateString("fr-FR");
const dateTime = (d) => new Date(d).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
const discount = (p, i) => Math.round((1 - p / i) * 100);

function zoneOf(price, initial) {
  if (!(initial > 0) || !(price > 0)) return null;
  const r = price / initial;
  if (r > PRICE.MAX + 1e-9) return "forbid";
  if (r <= PRICE.GREEN + 1e-9) return "green";
  if (r <= PRICE.ORANGE + 1e-9) return "orange";
  return "red";
}
const ZONE_TEXT = { green: "Meilleur prix", orange: "Prix moyen", red: "Prix élevé", forbid: "Prix interdit" };

function toast(msg, ms = 3500) {
  document.querySelectorAll(".toast").forEach((t) => t.remove());
  const t = document.createElement("div");
  t.className = "toast"; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

function modal(html, buttons, cls = "") {
  const o = document.createElement("div");
  o.className = "overlay " + cls;
  o.innerHTML = `<div class="modal">${html}<div class="merr"></div><div style="display:flex;gap:8px;justify-content:flex-end;margin-top:16px">${
    buttons.map(([t, k], i) => `<button class="btn ${k || ""}" data-b="${i}">${t}</button>`).join("")}</div></div>`;
  document.body.appendChild(o);
  const close = () => o.remove();
  o.onclick = (e) => { if (e.target === o) close(); };
  o.querySelectorAll("[data-b]").forEach((b) => b.onclick = async () => {
    const fn = buttons[b.dataset.b][2];
    if (!fn) return close();
    b.disabled = true;
    try {
      // une action peut renvoyer false pour garder la fenêtre ouverte
      if ((await fn(o)) !== false) close();
    } catch (e) {
      o.querySelector(".merr").innerHTML = `<p class="err">${esc(e.message)}</p>`;
    } finally { b.disabled = false; }
  });
  return o;
}

const loading = () => { app.innerHTML = `<div class="loading"><span class="spinner"></span></div>`; };
const fail = (e) => { console.error(e); app.innerHTML = `<div class="notice error">${esc(e.message || e)}</div>`; };

/* ============================================================
   Connexion à Supabase
   ============================================================ */
if (CONTACT_EMAIL) { $("contact").querySelector("a").href = "mailto:" + CONTACT_EMAIL; } else { $("contact").remove(); }

/* ============================================================
   Application installable (PWA)
   ============================================================ */
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch((e) => console.warn("Service worker :", e)));
}
const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
let installEvent = null;

function showInstallHelpIOS() {
  document.querySelector(".install-banner")?.remove();
  modal(`<h3>Installer LAVRAISAP sur votre iPhone</h3>
    <ol style="padding-left:20px;line-height:1.7">
      <li>Dans Safari, touchez le bouton <b>Partager</b> <svg width="18" height="22" viewBox="0 0 18 22" style="vertical-align:-4px" fill="none" stroke="#2f7cf6" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-label="icône Partager"><path d="M9 14V2M4.5 6.2 9 1.7l4.5 4.5"/><path d="M6 9H3.5A1.5 1.5 0 0 0 2 10.5v8A1.5 1.5 0 0 0 3.5 20h11a1.5 1.5 0 0 0 1.5-1.5v-8A1.5 1.5 0 0 0 14.5 9H12"/></svg> (le carré avec une flèche vers le haut, en bas de l'écran).</li>
      <li>Choisissez <b>Sur l'écran d'accueil</b>.</li>
      <li>Touchez <b>Ajouter</b> : l'icône LAVRAISAP apparaît avec vos applications.</li>
    </ol>
    <p class="muted" style="font-size:13px">Sur iPhone, l'installation fonctionne depuis Safari.</p>`, [["Compris", "primary"]]);
}

async function installApp() {
  if (installEvent) {
    installEvent.prompt();
    const { outcome } = await installEvent.userChoice;
    installEvent = null;
    if (outcome === "accepted") hideInstall();
  } else if (isIOS) {
    showInstallHelpIOS();
  } else {
    modal(`<h3>Installer LAVRAISAP</h3><p>Ouvrez le menu de votre navigateur (⋮) et choisissez <b>Installer l'application</b>
      ou <b>Ajouter à l'écran d'accueil</b>.</p>`, [["Compris", "primary"]]);
  }
}

function hideInstall() {
  $("install").hidden = true;
  document.querySelector(".install-banner")?.remove();
}

function showInstall() {
  if (isStandalone()) return;
  $("install").hidden = false;
  const mobile = matchMedia("(max-width: 760px)").matches;
  if (!mobile || localStorage.getItem("install-banner-closed") || document.querySelector(".install-banner")) return;
  const b = document.createElement("div");
  b.className = "install-banner";
  b.innerHTML = `<img src="icons/icon-192.png" alt=""><div><b>LAVRAISAP sur votre téléphone</b><br><span>Installez l'application, c'est gratuit.</span></div>
    <button class="btn primary" data-i>Installer</button><button class="x" aria-label="Fermer" data-x>×</button>`;
  b.querySelector("[data-i]").onclick = installApp;
  b.querySelector("[data-x]").onclick = () => { localStorage.setItem("install-banner-closed", "1"); b.remove(); };
  document.body.appendChild(b);
}

$("installLink").onclick = (e) => { e.preventDefault(); installApp(); };
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvent = e; showInstall(); });
window.addEventListener("appinstalled", hideInstall);
if (isIOS) showInstall();

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  app.innerHTML = `<div class="panel" style="max-width:640px;margin:30px auto">
    <h1>Site pas encore configuré</h1>
    <p>Le site doit être relié à Supabase : renseignez l'adresse du projet et la clé publique dans <code>js/config.js</code>.
    Toutes les étapes sont dans le fichier <code>MISE-EN-SERVICE.md</code>.</p>
    <p><a class="btn primary" href="demo/">Voir le prototype de démonstration</a></p></div>`;
  throw new Error("Supabase non configuré");
}

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { flowType: "pkce", persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});

const S = { user: null, profile: null, settings: null, unread: 0 };

function raise(error) { if (error) throw new Error(translate(error.message)); }
function translate(msg) {
  const m = String(msg || "");
  const table = [
    [/Invalid login credentials/i, "E-mail ou mot de passe incorrect."],
    [/Email not confirmed/i, "Confirmez d'abord votre adresse e-mail (lien reçu par e-mail)."],
    [/User already registered/i, "Un compte existe déjà avec cette adresse."],
    [/Password should be at least/i, "Le mot de passe doit faire au moins 8 caractères."],
    [/rate limit/i, "Trop de tentatives. Patientez quelques minutes."],
    [/price_max_80/, "Le prix ne peut pas dépasser 80 % du prix d'achat initial."],
    [/row-level security|permission denied/i, "Action non autorisée."],
    [/JWT expired/i, "Session expirée, reconnectez-vous."],
    [/Failed to fetch/i, "Connexion impossible. Vérifiez votre accès à Internet."]
  ];
  for (const [re, fr] of table) if (re.test(m)) return fr;
  return m;
}

async function call(name, body) {
  const { data, error } = await sb.functions.invoke(name, { body });
  if (error) {
    let msg = error.message;
    try { const j = await error.context.json(); msg = j.error || msg; } catch { /* réponse non JSON */ }
    throw new Error(msg);
  }
  return data;
}

const photoUrl = (path) => path ? sb.storage.from("listing-photos").getPublicUrl(path).data.publicUrl : "";

async function loadProfile() {
  if (!S.user) { S.profile = null; S.unread = 0; return; }
  const { data } = await sb.rpc("my_profile");
  S.profile = data?.[0] ?? null;
  const { data: n } = await sb.rpc("unread_count");
  S.unread = n || 0;
}

async function loadSettings() {
  const { data } = await sb.from("app_settings").select("*").eq("id", 1).single();
  S.settings = data || { commission_percent: 10, commission_min: 0.5, boost_search_price: 2.99, boost_home_price: 6.99, boost_days: 7 };
}

function commission(price) {
  const s = S.settings;
  const c = Math.max(Math.round(price * s.commission_percent) / 100, Number(s.commission_min));
  return round2(Math.min(c, price));
}

const isAdmin = () => S.profile?.role === "admin";

function requireLogin() {
  if (S.user) return true;
  sessionStorage.setItem("after_login", location.hash);
  location.hash = "#/connexion";
  return false;
}

/* ============================================================
   En-tête
   ============================================================ */
function nav() {
  const path = route().page;
  const links = [["", "Accueil"], ["catalogue", "Catalogue"], ["bonnes-affaires", "Bonnes affaires"]];
  if (S.user) {
    links.push(["mes-annonces", "Mes annonces"], ["achats", "Achats"], ["ventes", "Ventes"],
      ["messages", "Messages" + (S.unread ? `<span class="badge">${S.unread}</span>` : "")]);
  }
  if (isAdmin()) links.push(["moderation", "Modération"]);
  $("nav").innerHTML = links.map(([h, t]) => `<a href="#/${h}" class="${path === h ? "active" : ""}">${t}</a>`).join("") +
    `<a href="#/vendre" class="cta" style="margin-left:auto">+ Vendre</a>`;
  $("user").innerHTML = S.user
    ? `<a href="#/compte" title="Mon compte">👤 ${esc(S.profile?.display_name || "Mon compte")}</a>`
    : `<a href="#/connexion">Se connecter</a>`;
}

/* ============================================================
   Cartes d'annonces
   ============================================================ */
function cardHTML(l, opts = {}) {
  const z = zoneOf(l.price, l.initial_price);
  const boosted = l.is_boosted && !opts.deal;
  const cls = opts.deal ? (z === "green" ? " deal-green" : " deal-orange") : (boosted ? " boosted" : "");
  return `<div class="card${cls}" data-open="${l.id}">
    ${boosted ? `<span class="tag-boost">★ Mis en avant</span>` : ""}
    ${l.exchange ? `<span class="tag-swap">⇄ Échange possible</span>` : ""}
    <div class="ph" style="background-image:url('${photoUrl(l.photos?.[0])}')"></div>
    <div class="body">
      <div class="t">${esc(l.title)}</div>
      <div class="meta">${esc(l.category)} · ${esc(l.size)} · ${esc(l.condition)}</div>
      <div class="price"><b>${eur(l.price)}</b><s>${eur(l.initial_price)}</s>
        <span class="pill ${z}" style="margin-left:auto">-${discount(l.price, l.initial_price)} %</span></div>
    </div></div>`;
}
const grid = (list, opts) => list.length
  ? `<div class="grid">${list.map((l) => cardHTML(l, opts)).join("")}</div>`
  : `<div class="empty">${opts?.empty || "Aucun article pour le moment."}</div>`;
function bindCards(root = app) {
  root.querySelectorAll("[data-open]").forEach((el) => el.onclick = () => location.hash = "#/annonce/" + el.dataset.open);
}
const cards = () => sb.from("listing_cards").select("*").eq("status", "approved");

/* ============================================================
   Accueil
   ============================================================ */
async function viewHome() {
  const [home, deals, recent] = await Promise.all([
    cards().eq("is_home", true).order("boost_until", { ascending: false }).limit(8),
    cards().lte("price_ratio", PRICE.ORANGE).order("price_ratio").limit(4),
    cards().order("published_at", { ascending: false }).limit(8)
  ]);
  raise(home.error); raise(deals.error); raise(recent.error);
  app.innerHTML = `
    <section class="hero">
      <div>
        <h1>La mode africaine et les tenues de soirée, en seconde vie</h1>
        <p>Achetez, vendez et échangez boubous, wax, kente, kaftans et robes de soirée.
        Chaque annonce est vérifiée par notre équipe, le paiement est sécurisé, et les prix restent toujours inférieurs d'au moins 20 % au prix neuf.</p>
        <a class="btn primary" href="#/vendre">Vendre un article</a>
        <a class="btn" href="#/bonnes-affaires" style="margin-left:6px">Voir les bonnes affaires</a>
      </div>
      <div class="deco"></div>
    </section>
    ${home.data.length ? `<h2>★ Sélection à la une</h2>${grid(home.data)}` : ""}
    <h2>Bonnes affaires (-50 % et plus) <a href="#/bonnes-affaires" style="font-size:14px;font-weight:500;margin-left:8px">Tout voir →</a></h2>
    ${grid(deals.data, { deal: true, empty: "Aucune bonne affaire pour le moment." })}
    <h2>Nouveautés <a href="#/catalogue" style="font-size:14px;font-weight:500;margin-left:8px">Tout le catalogue →</a></h2>
    ${grid(recent.data, { empty: "Aucun article en ligne pour le moment. Soyez le premier à vendre !" })}`;
  bindCards();
}

/* ============================================================
   Catalogue (les annonces mises en avant passent en premier)
   ============================================================ */
const filters = { q: "", cat: "", size: "", sort: "recent", swap: false };
async function viewCatalogue() {
  app.innerHTML = `
    <h1>Catalogue</h1>
    <p class="lead">Les annonces mises en avant apparaissent en premier.</p>
    <div class="filters">
      <input id="fq" placeholder="Rechercher : boubou, wax, robe dorée…" value="${esc(filters.q)}">
      <select id="fcat"><option value="">Toutes les catégories</option>${CATEGORIES.map((c) => `<option ${filters.cat === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>
      <select id="fsize"><option value="">Toutes les tailles</option>${SIZES.map((s) => `<option ${filters.size === s ? "selected" : ""}>${s}</option>`).join("")}</select>
      <select id="fsort">
        <option value="recent">Plus récentes</option><option value="priceAsc">Prix croissant</option>
        <option value="priceDesc">Prix décroissant</option><option value="discount">Plus forte réduction</option>
      </select>
      <label style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="fswap" ${filters.swap ? "checked" : ""}> Échange possible</label>
    </div>
    <div id="results"><div class="loading"><span class="spinner"></span></div></div>`;
  $("fsort").value = filters.sort;
  let page = 0, timer, items = [];
  const run = async (append) => {
    filters.q = $("fq").value.trim(); filters.cat = $("fcat").value; filters.size = $("fsize").value;
    filters.sort = $("fsort").value; filters.swap = $("fswap").checked;
    if (!append) { page = 0; items = []; }
    let q = cards();
    if (filters.cat) q = q.eq("category", filters.cat);
    if (filters.size) q = q.eq("size", filters.size);
    if (filters.swap) q = q.eq("exchange", true);
    const term = filters.q.replace(/[,()%*\\]/g, " ").trim();
    if (term) q = q.or(`title.ilike.%${term}%,description.ilike.%${term}%,category.ilike.%${term}%`);
    q = q.order("is_boosted", { ascending: false });
    const sorts = { recent: ["published_at", false], priceAsc: ["price", true], priceDesc: ["price", false], discount: ["price_ratio", true] };
    const [col, asc] = sorts[filters.sort];
    q = q.order(col, { ascending: asc }).order("id").range(page * PAGE, page * PAGE + PAGE);
    const { data, error } = await q;
    const res = $("results");
    if (!res) return;
    if (error) { res.innerHTML = `<div class="notice error">${esc(translate(error.message))}</div>`; return; }
    const hasMore = data.length > PAGE;
    items = items.concat(data.slice(0, PAGE));
    res.innerHTML = items.length
      ? `${grid(items)}${hasMore ? `<div class="more"><button class="btn" id="more">Voir plus d'articles</button></div>` : ""}`
      : `<div class="empty">Aucun article ne correspond à votre recherche.</div>`;
    bindCards(res);
    if (hasMore) $("more").onclick = () => { page++; run(true); };
  };
  $("fq").oninput = () => { clearTimeout(timer); timer = setTimeout(() => run(), 300); };
  ["fcat", "fsize", "fsort", "fswap"].forEach((id) => $(id).onchange = () => run());
  await run();
}

/* ============================================================
   Bonnes affaires (section 4)
   ============================================================ */
async function viewDeals() {
  const { data, error } = await cards().lte("price_ratio", PRICE.ORANGE).order("price_ratio").limit(200);
  raise(error);
  const g = data.filter((l) => l.price_ratio <= PRICE.GREEN);
  const o = data.filter((l) => l.price_ratio > PRICE.GREEN);
  app.innerHTML = `
    <h1>Bonnes affaires</h1>
    <p class="lead">Uniquement des articles proposés à <b>-50 % ou plus</b> de leur prix d'achat initial.</p>
    <div style="display:flex;gap:16px;flex-wrap:wrap;margin-bottom:6px;font-size:14px">
      <span><span class="pill green">Vert</span> Meilleur prix : -70 % ou plus</span>
      <span><span class="pill orange">Orange</span> Prix moyen : de -50 % à -70 %</span>
    </div>
    <h2 style="color:var(--green)">● Meilleurs prix (${g.length})</h2>${grid(g, { deal: true, empty: "Aucun article dans cette zone." })}
    <h2 style="color:var(--orange)">● Prix moyens (${o.length})</h2>${grid(o, { deal: true, empty: "Aucun article dans cette zone." })}`;
  bindCards();
}

/* ============================================================
   Jauge de prix (section 2)
   ============================================================ */
function gaugeHTML(price, initial, compact) {
  const ok = initial > 0;
  const r = ok && price > 0 ? Math.min(price / initial, 1) : null;
  const z = ok ? zoneOf(price, initial) : null;
  let info;
  if (!ok) info = `<div class="ginfo none">Indiquez d'abord le prix d'achat initial pour voir la recommandation de prix.</div>`;
  else if (!z) info = `<div class="ginfo none">Saisissez votre prix de vente.</div>`;
  else if (z === "forbid") info = `<div class="ginfo forbid">Prix trop élevé : il ne peut pas dépasser 80 % du prix d'achat initial, soit ${eur(round2(initial * PRICE.MAX))}.</div>`;
  else info = `<div class="ginfo ${z}">${ZONE_TEXT[z]} — réduction de ${discount(price, initial)} % par rapport au prix d'achat.${
    z === "green" ? " Votre article apparaîtra dans les bonnes affaires (vert)." :
    z === "orange" ? " Votre article apparaîtra dans les bonnes affaires (orange)." :
    " Baissez à " + eur(round2(initial * PRICE.ORANGE)) + " ou moins pour entrer dans les bonnes affaires."}</div>`;
  return `<div class="gauge">
    <div class="gbar">${r !== null ? `<div class="gcursor" style="left:${r * 100}%"></div>` : ""}</div>
    <div class="gmarks">
      <span style="left:30%">-70 %<br><b style="color:var(--green)">Meilleur prix</b></span>
      <span style="left:50%">-50 %<br><b style="color:var(--orange)">Prix moyen</b></span>
      <span style="left:80%">-20 %<br><b style="color:var(--red)">Maximum</b></span>
    </div>${compact ? "" : info}</div>`;
}

/* ============================================================
   Fiche article
   ============================================================ */
async function viewDetail(id) {
  const { data: l, error } = await sb.from("listing_cards").select("*").eq("id", id).maybeSingle();
  raise(error);
  if (!l) { app.innerHTML = `<div class="empty">Cette annonce n'existe pas ou n'est plus en ligne.</div>`; return; }
  const z = zoneOf(l.price, l.initial_price);
  const mine = S.user && l.seller_id === S.user.id;
  const buyable = l.status === "approved" && !mine;
  app.innerHTML = `
    <p><a href="javascript:history.back()">← Retour</a></p>
    ${l.status !== "approved" ? `<p><span class="status ${STATUS[l.status][1]}">${STATUS[l.status][0]}</span> <span class="muted">Cette annonce n'est pas visible du public.</span></p>` : ""}
    <div class="detail">
      <div>
        <div class="mainph" id="mainph" style="background-image:url('${photoUrl(l.photos[0])}')"></div>
        <div class="minis">${l.photos.map((p, i) => `<div class="${i ? "" : "on"}" data-i="${i}" style="background-image:url('${photoUrl(p)}')"></div>`).join("")}</div>
      </div>
      <div>
        <div class="muted">${esc(l.category)}</div>
        <h1>${esc(l.title)}</h1>
        <div style="display:flex;align-items:center;gap:12px;margin:10px 0;flex-wrap:wrap">
          <span class="bigprice">${eur(l.price)}</span>
          <s class="muted">Prix neuf ${eur(l.initial_price)}</s>
          <span class="pill ${z}">-${discount(l.price, l.initial_price)} % · ${ZONE_TEXT[z]}</span>
        </div>
        ${gaugeHTML(l.price, l.initial_price, true)}
        <dl class="kv" style="margin:18px 0">
          <dt>Taille</dt><dd>${esc(l.size)}</dd>
          <dt>État</dt><dd>${esc(l.condition)}</dd>
          <dt>Livraison</dt><dd>${Number(l.shipping_price) ? eur(l.shipping_price) : "Offerte"}</dd>
          <dt>Vendeur</dt><dd>${esc(l.seller_name)}</dd>
          <dt>Échange</dt><dd>${l.exchange ? "Accepté" : "Non"}</dd>
        </dl>
        <div class="desc">${esc(l.description)}</div>
        ${buyable ? `
        <div style="display:flex;gap:10px;margin-top:18px;flex-wrap:wrap">
          <button class="btn primary" id="buy" ${l.seller_can_receive ? "" : "disabled"}>Acheter · ${eur(Number(l.price) + Number(l.shipping_price))}</button>
          ${l.exchange ? `<button class="btn" id="swap">Proposer un échange</button>` : ""}
          <button class="btn" id="msg">Poser une question</button>
        </div>
        ${l.seller_can_receive ? `<p class="muted" style="font-size:13px">🔒 Paiement sécurisé : le vendeur n'est payé qu'après votre confirmation de réception.</p>`
          : `<p class="muted" style="font-size:13px">Le vendeur finalise son compte de paiement : l'achat sera bientôt possible. Vous pouvez déjà lui écrire.</p>`}
        <p style="margin-top:20px"><a href="#" id="report" class="muted" style="font-size:13px">Signaler cette annonce</a></p>` : ""}
        ${mine ? `<p style="margin-top:18px"><a class="btn" href="#/mes-annonces">Gérer mes annonces</a></p>` : ""}
      </div>
    </div>`;
  app.querySelectorAll(".minis div").forEach((d) => d.onclick = () => {
    app.querySelectorAll(".minis div").forEach((x) => x.classList.remove("on")); d.classList.add("on");
    $("mainph").style.backgroundImage = `url('${photoUrl(l.photos[d.dataset.i])}')`;
  });
  if (!buyable) return;

  $("buy").onclick = () => {
    if (!requireLogin()) return;
    modal(`<h3>Acheter « ${esc(l.title)} »</h3>
      <dl class="kv"><dt>Article</dt><dd>${eur(l.price)}</dd><dt>Livraison</dt><dd>${eur(l.shipping_price)}</dd>
      <dt>Total</dt><dd>${eur(Number(l.price) + Number(l.shipping_price))}</dd></dl>
      <p class="muted" style="font-size:14px">Vous allez être redirigé vers la page de paiement sécurisée Stripe. L'article vous est réservé pendant 30 minutes.
      En payant, vous acceptez les <a href="cgu.html" target="_blank">conditions générales</a>.</p>`,
      [["Annuler"], ["Payer", "primary", async () => {
        const { url } = await call("create-checkout", { type: "order", listing_id: l.id });
        location.href = url;
        return false;
      }]]);
  };
  $("msg").onclick = () => {
    if (!requireLogin()) return;
    modal(`<h3>Écrire à ${esc(l.seller_name)}</h3>
      <div class="field"><textarea id="mbody" maxlength="2000" placeholder="Bonjour, …"></textarea></div>
      <p class="muted" style="font-size:13px">Pour votre sécurité, payez toujours sur LAVRAISAP : un paiement en dehors du site n'est pas protégé.</p>`,
      [["Annuler"], ["Envoyer", "primary", async (o) => {
        const body = o.querySelector("#mbody").value.trim();
        if (!body) throw new Error("Écrivez votre message");
        const conv = await openConversation(l);
        await sendMessage(conv, body, null);
        toast("Message envoyé");
        location.hash = "#/messages/" + conv;
      }]]);
  };
  if ($("swap")) $("swap").onclick = async () => {
    if (!requireLogin()) return;
    const { data: mineList } = await sb.from("listings").select("id,title,price").eq("seller_id", S.user.id).eq("status", "approved");
    modal(`<h3>Proposer un échange</h3>
      ${mineList?.length ? `<div class="field"><label>Article que vous proposez</label><select id="sitem">${mineList.map((m) => `<option value="${m.id}">${esc(m.title)} (${eur(m.price)})</option>`).join("")}</select></div>`
        : `<p>Vous n'avez aucun article en ligne à proposer. <a href="#/vendre">Publiez d'abord une annonce.</a></p>`}
      <div class="field"><label>Message</label><textarea id="sbody" maxlength="2000">Bonjour, seriez-vous intéressé(e) par un échange contre mon article ?</textarea></div>`,
      [["Annuler"], ...(mineList?.length ? [["Envoyer la proposition", "primary", async (o) => {
        const conv = await openConversation(l);
        await sendMessage(conv, o.querySelector("#sbody").value.trim() || "Proposition d'échange", o.querySelector("#sitem").value);
        toast("Proposition envoyée");
        location.hash = "#/messages/" + conv;
      }]] : [])]);
  };
  $("report").onclick = (e) => {
    e.preventDefault();
    if (!requireLogin()) return;
    modal(`<h3>Signaler cette annonce</h3><p class="muted" style="font-size:14px">Contrefaçon, article hors thème, arnaque, contenu choquant… L'équipe examinera votre signalement.</p>
      <div class="field"><textarea id="rreason" maxlength="1000" placeholder="Expliquez le problème"></textarea></div>`,
      [["Annuler"], ["Envoyer", "danger", async (o) => {
        const reason = o.querySelector("#rreason").value.trim();
        if (reason.length < 5) throw new Error("Décrivez le problème");
        raise((await sb.from("reports").insert({ listing_id: l.id, reason })).error);
        toast("Merci, l'équipe va examiner l'annonce.");
      }]]);
  };
}

async function openConversation(listing) {
  const { data: found } = await sb.from("conversations").select("id").eq("listing_id", listing.id).eq("buyer_id", S.user.id).maybeSingle();
  if (found) return found.id;
  const { data, error } = await sb.from("conversations").insert({ listing_id: listing.id, seller_id: listing.seller_id }).select("id").single();
  raise(error);
  return data.id;
}

async function sendMessage(conversationId, body, offeredListingId) {
  const { data, error } = await sb.from("messages")
    .insert({ conversation_id: conversationId, body, offered_listing_id: offeredListingId || null }).select("id").single();
  raise(error);
  call("notify-message", { message_id: data.id }).catch((e) => console.warn("Notification :", e));
}

/* ============================================================
   Dépôt / modification d'une annonce
   ============================================================ */
let draft = null;
const blankDraft = () => ({ id: null, title: "", category: "", size: "", condition: "", description: "", initial_price: "",
  price: "", shipping_price: "", exchange: false, photos: [], photoSides: [], boost: "none", original: [] });

async function viewSell(editId) {
  if (!requireLogin()) return;
  let orig = null;
  if (editId) {
    const { data } = await sb.from("listings").select("*").eq("id", editId).eq("seller_id", S.user.id).maybeSingle();
    if (!data) { app.innerHTML = `<div class="empty">Annonce introuvable.</div>`; return; }
    if (["reserved", "sold"].includes(data.status)) { app.innerHTML = `<div class="empty">Cette annonce a été vendue et ne peut plus être modifiée.</div>`; return; }
    orig = data;
    if (!draft || draft.id !== editId) {
      draft = { ...blankDraft(), ...data, initial_price: frNum(data.initial_price), price: frNum(data.price),
        shipping_price: frNum(data.shipping_price), photos: [...data.photos], photoSides: data.photos.map(() => data.photo_min_side ?? 9999),
        original: [...data.photos] };
    }
  } else if (!draft || draft.id) draft = blankDraft();
  const edit = !!draft.id;
  const s = S.settings;
  const payoutsOk = S.profile?.payouts_enabled;

  app.innerHTML = `
    <h1>${edit ? "Modifier mon annonce" : "Vendre un article"}</h1>
    <p class="lead">Votre annonce sera vérifiée par l'équipe LAVRAISAP avant sa mise en ligne${edit && orig.status === "approved" ? " : une modification la remet en validation" : ""}.</p>
    ${payoutsOk ? "" : `<div class="notice warn">Pour être payé lors d'une vente, activez vos versements (2 minutes, avec une pièce d'identité et un RIB).
      Vous pouvez déposer votre annonce dès maintenant. <a href="#/compte">Activer mes versements</a></div>`}
    ${orig?.reasons?.length ? `<div class="panel" style="border-left:5px solid var(--orange);margin-bottom:18px">
      <b>À corriger avant de renvoyer l'annonce :</b><ul class="reasons">${orig.reasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>
      ${orig.moderator_comment ? `<p style="margin:10px 0 0"><i>« ${esc(orig.moderator_comment)} »</i></p>` : ""}</div>` : ""}
    <div class="form">
      <div class="panel">
        <div class="field"><label>Photos <span class="req">*</span></label>
          <div class="drop" id="drop">📷 Cliquez ou déposez vos photos ici (1 à 8 photos, la première sert de couverture)</div>
          <input type="file" id="file" accept="image/jpeg,image/png,image/webp" multiple hidden>
          <div class="thumbs" id="thumbs"></div><div id="upl"></div>
        </div>
        <div class="field"><label for="title">Titre <span class="req">*</span></label>
          <input id="title" maxlength="80" placeholder="Ex. : Robe de soirée en wax, coupe sirène" value="${esc(draft.title)}"></div>
        <div class="row">
          <div class="field"><label for="category">Catégorie <span class="req">*</span></label>
            <select id="category"><option value="">Choisir…</option>${CATEGORIES.map((c) => `<option ${draft.category === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>
            <small>Seuls les vêtements africains et les tenues de soirée sont acceptés.</small></div>
          <div class="field"><label for="size">Taille <span class="req">*</span></label>
            <select id="size"><option value="">Choisir…</option>${SIZES.map((x) => `<option ${draft.size === x ? "selected" : ""}>${x}</option>`).join("")}</select></div>
        </div>
        <div class="field"><label for="condition">État <span class="req">*</span></label>
          <select id="condition"><option value="">Choisir…</option>${CONDITIONS.map((x) => `<option ${draft.condition === x ? "selected" : ""}>${x}</option>`).join("")}</select></div>
        <div class="field"><label for="description">Description <span class="req">*</span></label>
          <textarea id="description" maxlength="3000" placeholder="Matière, coupe, longueur, nombre de fois porté, défauts éventuels…">${esc(draft.description)}</textarea>
          <small id="descHint"></small></div>
        <div class="row">
          <div class="field"><label for="initial_price">Prix d'achat initial (€) <span class="req">*</span></label>
            <input id="initial_price" type="text" inputmode="decimal" placeholder="0,00" value="${esc(draft.initial_price)}"></div>
          <div class="field"><label for="price">Votre prix de vente (€) <span class="req">*</span></label>
            <input id="price" type="text" inputmode="decimal" placeholder="0,00" value="${esc(draft.price)}"></div>
        </div>
        <div id="gauge"></div>
        <div class="suggest" id="suggest"></div>
        <div class="field" style="margin-top:16px"><label for="shipping_price">Frais de livraison payés par l'acheteur (€)</label>
          <input id="shipping_price" type="text" inputmode="decimal" placeholder="0,00 = livraison offerte" value="${esc(draft.shipping_price)}">
          <small>Repère : un colis de moins de 1 kg coûte environ 5 à 8 € en France.</small></div>
        <div id="earn" class="notice info" style="display:none"></div>
        <label style="display:flex;gap:8px;align-items:center;margin:12px 0 4px"><input type="checkbox" id="exchange" ${draft.exchange ? "checked" : ""}> J'accepte aussi les propositions d'échange</label>
      </div>
      <div style="display:grid;gap:18px">
        <div class="tips">
          <h3>📸 Réussir ses photos</h3>
          <ul>
            <li>Vêtement porté <b>debout</b> ou posé à plat, <b>en entier</b></li>
            <li>Photo <b>nette</b>, prise <b>de près</b>, bien cadrée</li>
            <li><b>Lumière du jour</b> pour des couleurs fidèles</li>
            <li><b>Fond simple</b> et rangé</li>
            <li><b>Une seule personne</b> sur la photo</li>
          </ul>
          <p style="margin:8px 0 0" class="muted">Les photos assises, floues, de groupe, trop éloignées ou coupées sont refusées.</p>
        </div>
        <div class="panel">
          <h3 style="margin-top:0">Visibilité ${edit && orig.boost_until && new Date(orig.boost_until) > new Date() ? `<small class="muted" style="font-weight:400">— mise en avant active jusqu'au ${date(orig.boost_until)}</small>` : ""}</h3>
          <div class="boosts">
            <label class="boost"><input type="radio" name="boost" value="none" ${draft.boost === "none" ? "checked" : ""}>
              <span><b>Aucune mise en avant</b><small>Votre annonce apparaît normalement dans le catalogue.</small></span><span class="p">Gratuit</span></label>
            <label class="boost"><input type="radio" name="boost" value="search" ${draft.boost === "search" ? "checked" : ""}>
              <span><b>${BOOST_LABELS.search}</b><small>En tête du catalogue et des recherches pendant ${s.boost_days} jours.</small></span><span class="p">${eur(s.boost_search_price)}</span></label>
            <label class="boost"><input type="radio" name="boost" value="home" ${draft.boost === "home" ? "checked" : ""}>
              <span><b>${BOOST_LABELS.home}</b><small>Dans la sélection de la page d'accueil et en tête des résultats pendant ${s.boost_days} jours.</small></span><span class="p">${eur(s.boost_home_price)}</span></label>
          </div>
          <p class="muted" style="font-size:13px;margin-bottom:0">La mise en avant démarre à la validation de l'annonce. Elle est remboursée si l'annonce est refusée.</p>
        </div>
        <div class="panel">
          <div id="errors"></div>
          <button class="btn primary" id="submit" style="width:100%;padding:12px">${edit ? "Renvoyer pour validation" : "Envoyer pour validation"}</button>
          ${edit ? "" : `<button class="btn" id="clear" style="width:100%;margin-top:8px">Effacer le formulaire</button>`}
        </div>
      </div>
    </div>`;

  ["title", "category", "size", "condition", "description", "initial_price", "price", "shipping_price"]
    .forEach((f) => $(f).addEventListener("input", () => { draft[f] = $(f).value; refresh(); }));
  $("exchange").onchange = () => draft.exchange = $("exchange").checked;
  app.querySelectorAll("input[name=boost]").forEach((r) => r.onchange = () => { draft.boost = r.value; refresh(); });

  const drop = $("drop"), file = $("file");
  drop.onclick = () => file.click();
  drop.ondragover = (e) => { e.preventDefault(); drop.style.borderColor = "var(--brand)"; };
  drop.ondragleave = () => drop.style.borderColor = "";
  drop.ondrop = (e) => { e.preventDefault(); drop.style.borderColor = ""; addPhotos(e.dataTransfer.files); };
  file.onchange = () => { addPhotos(file.files); file.value = ""; };

  let uploading = 0;
  async function addPhotos(files) {
    for (const f of [...files]) {
      if (!f.type.startsWith("image/")) continue;
      if (draft.photos.length + uploading >= 8) { toast("8 photos maximum"); break; }
      uploading++; refresh();
      try {
        const { blob, w, h } = await resizeImage(f, 1400);
        const path = `${S.user.id}/${crypto.randomUUID()}.jpg`;
        const { error } = await sb.storage.from("listing-photos").upload(path, blob, { contentType: "image/jpeg", cacheControl: "31536000" });
        raise(error);
        draft.photos.push(path); draft.photoSides.push(Math.min(w, h));
      } catch (e) { toast("Photo non envoyée : " + e.message); }
      uploading--; refresh();
    }
  }

  function thumbs() {
    $("thumbs").innerHTML = draft.photos.map((p, i) => {
      const low = draft.photoSides[i] < MIN_PHOTO_SIDE;
      return `<div class="thumb" style="background-image:url('${photoUrl(p)}')">
        <button data-del="${i}" aria-label="Retirer">×</button>${low ? `<div class="lowres">Basse résolution</div>` : ""}</div>`;
    }).join("");
    $("upl").innerHTML = uploading ? `<p class="muted"><span class="spinner"></span> Envoi de ${uploading} photo(s)…</p>` : "";
    $("thumbs").querySelectorAll("[data-del]").forEach((b) => b.onclick = () => {
      const i = +b.dataset.del;
      const [path] = draft.photos.splice(i, 1); draft.photoSides.splice(i, 1);
      if (!draft.original.includes(path)) sb.storage.from("listing-photos").remove([path]);
      refresh();
    });
  }

  function suggest() {
    const ip = num(draft.initial_price);
    if (!(ip > 0)) { $("suggest").innerHTML = ""; return; }
    const opts = [["green", PRICE.GREEN, "Meilleur prix"], ["orange", PRICE.ORANGE, "Prix moyen"], ["red", 0.65, "Prix élevé"]];
    $("suggest").innerHTML = `<span class="muted" style="font-size:13px;align-self:center">Prix conseillés :</span>` +
      opts.map(([z, r, t]) => `<button type="button" data-p="${round2(ip * r)}"><i style="background:var(--${z})"></i>${t} : ${eur(round2(ip * r))}</button>`).join("");
    $("suggest").querySelectorAll("button").forEach((b) => b.onclick = () => { draft.price = frNum(b.dataset.p); $("price").value = draft.price; refresh(); });
  }

  function errors() {
    const e = [];
    if (!draft.photos.length) e.push("Ajoutez au moins une photo.");
    if (uploading) e.push("Patientez pendant l'envoi des photos.");
    if (draft.title.trim().length < 5) e.push("Le titre doit faire au moins 5 caractères.");
    if (!draft.category) e.push("Choisissez une catégorie.");
    if (!draft.size) e.push("Choisissez une taille.");
    if (!draft.condition) e.push("Indiquez l'état du vêtement.");
    if (draft.description.trim().length < 30) e.push("La description doit faire au moins 30 caractères.");
    const ip = num(draft.initial_price), p = num(draft.price), sh = draft.shipping_price.trim() ? num(draft.shipping_price) : 0;
    if (!(ip > 0)) e.push("Le prix d'achat initial est obligatoire.");
    if (!(p >= 1)) e.push("Indiquez votre prix de vente (1 € minimum).");
    else if (ip > 0 && p > round2(ip * PRICE.MAX) + 1e-9) e.push(`Le prix de vente ne peut pas dépasser 80 % du prix initial (${eur(round2(ip * PRICE.MAX))} maximum).`);
    if (!(sh >= 0 && sh <= 100)) e.push("Frais de livraison invalides (entre 0 et 100 €).");
    return e;
  }

  function refresh() {
    thumbs(); suggest();
    const ip = num(draft.initial_price), p = num(draft.price), sh = draft.shipping_price.trim() ? num(draft.shipping_price) : 0;
    $("gauge").innerHTML = gaugeHTML(p, ip, false);
    const n = draft.description.trim().length;
    $("descHint").textContent = n < 30 ? `${n} / 30 caractères minimum` : `${n} caractères`;
    if (p >= 1 && sh >= 0) {
      const c = commission(round2(p));
      $("earn").style.display = "";
      $("earn").innerHTML = `Si l'article se vend, vous recevrez <b>${eur(round2(p + sh - c))}</b> : ${eur(p)} + ${eur(sh)} de livraison, moins la commission LAVRAISAP de ${eur(c)} (${frNum(Number(s.commission_percent))} %, ${eur(s.commission_min)} minimum).`;
    } else $("earn").style.display = "none";
    const e = errors();
    const boostPrice = draft.boost === "home" ? s.boost_home_price : draft.boost === "search" ? s.boost_search_price : 0;
    $("errors").innerHTML = e.length ? `<ul class="err" style="margin:0 0 12px;padding-left:18px">${e.map((x) => `<li>${x}</li>`).join("")}</ul>` :
      `<p style="margin:0 0 12px;font-size:14px">Tout est prêt.${boostPrice ? ` Vous serez ensuite redirigé vers le paiement de la mise en avant (${eur(boostPrice)}).` : ""}</p>`;
    $("submit").disabled = e.length > 0;
  }

  $("submit").onclick = async () => {
    if (errors().length) return;
    const btn = $("submit"); btn.disabled = true; btn.innerHTML = `<span class="spinner"></span>`;
    try {
      const row = {
        title: draft.title.trim(), category: draft.category, size: draft.size, condition: draft.condition,
        description: draft.description.trim(), initial_price: round2(num(draft.initial_price)), price: round2(num(draft.price)),
        shipping_price: draft.shipping_price.trim() ? round2(num(draft.shipping_price)) : 0, exchange: draft.exchange,
        photos: draft.photos, photo_min_side: Math.min(...draft.photoSides)
      };
      let id = draft.id;
      if (id) {
        raise((await sb.from("listings").update({ ...row, status: "pending" }).eq("id", id)).error);
        const removed = draft.original.filter((p) => !draft.photos.includes(p));
        if (removed.length) sb.storage.from("listing-photos").remove(removed);
      } else {
        const { data, error } = await sb.from("listings").insert(row).select("id").single();
        raise(error); id = data.id;
      }
      const boost = draft.boost;
      draft = null;
      if (boost !== "none") {
        toast("Annonce envoyée. Redirection vers le paiement…");
        const { url } = await call("create-checkout", { type: "boost", listing_id: id, boost_type: boost });
        location.href = url;
        return;
      }
      toast("Annonce envoyée. Elle sera publiée après validation par l'équipe.");
      location.hash = "#/mes-annonces";
    } catch (e) {
      $("errors").innerHTML = `<p class="err">${esc(e.message)}</p>`;
      btn.disabled = false; btn.textContent = edit ? "Renvoyer pour validation" : "Envoyer pour validation";
    }
  };
  if ($("clear")) $("clear").onclick = () => {
    const fresh = draft.photos.filter((p) => !draft.original.includes(p));
    if (fresh.length) sb.storage.from("listing-photos").remove(fresh);
    draft = blankDraft(); viewSell();
  };
  refresh();
}

function resizeImage(file, max) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const w = img.naturalWidth, h = img.naturalHeight;
      const k = Math.min(1, max / Math.max(w, h));
      const c = document.createElement("canvas");
      c.width = Math.round(w * k); c.height = Math.round(h * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      // Le passage par le canvas retire aussi les métadonnées (position GPS…) des photos
      c.toBlob((blob) => blob ? resolve({ blob, w, h }) : reject(new Error("image illisible")), "image/jpeg", 0.85);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("format d'image non reconnu")); };
    img.src = url;
  });
}

/* ============================================================
   Mes annonces
   ============================================================ */
/** Vérifie auprès de Stripe les commandes restées « en attente de paiement » (si l'avis de Stripe n'est pas arrivé). */
async function syncPendingOrders() {
  const { data } = await sb.from("orders").select("id").eq("status", "awaiting_payment")
    .or(`buyer_id.eq.${S.user.id},seller_id.eq.${S.user.id}`).limit(10);
  await Promise.all((data || []).map((o) => call("create-checkout", { type: "sync", order_id: o.id }).catch((e) => console.warn(e))));
}

async function viewMine() {
  if (!requireLogin()) return;
  await syncPendingOrders();
  const [{ data: mine, error }, { data: boosts }] = await Promise.all([
    sb.from("listings").select("*").eq("seller_id", S.user.id).order("created_at", { ascending: false }),
    sb.from("boost_purchases").select("*").eq("user_id", S.user.id).in("status", ["paid"])
  ]);
  raise(error);
  const pendingBoost = new Set((boosts || []).map((b) => b.listing_id));
  const now = new Date();
  app.innerHTML = `
    <h1>Mes annonces</h1>
    <p class="lead">Suivez la validation de vos annonces et gérez leur visibilité.</p>
    ${S.profile?.payouts_enabled ? "" : `<div class="notice warn">Vos versements ne sont pas encore activés : les acheteurs ne peuvent pas payer vos articles. <a href="#/compte">Activer mes versements</a></div>`}
    ${mine.length ? `<div class="list">${mine.map((l) => {
      const z = zoneOf(l.price, l.initial_price);
      const st = STATUS[l.status];
      const boosted = l.boost_until && new Date(l.boost_until) > now;
      const fix = l.status === "changes" || l.status === "refused";
      const editable = !["reserved", "sold"].includes(l.status);
      return `<div class="item">
        <div class="ph" style="background-image:url('${photoUrl(l.photos[0])}')"></div>
        <div>
          <span class="status ${st[1]}">${st[0]}</span>
          ${boosted ? `<span class="status" style="background:var(--gold);margin-left:4px">★ ${BOOST_LABELS[l.boost_type]} jusqu'au ${date(l.boost_until)}</span>` : ""}
          ${pendingBoost.has(l.id) ? `<span class="status" style="background:#f4ead3;margin-left:4px">★ Mise en avant payée, active dès validation</span>` : ""}
          <div style="font-weight:700;margin-top:6px">${esc(l.title)}</div>
          <div class="muted" style="font-size:14px">${esc(l.category)} · ${esc(l.size)} · ${eur(l.price)} <span class="pill ${z}">-${discount(l.price, l.initial_price)} %</span></div>
          ${l.reasons.length && fix ? `<ul class="reasons">${l.reasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>` : ""}
          ${l.moderator_comment && fix ? `<p style="margin:6px 0 0;font-size:14px"><i>Message de l'équipe : « ${esc(l.moderator_comment)} »</i></p>` : ""}
        </div>
        <div class="actions">
          <a class="btn sm" href="#/annonce/${l.id}">Voir</a>
          ${editable ? `<a class="btn sm ${fix ? "primary" : ""}" href="#/modifier/${l.id}">${fix ? "Corriger" : "Modifier"}</a>` : ""}
          ${["approved", "pending"].includes(l.status) && !boosted && !pendingBoost.has(l.id) ? `<button class="btn sm" data-boost="${l.id}">★ Mettre en avant</button>` : ""}
          ${l.status === "withdrawn" ? `<button class="btn sm" data-repost="${l.id}">Remettre en ligne</button>` : ""}
          ${["approved", "pending", "changes"].includes(l.status) ? `<button class="btn sm" data-withdraw="${l.id}">Retirer</button>` : ""}
          ${editable ? `<button class="btn sm" data-del="${l.id}">Supprimer</button>` : ""}
        </div></div>`;
    }).join("")}</div>` : `<div class="empty">Vous n'avez pas encore d'annonce. <a href="#/vendre">Vendre un article</a></div>`}`;

  const byId = (id) => mine.find((l) => l.id === id);
  const on = (attr, fn) => app.querySelectorAll(`[data-${attr}]`).forEach((b) => b.onclick = () => fn(byId(b.dataset[attr])));
  on("withdraw", async (l) => { raise((await sb.from("listings").update({ status: "withdrawn" }).eq("id", l.id)).error); toast("Annonce retirée du catalogue"); render(); });
  on("repost", async (l) => { raise((await sb.from("listings").update({ status: "pending" }).eq("id", l.id)).error); toast("Annonce renvoyée en validation"); render(); });
  on("del", (l) => modal(`<h3>Supprimer cette annonce ?</h3><p>${esc(l.title)}</p><p class="muted" style="font-size:14px">Cette action est définitive.</p>`,
    [["Annuler"], ["Supprimer", "danger", async () => {
      raise((await sb.from("listings").delete().eq("id", l.id)).error);
      sb.storage.from("listing-photos").remove(l.photos);
      toast("Annonce supprimée"); render();
    }]]));
  on("boost", (l) => {
    const s = S.settings;
    modal(`<h3>Mettre en avant « ${esc(l.title)} »</h3>
      <div class="boosts">${[["search", s.boost_search_price], ["home", s.boost_home_price]].map(([k, p], i) => `<label class="boost"><input type="radio" name="mb" value="${k}" ${i ? "" : "checked"}>
        <span><b>${BOOST_LABELS[k]}</b><small>Pendant ${s.boost_days} jours${l.status === "pending" ? ", à partir de la validation" : ""}.</small></span><span class="p">${eur(p)}</span></label>`).join("")}</div>`,
      [["Annuler"], ["Payer", "primary", async (o) => {
        const { url } = await call("create-checkout", { type: "boost", listing_id: l.id, boost_type: o.querySelector("input[name=mb]:checked").value });
        location.href = url;
        return false;
      }]]);
  });
}

/* ============================================================
   Commandes : achats et ventes
   ============================================================ */
function steps(o) {
  const order = ["paid", "shipped", "completed"];
  const labels = { paid: "Payée", shipped: "Expédiée", completed: "Terminée" };
  if (!order.includes(o.status)) return `<span class="status ${o.status === "disputed" ? "st-changes" : "st-sold"}">${ORDER_STATUS[o.status]}</span>`;
  const idx = order.indexOf(o.status);
  return `<div class="order-steps">${order.map((s, i) => `<span class="${i < idx ? "done" : i === idx ? "now" : ""}">${labels[s]}</span>`).join("")}</div>`;
}
const addrHTML = (a) => a ? `<div class="addr"><b>Adresse de livraison</b><br>${[a.name, a.line1, a.line2, `${a.postal_code || ""} ${a.city || ""}`, a.country, a.phone]
  .filter((x) => x && x.trim()).map(esc).join("<br>")}</div>` : "";

async function viewOrders(kind) {
  if (!requireLogin()) return;
  await syncPendingOrders();
  const col = kind === "achats" ? "buyer_id" : "seller_id";
  const { data, error } = await sb.from("orders").select("*, listings(photos)").eq(col, S.user.id)
    .neq("status", "awaiting_payment").neq("status", "cancelled").order("created_at", { ascending: false });
  raise(error);
  const buyer = kind === "achats";
  app.innerHTML = `
    <h1>${buyer ? "Mes achats" : "Mes ventes"}</h1>
    <p class="lead">${buyer
      ? "Votre paiement est conservé par LAVRAISAP jusqu'à ce que vous confirmiez la bonne réception de l'article."
      : "Expédiez vite vos ventes et indiquez le numéro de suivi : vous êtes payé dès que l'acheteur confirme la réception."}</p>
    ${data.length ? `<div class="list">${data.map((o) => `<div class="item">
      <div class="ph" style="background-image:url('${photoUrl(o.listings?.photos?.[0])}')"></div>
      <div>
        ${steps(o)}
        <div style="font-weight:700;margin-top:4px">${esc(o.listing_title)}</div>
        <div class="muted" style="font-size:14px">Commande du ${date(o.paid_at || o.created_at)} ·
          ${buyer ? `payé ${eur(o.total)}` : `vous recevez ${eur(o.seller_amount)} <small>(${eur(o.total)} − commission ${eur(o.commission)})</small>`}</div>
        ${o.carrier ? `<p style="margin:6px 0 0;font-size:14px">Envoyé par <b>${esc(o.carrier)}</b>${o.tracking_number ? ` · suivi <b>${esc(o.tracking_number)}</b>` : ""} le ${date(o.shipped_at)}</p>` : ""}
        ${o.status === "disputed" ? `<p style="margin:6px 0 0;font-size:14px" class="err">Litige : « ${esc(o.dispute_reason)} ». L'équipe LAVRAISAP examine la situation.</p>` : ""}
        ${!buyer && o.status === "paid" ? addrHTML(o.shipping_address) : ""}
        ${buyer && o.status === "shipped" ? `<p class="muted" style="font-size:13px;margin:6px 0 0">Sans réponse de votre part, la commande sera clôturée automatiquement ${S.settings.auto_release_days} jours après l'expédition.</p>` : ""}
      </div>
      <div class="actions">
        ${buyer && ["paid", "shipped"].includes(o.status) ? `<button class="btn sm ok" data-confirm="${o.id}">J'ai reçu l'article</button>
          <button class="btn sm" data-dispute="${o.id}">Signaler un problème</button>` : ""}
        ${!buyer && o.status === "paid" ? `<button class="btn sm primary" data-ship="${o.id}">J'ai expédié</button>
          <button class="btn sm" data-cancel="${o.id}">Annuler la vente</button>` : ""}
        ${o.listing_id ? `<a class="btn sm" href="#/annonce/${o.listing_id}">Voir l'annonce</a>` : ""}
      </div></div>`).join("")}</div>`
    : `<div class="empty">${buyer ? "Vous n'avez encore rien acheté. <a href='#/catalogue'>Parcourir le catalogue</a>" : "Aucune vente pour le moment."}</div>`}`;

  const act = (attr, fn) => app.querySelectorAll(`[data-${attr}]`).forEach((b) => b.onclick = () => fn(b.dataset[attr]));
  act("confirm", (id) => modal(`<h3>Confirmer la réception ?</h3><p>Vérifiez que l'article correspond à l'annonce. Après confirmation, le vendeur est payé et la commande ne peut plus être contestée sur LAVRAISAP.</p>`,
    [["Pas encore"], ["Oui, tout est conforme", "ok", async () => { await call("order-action", { order_id: id, action: "confirm" }); toast("Merci ! Le vendeur va être payé."); render(); }]]));
  act("dispute", (id) => modal(`<h3>Signaler un problème</h3><p class="muted" style="font-size:14px">Colis non reçu, article non conforme ou abîmé… Le paiement du vendeur est suspendu pendant que l'équipe examine la situation.</p>
    <div class="field"><textarea id="dreason" maxlength="2000" placeholder="Décrivez le problème"></textarea></div>`,
    [["Annuler"], ["Envoyer", "danger", async (o) => {
      await call("order-action", { order_id: id, action: "dispute", reason: o.querySelector("#dreason").value });
      toast("Signalement envoyé à l'équipe"); render();
    }]]));
  act("ship", (id) => modal(`<h3>Expédition</h3>
    <div class="field"><label>Transporteur</label><select id="carrier"><option>La Poste / Colissimo</option><option>Mondial Relay</option><option>Chronopost</option><option>Relais Colis</option><option>DHL</option><option>UPS</option><option>Remise en main propre</option><option>Autre</option></select></div>
    <div class="field"><label>Numéro de suivi</label><input id="tracking" maxlength="80" placeholder="Facultatif, mais recommandé"></div>`,
    [["Annuler"], ["Valider", "primary", async (o) => {
      await call("order-action", { order_id: id, action: "ship", carrier: o.querySelector("#carrier").value, tracking_number: o.querySelector("#tracking").value });
      toast("L'acheteur est prévenu de l'expédition"); render();
    }]]));
  act("cancel", (id) => modal(`<h3>Annuler la vente ?</h3><p>L'acheteur sera intégralement remboursé et l'article remis en vente.</p>`,
    [["Retour"], ["Annuler la vente", "danger", async () => { await call("order-action", { order_id: id, action: "seller_cancel" }); toast("Vente annulée, acheteur remboursé"); render(); }]]));
}

/* ============================================================
   Messagerie
   ============================================================ */
let pollTimer = null;
async function viewMessages(convId) {
  if (!requireLogin()) return;
  const { data: convs, error } = await sb.from("conversations")
    .select("*, listings(id,title,photos,price), buyer:profiles!conversations_buyer_id_fkey(display_name), seller:profiles!conversations_seller_id_fkey(display_name)")
    .order("last_message_at", { ascending: false });
  raise(error);
  const other = (c) => c.buyer_id === S.user.id ? c.seller?.display_name : c.buyer?.display_name;
  const current = convs.find((c) => c.id === convId) || (window.innerWidth > 820 ? convs[0] : null);
  app.innerHTML = `
    <h1>Messages</h1>
    ${convs.length ? `<div class="convs">
      <div class="conv-list">${convs.map((c) => `<a href="#/messages/${c.id}" class="${current?.id === c.id ? "on" : ""}">
        <div class="ph" style="background-image:url('${photoUrl(c.listings?.photos?.[0])}')"></div>
        <div><b>${esc(other(c) || "Membre supprimé")}</b><small>${esc(c.listings?.title || "Annonce supprimée")} · ${date(c.last_message_at)}</small></div></a>`).join("")}</div>
      <div class="thread" id="thread">${current ? "" : `<div class="empty" style="margin:auto">Choisissez une conversation.</div>`}</div>
    </div>` : `<div class="empty">Aucune conversation. Posez une question depuis la page d'un article.</div>`}`;
  if (!current) return;

  const th = $("thread");
  th.innerHTML = `<div class="thread-head">${esc(other(current) || "")} · <a href="#/annonce/${current.listings?.id || ""}">${esc(current.listings?.title || "")}</a></div>
    <div class="thread-body" id="tbody"></div>
    <form class="thread-form" id="tform"><textarea id="tmsg" maxlength="2000" placeholder="Votre message…" required></textarea><button class="btn primary">Envoyer</button></form>`;
  let lastCount = -1;
  const load = async () => {
    const { data: msgs } = await sb.from("messages").select("*, offered:listings!messages_offered_listing_id_fkey(id,title,price,photos)")
      .eq("conversation_id", current.id).order("created_at");
    if (!msgs || !$("tbody")) return;
    if (msgs.length !== lastCount) {
      lastCount = msgs.length;
      // pas de retour à la ligne dans le gabarit : les bulles conservent les sauts de ligne du message
      $("tbody").innerHTML = msgs.map((m) => `<div class="bubble ${m.sender_id === S.user.id ? "me" : ""}">${esc(m.body)}${
        m.offered ? `<a class="swap" href="#/annonce/${m.offered.id}">⇄ Propose en échange : <b>${esc(m.offered.title)}</b> (${eur(m.offered.price)})</a>` : ""}<small>${dateTime(m.created_at)}</small></div>`).join("") ||
        `<p class="muted">Aucun message.</p>`;
      $("tbody").scrollTop = $("tbody").scrollHeight;
    }
    const unread = msgs.filter((m) => m.sender_id !== S.user.id && !m.read_at).map((m) => m.id);
    if (unread.length) {
      await sb.from("messages").update({ read_at: new Date().toISOString() }).in("id", unread);
      S.unread = Math.max(0, S.unread - unread.length); nav();
    }
  };
  $("tform").onsubmit = async (e) => {
    e.preventDefault();
    const body = $("tmsg").value.trim();
    if (!body) return;
    try { await sendMessage(current.id, body, null); $("tmsg").value = ""; await load(); }
    catch (err) { toast(err.message); }
  };
  await load();
  pollTimer = setInterval(load, 10000);
}

/* ============================================================
   Compte
   ============================================================ */
async function viewAccount(params) {
  if (!requireLogin()) return;
  // Demande l'état du dossier directement à Stripe, sans attendre son avis (webhook).
  let stripeStatus = null;
  if (S.profile?.has_stripe_account && (params.get("stripe") || !S.profile.payouts_enabled)) {
    try { stripeStatus = await call("connect-onboarding", { action: "status" }); await loadProfile(); } catch (e) { console.warn(e); }
  }
  const p = S.profile || {};
  const stripeNotice = !stripeStatus ? (params.get("stripe") === "retour"
      ? `<div class="notice warn">Votre dossier est en cours de vérification, ou il manque une information. Revenez dans quelques minutes, ou complétez votre dossier.</div>` : "")
    : !stripeStatus.details_submitted
      ? `<div class="notice warn">Votre dossier Stripe n'est pas terminé : cliquez sur « Compléter mon dossier » et allez jusqu'au bout.</div>`
    : stripeStatus.missing > 0
      ? `<div class="notice warn">Stripe demande encore ${stripeStatus.missing} information${stripeStatus.missing > 1 ? "s" : ""} : cliquez sur « Compléter mon dossier ».</div>`
    : `<div class="notice warn">Stripe vérifie votre dossier. Cela prend en général quelques minutes : revenez sur cette page un peu plus tard.</div>`;
  app.innerHTML = `
    <h1>Mon compte</h1>
    <div class="form" style="grid-template-columns:1fr 1fr">
      <div style="display:grid;gap:18px">
        <div class="panel">
          <h3 style="margin-top:0">Profil</h3>
          <div class="field"><label>Adresse e-mail</label><input value="${esc(p.email)}" disabled></div>
          <div class="field"><label for="dname">Nom affiché</label><input id="dname" maxlength="40" value="${esc(p.display_name)}"></div>
          <button class="btn" id="saveName">Enregistrer</button>
        </div>
        <div class="panel">
          <h3 style="margin-top:0">Mot de passe</h3>
          <div class="field"><label for="npw">Nouveau mot de passe</label><input id="npw" type="password" minlength="8" autocomplete="new-password"></div>
          <button class="btn" id="savePw">Changer le mot de passe</button>
        </div>
      </div>
      <div style="display:grid;gap:18px">
        <div class="panel">
          <h3 style="margin-top:0">Versements</h3>
          ${p.payouts_enabled
            ? `<p>✅ Vos versements sont activés : vous êtes payé sur votre compte bancaire après chaque vente.</p>
               <button class="btn" id="stripeDash">Voir mes versements</button>`
            : `<p>Pour recevoir l'argent de vos ventes, notre partenaire de paiement Stripe doit vérifier votre identité (obligation légale) et enregistrer votre RIB.</p>
               ${stripeNotice}
               <button class="btn primary" id="stripeStart">${p.has_stripe_account ? "Compléter mon dossier" : "Activer mes versements"}</button>`}
        </div>
        <div class="panel">
          <h3 style="margin-top:0">Mes données</h3>
          <p class="muted" style="font-size:14px">Conformément au RGPD, vous pouvez télécharger vos données ou supprimer votre compte.
            <a href="confidentialite.html">Politique de confidentialité</a></p>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn" id="export">Télécharger mes données</button>
            <button class="btn danger" id="delete">Supprimer mon compte</button>
          </div>
        </div>
        <button class="btn" id="logout">Se déconnecter</button>
      </div>
    </div>`;
  $("saveName").onclick = async () => {
    const v = $("dname").value.trim();
    if (v.length < 2) return toast("Nom trop court");
    raise((await sb.from("profiles").update({ display_name: v }).eq("id", S.user.id)).error);
    await loadProfile(); nav(); toast("Nom enregistré");
  };
  $("savePw").onclick = async () => {
    const v = $("npw").value;
    if (v.length < 8) return toast("8 caractères minimum");
    raise((await sb.auth.updateUser({ password: v })).error);
    $("npw").value = ""; toast("Mot de passe changé");
  };
  if ($("stripeStart")) $("stripeStart").onclick = async (e) => {
    e.target.disabled = true; e.target.innerHTML = `<span class="spinner"></span>`;
    try { const { url } = await call("connect-onboarding", { action: "start" }); location.href = url; }
    catch (err) { toast(err.message); e.target.disabled = false; e.target.textContent = "Réessayer"; }
  };
  if ($("stripeDash")) $("stripeDash").onclick = async () => {
    try { const { url } = await call("connect-onboarding", { action: "dashboard" }); window.open(url, "_blank"); } catch (err) { toast(err.message); }
  };
  $("export").onclick = async () => {
    const { data, error } = await sb.rpc("export_my_data");
    raise(error);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    a.download = `lavraisap-mes-donnees-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  };
  $("delete").onclick = () => modal(`<h3>Supprimer mon compte</h3>
    <p>Vos annonces, photos, messages et votre profil seront définitivement effacés. Les commandes passées sont conservées de façon anonyme (obligation comptable).</p>
    <div class="field"><label>Tapez <b>SUPPRIMER</b> pour confirmer</label><input id="delc"></div>`,
    [["Annuler"], ["Supprimer définitivement", "danger", async (o) => {
      await call("delete-account", { confirm: o.querySelector("#delc").value.trim() });
      await sb.auth.signOut();
      toast("Votre compte a été supprimé.");
      location.hash = "#/";
    }]]);
  $("logout").onclick = async () => { await sb.auth.signOut(); location.hash = "#/"; };
}

/* ============================================================
   Connexion, inscription, mot de passe
   ============================================================ */
function viewLogin() {
  if (S.user) { location.hash = "#/"; return; }
  app.innerHTML = `<div class="auth panel">
    <h1>Connexion</h1>
    <form id="f">
      <div class="field"><label for="email">Adresse e-mail</label><input id="email" type="email" autocomplete="email" required></div>
      <div class="field"><label for="pw">Mot de passe</label><input id="pw" type="password" autocomplete="current-password" required></div>
      <div id="ferr"></div>
      <button class="btn primary" style="width:100%">Se connecter</button>
    </form>
    <p style="text-align:center"><a href="#/mot-de-passe">Mot de passe oublié ?</a></p>
    <p style="text-align:center">Pas encore de compte ? <a href="#/inscription">Créer un compte</a></p></div>`;
  $("f").onsubmit = async (e) => {
    e.preventDefault();
    const { error } = await sb.auth.signInWithPassword({ email: $("email").value.trim(), password: $("pw").value });
    if (error) { $("ferr").innerHTML = `<p class="err">${esc(translate(error.message))}</p>`; return; }
    const next = sessionStorage.getItem("after_login") || "#/";
    sessionStorage.removeItem("after_login");
    location.hash = next;
  };
}

function viewSignup() {
  if (S.user) { location.hash = "#/"; return; }
  app.innerHTML = `<div class="auth panel">
    <h1>Créer un compte</h1>
    <form id="f">
      <div class="field"><label for="dname">Nom affiché</label><input id="dname" maxlength="40" required placeholder="Ex. : Awa K."><small>Visible des autres membres.</small></div>
      <div class="field"><label for="email">Adresse e-mail</label><input id="email" type="email" autocomplete="email" required></div>
      <div class="field"><label for="pw">Mot de passe</label><input id="pw" type="password" minlength="8" autocomplete="new-password" required><small>8 caractères minimum.</small></div>
      <label style="display:flex;gap:8px;align-items:flex-start;font-size:14px;margin-bottom:14px"><input type="checkbox" id="cgu" required>
        <span>J'ai 18 ans ou plus, et j'accepte les <a href="cgu.html" target="_blank">conditions générales</a> et la <a href="confidentialite.html" target="_blank">politique de confidentialité</a>.</span></label>
      <div id="ferr"></div>
      <button class="btn primary" style="width:100%">Créer mon compte</button>
    </form>
    <p style="text-align:center">Déjà inscrit ? <a href="#/connexion">Se connecter</a></p></div>`;
  $("f").onsubmit = async (e) => {
    e.preventDefault();
    const { data, error } = await sb.auth.signUp({
      email: $("email").value.trim(), password: $("pw").value,
      options: { data: { display_name: $("dname").value.trim() }, emailRedirectTo: location.origin + location.pathname }
    });
    if (error) { $("ferr").innerHTML = `<p class="err">${esc(translate(error.message))}</p>`; return; }
    if (data.session) { location.hash = sessionStorage.getItem("after_login") || "#/"; return; }
    app.innerHTML = `<div class="auth panel"><h1>Vérifiez vos e-mails</h1>
      <p>Nous avons envoyé un lien de confirmation à <b>${esc($("email")?.value || "votre adresse")}</b>. Cliquez dessus pour activer votre compte.</p></div>`;
  };
}

function viewForgot() {
  app.innerHTML = `<div class="auth panel">
    <h1>Mot de passe oublié</h1>
    <form id="f"><div class="field"><label for="email">Adresse e-mail</label><input id="email" type="email" required></div>
    <button class="btn primary" style="width:100%">Recevoir un lien</button></form></div>`;
  $("f").onsubmit = async (e) => {
    e.preventDefault();
    await sb.auth.resetPasswordForEmail($("email").value.trim(), { redirectTo: location.origin + location.pathname });
    app.innerHTML = `<div class="auth panel"><h1>E-mail envoyé</h1><p>Si un compte existe avec cette adresse, vous allez recevoir un lien pour choisir un nouveau mot de passe.</p></div>`;
  };
}

function viewNewPassword() {
  app.innerHTML = `<div class="auth panel">
    <h1>Nouveau mot de passe</h1>
    <form id="f"><div class="field"><label for="pw">Nouveau mot de passe</label><input id="pw" type="password" minlength="8" autocomplete="new-password" required></div>
    <div id="ferr"></div><button class="btn primary" style="width:100%">Enregistrer</button></form></div>`;
  $("f").onsubmit = async (e) => {
    e.preventDefault();
    const { error } = await sb.auth.updateUser({ password: $("pw").value });
    if (error) { $("ferr").innerHTML = `<p class="err">${esc(translate(error.message))}</p>`; return; }
    toast("Mot de passe enregistré"); location.hash = "#/";
  };
}

async function viewPayment(result, params) {
  if (result === "ok" && params.get("session_id") && S.user) {
    app.innerHTML = `<div class="empty"><span class="spinner"></span> Vérification du paiement…</div>`;
    try { await call("create-checkout", { type: "sync", session_id: params.get("session_id") }); } catch (e) { console.warn(e); }
  }
  if (result === "ok") {
    const order = params.get("type") === "order";
    app.innerHTML = `<div class="panel" style="max-width:560px;margin:30px auto;text-align:center">
      <h1>✅ Paiement réussi</h1>
      <p>${order ? "Merci pour votre achat ! Le vendeur est prévenu et va expédier l'article. Vous recevez un e-mail de confirmation."
        : "Votre mise en avant est enregistrée. Elle démarre dès que votre annonce est validée par l'équipe."}</p>
      <a class="btn primary" href="#/${order ? "achats" : "mes-annonces"}">${order ? "Suivre ma commande" : "Mes annonces"}</a></div>`;
  } else {
    const id = params.get("annonce");
    app.innerHTML = `<div class="panel" style="max-width:560px;margin:30px auto;text-align:center">
      <h1>Paiement annulé</h1><p>Aucun montant n'a été débité. L'article reste réservé quelques minutes, puis il est remis en vente.</p>
      ${id ? `<a class="btn" href="#/annonce/${esc(id)}">Retour à l'article</a>` : ""}</div>`;
  }
}

/* ============================================================
   Modération (équipe)
   ============================================================ */
async function viewModeration(tab, id) {
  if (!requireLogin()) return;
  if (!isAdmin()) { app.innerHTML = `<div class="empty">Espace réservé à l'équipe LAVRAISAP.</div>`; return; }
  tab = tab || "annonces";
  const [pend, reps, disp, open] = await Promise.all([
    sb.from("listing_cards").select("*").eq("status", "pending").order("updated_at"),
    sb.from("reports").select("*, listings(id,title,status,photos)").eq("status", "open").order("created_at"),
    sb.from("orders").select("*").eq("status", "disputed").order("created_at"),
    sb.from("orders").select("*").in("status", ["paid", "shipped"]).order("paid_at")
  ]);
  [pend, reps, disp, open].forEach((r) => raise(r.error));
  app.innerHTML = `
    <h1>Modération</h1>
    <div class="tabs">
      <a href="#/moderation/annonces" class="${tab === "annonces" ? "on" : ""}">Annonces en attente (${pend.data.length})</a>
      <a href="#/moderation/signalements" class="${tab === "signalements" ? "on" : ""}">Signalements (${reps.data.length})</a>
      <a href="#/moderation/litiges" class="${tab === "litiges" ? "on" : ""}">Litiges (${disp.data.length})</a>
      <a href="#/moderation/commandes" class="${tab === "commandes" ? "on" : ""}">Commandes en cours (${open.data.length})</a>
    </div>
    <div id="modbody"></div>`;
  const body = $("modbody");

  if (tab === "annonces") {
    const list = pend.data;
    const cur = list.find((l) => l.id === id) || list[0];
    if (!cur) { body.innerHTML = `<div class="empty">🎉 Toutes les annonces ont été traitées.</div>`; return; }
    const z = zoneOf(cur.price, cur.initial_price);
    body.innerHTML = `
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px">${list.map((l) =>
        `<a class="btn sm ${l.id === cur.id ? "primary" : ""}" href="#/moderation/annonces/${l.id}">${esc(l.title)}</a>`).join("")}</div>
      <div class="mod">
        <div class="panel">
          <div class="gallery">${cur.photos.map((p, i) => `<div data-zoom="${i}" style="background-image:url('${photoUrl(p)}')"></div>`).join("")}</div>
          ${cur.photo_min_side && cur.photo_min_side < MIN_PHOTO_SIDE ? `<p class="err">⚠ Au moins une photo est en basse résolution (${cur.photo_min_side} px).</p>` : ""}
          <h2 style="margin-top:16px">${esc(cur.title)}</h2>
          <dl class="kv">
            <dt>Vendeur</dt><dd>${esc(cur.seller_name)} ${cur.seller_can_receive ? "" : `<small class="muted">(versements non activés)</small>`}</dd>
            <dt>Catégorie</dt><dd>${esc(cur.category)}</dd>
            <dt>Taille / état</dt><dd>${esc(cur.size)} · ${esc(cur.condition)}</dd>
            <dt>Prix initial</dt><dd>${eur(cur.initial_price)}</dd>
            <dt>Prix de vente</dt><dd>${eur(cur.price)} <span class="pill ${z}">-${discount(cur.price, cur.initial_price)} % · ${ZONE_TEXT[z]}</span></dd>
            <dt>Livraison</dt><dd>${eur(cur.shipping_price)}</dd>
            <dt>Échange</dt><dd>${cur.exchange ? "Oui" : "Non"}</dd>
            <dt>Envoyée le</dt><dd>${dateTime(cur.updated_at)}</dd>
          </dl>
          <div class="desc" style="margin-top:12px">${esc(cur.description)}</div>
        </div>
        <div class="panel">
          <h3 style="margin-top:0">Décision</h3>
          <button class="btn ok" id="approve" style="width:100%;padding:12px">✓ Valider et publier</button>
          ${reasonChecks()}
          <div class="field" style="margin-top:12px"><label for="comment">Message au vendeur (facultatif)</label>
            <textarea id="comment" maxlength="2000" placeholder="Conseils pour améliorer l'annonce…"></textarea></div>
          <div id="modErr"></div>
          <div style="display:flex;gap:8px">
            <button class="btn warn" id="changes" style="flex:1">Demander une modification</button>
            <button class="btn danger" id="refuse" style="flex:1">Refuser</button>
          </div>
        </div>
      </div>`;
    body.querySelectorAll("[data-zoom]").forEach((d) => d.onclick = () => modal(`<img src="${photoUrl(cur.photos[d.dataset.zoom])}" alt="">`, [["Fermer"]], "img"));
    const decide = async (decision, btn) => {
      const reasons = [...body.querySelectorAll(".checks input:checked")].map((c) => c.value);
      btn.disabled = true;
      try {
        await call("moderate", { listing_id: cur.id, decision, reasons, comment: $("comment").value });
        toast({ approve: "Annonce publiée", changes: "Demande de modification envoyée", refuse: "Annonce refusée" }[decision]);
        const next = list.find((l) => l.id !== cur.id);
        location.hash = next ? "#/moderation/annonces/" + next.id : "#/moderation/annonces";
        if (!next) render();
      } catch (e) { $("modErr").innerHTML = `<p class="err">${esc(e.message)}</p>`; btn.disabled = false; }
    };
    $("approve").onclick = (e) => decide("approve", e.target);
    $("changes").onclick = (e) => decide("changes", e.target);
    $("refuse").onclick = (e) => decide("refuse", e.target);
    return;
  }

  if (tab === "signalements") {
    body.innerHTML = reps.data.length ? `<div class="list">${reps.data.map((r) => `<div class="item">
      <div class="ph" style="background-image:url('${photoUrl(r.listings?.photos?.[0])}')"></div>
      <div><b>${esc(r.listings?.title || "Annonce supprimée")}</b> <span class="status ${STATUS[r.listings?.status]?.[1] || ""}">${STATUS[r.listings?.status]?.[0] || ""}</span>
        <p style="margin:6px 0">« ${esc(r.reason)} »</p><small class="muted">${dateTime(r.created_at)}</small></div>
      <div class="actions">
        ${r.listings ? `<a class="btn sm" href="#/annonce/${r.listings.id}" target="_blank">Voir</a>` : ""}
        ${r.listings?.status === "approved" ? `<button class="btn sm danger" data-unpub="${r.id}">Retirer l'annonce</button>` : ""}
        <button class="btn sm" data-close="${r.id}">Classer</button>
      </div></div>`).join("")}</div>` : `<div class="empty">Aucun signalement ouvert.</div>`;
    body.querySelectorAll("[data-close]").forEach((b) => b.onclick = async () => {
      await call("moderate", { action: "close_report", report_id: b.dataset.close }); toast("Signalement classé"); render();
    });
    body.querySelectorAll("[data-unpub]").forEach((b) => b.onclick = () => {
      const r = reps.data.find((x) => x.id === b.dataset.unpub);
      modal(`<h3>Retirer « ${esc(r.listings.title)} »</h3>${reasonChecks()}
        <div class="field" style="margin-top:12px"><label>Message au vendeur</label><textarea id="ucomment">${esc(r.reason)}</textarea></div>`,
        [["Annuler"], ["Retirer", "danger", async (o) => {
          await call("moderate", { action: "unpublish", listing_id: r.listings.id,
            reasons: [...o.querySelectorAll(".checks input:checked")].map((c) => c.value), comment: o.querySelector("#ucomment").value });
          await call("moderate", { action: "close_report", report_id: r.id });
          toast("Annonce retirée, vendeur prévenu"); render();
        }]]);
    });
    return;
  }

  const orders = tab === "litiges" ? disp.data : open.data;
  body.innerHTML = orders.length ? `<div class="list">${orders.map((o) => `<div class="item" style="grid-template-columns:1fr auto">
    <div>${steps(o)}<b>${esc(o.listing_title)}</b>
      <div class="muted" style="font-size:14px">${eur(o.total)} payé le ${date(o.paid_at)} · vendeur ${eur(o.seller_amount)} · commission ${eur(o.commission)}</div>
      ${o.carrier ? `<div style="font-size:14px">Expédié par ${esc(o.carrier)} ${o.tracking_number ? `(${esc(o.tracking_number)})` : ""} le ${date(o.shipped_at)}</div>` : ""}
      ${o.dispute_reason ? `<p class="err" style="margin:6px 0 0">« ${esc(o.dispute_reason)} »</p>` : ""}</div>
    <div class="actions">
      <button class="btn sm ok" data-release="${o.id}">Payer le vendeur</button>
      <button class="btn sm danger" data-refund="${o.id}">Rembourser l'acheteur</button>
    </div></div>`).join("")}</div>` : `<div class="empty">Rien à traiter.</div>`;
  body.querySelectorAll("[data-release]").forEach((b) => b.onclick = () => modal(`<h3>Payer le vendeur ?</h3><p>La commande sera clôturée et l'argent versé au vendeur.</p>`,
    [["Annuler"], ["Payer le vendeur", "ok", async () => { await call("order-action", { order_id: b.dataset.release, action: "release" }); toast("Vendeur payé"); render(); }]]));
  body.querySelectorAll("[data-refund]").forEach((b) => b.onclick = () => modal(`<h3>Rembourser l'acheteur ?</h3><p>L'acheteur sera intégralement remboursé et l'article remis en vente.</p>`,
    [["Annuler"], ["Rembourser", "danger", async () => { await call("order-action", { order_id: b.dataset.refund, action: "refund" }); toast("Acheteur remboursé"); render(); }]]));
}

function reasonChecks() {
  return `<div class="checks" style="margin-top:16px">
    <h4>Problèmes de photo</h4>${REASONS.photo.map((r) => `<label><input type="checkbox" value="${esc(r)}"> ${esc(r)}</label>`).join("")}
    <h4>Autres éléments</h4>${REASONS.other.map((r) => `<label><input type="checkbox" value="${esc(r)}"> ${esc(r)}</label>`).join("")}</div>`;
}

/* ============================================================
   Routeur
   ============================================================ */
function route() {
  const [path, query] = location.hash.replace(/^#\/?/, "").split("?");
  const [page = "", a, b] = path.split("/");
  return { page, a, b, params: new URLSearchParams(query || "") };
}

let rendering = 0;
async function render() {
  clearInterval(pollTimer);
  const ticket = ++rendering;
  const { page, a, b, params } = route();
  nav();
  loading();
  const routes = {
    "": viewHome, catalogue: viewCatalogue, "bonnes-affaires": viewDeals,
    annonce: () => viewDetail(a), vendre: () => viewSell(), modifier: () => viewSell(a),
    "mes-annonces": viewMine, achats: () => viewOrders("achats"), ventes: () => viewOrders("ventes"),
    messages: () => viewMessages(a), compte: () => viewAccount(params), moderation: () => viewModeration(a, b),
    connexion: viewLogin, inscription: viewSignup, "mot-de-passe": viewForgot, "nouveau-mot-de-passe": viewNewPassword,
    paiement: () => viewPayment(a, params)
  };
  try {
    await (routes[page] || viewHome)();
  } catch (e) {
    if (ticket === rendering) fail(e);
  }
  if (ticket === rendering && !["messages"].includes(page)) window.scrollTo(0, 0);
}

let started = false;
sb.auth.onAuthStateChange((event, session) => {
  const changed = (session?.user?.id || null) !== (S.user?.id || null);
  S.user = session?.user ?? null;
  if (event === "PASSWORD_RECOVERY") {
    location.hash = "#/nouveau-mot-de-passe";
  }
  if (started && changed) {
    // Appels Supabase hors du rappel (recommandation de supabase-js)
    setTimeout(async () => { await loadProfile(); render(); }, 0);
  }
});

window.addEventListener("hashchange", render);

(async () => {
  const { data } = await sb.auth.getSession();
  S.user = data.session?.user ?? null;
  await Promise.all([loadSettings(), loadProfile()]);
  started = true;
  render();
})();
