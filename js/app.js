import { api, identity, isDemo, resizeImage, searchAddress, DEFAULT_CATS } from "./api.js?v=26";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const STATUS = { onerildi: "Önerildi", cekildi: "Çekildi", iptal: "İptal" };
const ANKARA = { lat: 39.9208, lng: 32.8541 };
const BOUNDS = { latMin: 39.0, latMax: 40.8, lngMin: 31.0, lngMax: 34.0 };
const MAX_PHOTOS = 10; // bir kişinin bir merdivene ekleyebileceği fotoğraf sayısı
// Geçici olarak kapatılan özellikler: true yapınca geri gelir (veriler silinmedi, yalnızca gizli).
//  rsvp: "Katılacağım", katılımcı listesi, kontenjan, "Katıldıklarım" filtresi
//  detailPhotoUpload: merdivenin sayfasından fotoğraf yükleme (yükleme + Ekle ve Fotoğraflar sekmesinden yapılır)
const FEATURES = { rsvp: false, detailPhotoUpload: true };

const state = { places: [], loaded: false, cats: DEFAULT_CATS.map((c) => ({ ...c })), codeRequired: false, cat: "", q: "", status: "aktif", when: "", mine: false, mineP: false, view: "list", detailId: null, bulk: false, sel: new Set() };

// ------------------------------------------------------------------ kategoriler (düzenlenebilir, iki seviyeli)
const safeColor = (c) => (/^#[0-9a-f]{6}$/i.test(c || "") ? c : "");
const catById = (id) => state.cats.find((c) => c.id === id);
const catRoots = () => state.cats.filter((c) => !c.parent_id);
const catChildren = (id) => state.cats.filter((c) => c.parent_id === id);
function catLabel(id) {
  const c = catById(id);
  if (!c) return "Kategorisiz";
  const p = c.parent_id && catById(c.parent_id);
  return p ? `${p.name} › ${c.name}` : c.name;
}
const catColor = (id) => { const c = catById(id); return safeColor(c?.color) || safeColor(catById(c?.parent_id)?.color) || "#6b7280"; };
// Seçili kategori bir ana kategoriyse altkategorilerindeki yerler de dahil edilir.
const inCat = (p, sel) => !sel || p.category === sel || catById(p.category)?.parent_id === sel;
const canEditCat = (c) => isAdmin() || identity.mine("categories").has(c.id);
const myPhotoIds = () => identity.mine("photos");
// Fotoğrafı yalnızca yükleyen cihaz ya da yönetici silebilir (asıl denetimi sunucu yapar).
// Bu cihazın "benim" listesinde yoksa bile, "Fotoğrafı çeken" adı bu cihazdaki adınla aynıysa düğme gösterilir;
// başka cihazdan yüklenmişse sunucu reddeder ve açıklayıcı bir mesaj çıkar.
const sameName = (a, b) => { const n = (s) => String(s || "").toLocaleLowerCase("tr").replace(/\s+/g, " ").trim(); return !!n(a) && n(a) === n(b); };
// "Benim fotoğrafım": bu cihazın listesinde olan ya da "Fotoğrafı çeken" adı bu cihazdaki adla aynı olan
const isMyPhoto = (ph) => myPhotoIds().has(ph.id) || sameName(ph.photographer, profileName());
const canDeletePhoto = (ph) => isAdmin() || isMyPhoto(ph);
const photoById = (id) => state.places.flatMap((p) => p.place_photos || []).find((ph) => ph.id === id);

// ------------------------------------------------------------------ yardımcılar
const pad = (n) => String(n).padStart(2, "0");
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const fmtDate = (s) => !s ? "Tarih belirlenmedi" : new Date(s + "T00:00:00").toLocaleDateString("tr-TR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const fmtShort = (s) => !s ? "Tarih belirlenmedi" : new Date(s + "T00:00:00").toLocaleDateString("tr-TR", { day: "numeric", month: "short", year: "numeric" });
const isAdmin = () => !!identity.admin();
const canEdit = (p) => isAdmin() || identity.mine("places").has(p.id);
const byDate = (a, b) => (a.planned_date || "9999").localeCompare(b.planned_date || "9999");
const fullName = (a) => `${a.first_name} ${a.last_name}`;
const inBounds = (lat, lng) => lat >= BOUNDS.latMin && lat <= BOUNDS.latMax && lng >= BOUNDS.lngMin && lng <= BOUNDS.lngMax;
const hhmm = (t) => (t ? String(t).slice(0, 5) : "");
const daysUntil = (s) => Math.round((new Date(s + "T00:00:00") - new Date(todayStr() + "T00:00:00")) / 864e5);
const fmtStamp = (s) => new Date(s).toLocaleString("tr-TR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const dirUrl = (p) => `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`;
const shareUrl = (p) => location.origin + location.pathname + "#yer=" + p.id;
const profileName = () => { const p = identity.profile(); return p.author || [p.first, p.last].filter(Boolean).join(" "); };
// Ad bir kez girilir, tüm formlarda kullanılır. Katılım formu için son kelime soyad sayılır.
const splitName = (full) => { const w = String(full || "").trim().split(/\s+/).filter(Boolean); return w.length > 1 ? { first: w.slice(0, -1).join(" "), last: w[w.length - 1] } : { first: w[0] || "", last: "" }; };
function rememberName(full) {
  full = String(full || "").trim().replace(/\s+/g, " ");
  if (full.length < 2) return;
  identity.setProfile({ ...identity.profile(), author: full, ...splitName(full) });
  updateMeUi();
}
function updateMeUi() { const n = profileName(); $("#btn-me").textContent = n ? `👤 ${n} · değiştir` : "👤 Adını yaz"; }

// ---- Takvim (.ics / Google Takvim) ve paylaşma
// Türkiye yıl boyu UTC+3 olduğundan saatli etkinlikler UTC'ye sabit farkla çevrilir.
function eventTimes(p) {
  const [y, m, d] = p.planned_date.split("-").map(Number);
  if (p.meet_time) {
    const [hh, mm] = hhmm(p.meet_time).split(":").map(Number);
    const fmt = (ms) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const start = Date.UTC(y, m - 1, d, hh - 3, mm);
    return { allDay: false, start: fmt(start), end: fmt(start + 2 * 3600e3) };
  }
  return { allDay: true, start: p.planned_date.replace(/-/g, ""), end: new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10).replace(/-/g, "") };
}
function eventInfo(p) {
  const loc = [p.name, p.address, p.district].filter(Boolean).join(", ");
  const details = [p.meet_point && "Buluşma: " + p.meet_point, p.info, p.notes, "Yol tarifi: " + dirUrl(p), "Detay: " + shareUrl(p)].filter(Boolean).join("\n");
  return { title: "Merdiven çekimi: " + p.name, loc, details };
}
function googleCalUrl(p) {
  const t = eventTimes(p), e = eventInfo(p);
  return "https://calendar.google.com/calendar/render?action=TEMPLATE&text=" + encodeURIComponent(e.title) +
    `&dates=${t.start}/${t.end}&details=` + encodeURIComponent(e.details) + "&location=" + encodeURIComponent(e.loc);
}
function downloadIcs(p) {
  const t = eventTimes(p), e = eventInfo(p);
  const x = (s) => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const when = t.allDay ? [`DTSTART;VALUE=DATE:${t.start}`, `DTEND;VALUE=DATE:${t.end}`] : [`DTSTART:${t.start}`, `DTEND:${t.end}`];
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Ankara Merdivenleri//TR", "CALSCALE:GREGORIAN", "BEGIN:VEVENT",
    `UID:${p.id}@ankara-merdivenleri`, `DTSTAMP:${stamp}`, ...when, `SUMMARY:${x(e.title)}`, `LOCATION:${x(e.loc)}`,
    `GEO:${p.lat};${p.lng}`, `DESCRIPTION:${x(e.details)}`, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar;charset=utf-8" }));
  a.download = "ankara-merdivenleri.ics"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function sharePlace(p) {
  const url = shareUrl(p);
  const text = p.planned_date ? `${p.name} · ${fmtShort(p.planned_date)}${p.meet_time ? " " + hhmm(p.meet_time) : ""}` : p.name;
  if (navigator.share) {
    try { await navigator.share({ title: p.name, text, url }); return; } catch (e) { if (e.name === "AbortError") return; }
  }
  try { await navigator.clipboard.writeText(text + "\n" + url); toast("Bağlantı kopyalandı"); }
  catch { toast("Bağlantı kopyalanamadı: " + url, true); }
}

let toastTimer;
function toast(msg, isError = false) {
  const t = $("#toast");
  t.textContent = msg; t.className = "toast" + (isError ? " error" : ""); t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), isError ? 5000 : 2800);
}
function showError(el, msg) {
  el.textContent = msg; el.hidden = false;
  // Hata, form uzun olduğunda kaydırmadan görünsün
  el.scrollIntoView({ block: "nearest", behavior: "smooth" });
}
function hideError(el) { el.hidden = true; el.textContent = ""; }

// Çizgi (outline) simgeler: Instagram / Google Fotoğraflar'daki gibi tanıdık çöp kutusu
const svgIcon = (inner, size = 20) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
const ICON_TRASH = (size) => svgIcon('<path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/>', size);

// Onay penceresi (alttan açılan "Silinsin mi?" kutusu); true = onaylandı
function askConfirm(title, text, okLabel = "Sil") {
  return new Promise((resolve) => {
    const d = $("#dlg-confirm"); let ok = false;
    $("#cf-title").textContent = title; $("#cf-text").textContent = text; $("#cf-ok").textContent = okLabel;
    $("#cf-ok").onclick = () => { ok = true; d.close(); };
    $("#cf-no").onclick = () => d.close();
    d.addEventListener("close", () => resolve(ok), { once: true });
    d.showModal();
  });
}

// İki aşamalı onay (tarayıcı confirm() yerine)
function armed(btn, label, run) {
  if (btn.dataset.armed) { clearTimeout(+btn.dataset.armed); delete btn.dataset.armed; btn.textContent = btn.dataset.label; run(); return; }
  btn.dataset.label = btn.textContent; btn.textContent = label;
  btn.dataset.armed = setTimeout(() => { delete btn.dataset.armed; btn.textContent = btn.dataset.label; }, 4000);
}

// ------------------------------------------------------------------ ana harita
let map, markerLayer, mapNeedsFit = false;
function initMap() {
  map = L.map("map", { zoomControl: true }).setView([ANKARA.lat, ANKARA.lng], 11);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  markerLayer = L.layerGroup().addTo(map);
  new ResizeObserver(() => {
    map.invalidateSize();
    // Harita gizliyken (mobilde Merdivenler sekmesi) sığdırma yapılamaz; görünür olunca yapılır.
    if (mapNeedsFit && $("#map").clientWidth > 0) { mapNeedsFit = false; render(true); }
  }).observe($("#map"));
}
// cls "cat" ise pin kategorinin rengiyle çizilir; "cekildi"/"iptal" durum renkleri kategoriden önceliklidir.
const pinIcon = (cls, color) => L.divIcon({
  className: "pin-wrap", html: `<div class="pin ${cls}"${cls === "cat" && safeColor(color) ? ` style="background:${safeColor(color)}"` : ""}></div>`,
  iconSize: [26, 26], iconAnchor: [13, 30],
});
const pinClass = (p) => (p.status === "cekildi" ? "cekildi" : p.status === "iptal" ? "iptal" : "cat");

// ------------------------------------------------------------------ filtre + çizim
function filtered() {
  const q = state.q.trim().toLocaleLowerCase("tr");
  const mine = identity.mine("attendees");
  const myPlaces = identity.mine("places");
  const today = todayStr();
  return state.places.filter((p) => {
    if (state.mineP && !myPlaces.has(p.id)) return false;
    if (!inCat(p, state.cat)) return false;
    if (state.status === "aktif") { if (p.status === "iptal") return false; }
    else if (state.status && p.status !== state.status) return false;
    const isPast = !!p.planned_date && p.planned_date < today;
    if (state.when === "upcoming" && isPast) return false;
    if (state.when === "past" && !isPast) return false;
    if (state.mine && !p.attendees.some((a) => mine.has(a.id))) return false;
    if (q) {
      const hay = [p.name, p.district, p.address, p.author_name, ...p.attendees.map(fullName)].join(" ").toLocaleLowerCase("tr");
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function updateFilterBadge() {
  const n = (state.status !== "aktif" ? 1 : 0) + (state.when ? 1 : 0) + (state.mine ? 1 : 0) + (state.mineP ? 1 : 0);
  $("#btn-filters").textContent = n ? `Filtre (${n})` : "Filtre";
}

function render(fit = false) {
  updateFilterBadge();
  const list = filtered();
  renderMap(list, fit);
  renderList(list);
  if (state.view === "photos") renderGallery();
}

function renderMap(list, fit) {
  markerLayer.clearLayers();
  for (const p of list) {
    L.marker([p.lat, p.lng], { icon: pinIcon(pinClass(p), catColor(p.category)), title: p.name, keyboard: true })
      .on("click", () => openDetail(p.id)).addTo(markerLayer);
  }
  if (fit && list.length && $("#map").clientWidth === 0) mapNeedsFit = true;
  else if (fit && list.length) {
    map.fitBounds(L.latLngBounds(list.map((p) => [p.lat, p.lng])), { padding: [40, 40], maxZoom: 15 });
  }
}

function cardHtml(p) {
  const mine = identity.mine("places").has(p.id);
  const n = p.attendees.length;
  const cap = p.max_attendees ? `${n}/${p.max_attendees}` : String(n);
  const dd = p.planned_date && p.status === "onerildi" ? daysUntil(p.planned_date) : -1;
  const soon = dd >= 0 && dd <= 7 ? (dd === 0 ? "Bugün" : dd === 1 ? "Yarın" : `${dd} gün sonra`) : "";
  const sel = state.bulk && state.sel.has(p.id);
  const photos = p.place_photos || [];
  // Kapak: en son yüklenen fotoğrafın küçük önizlemesi (yoksa özgün dosya)
  const cover = photos.length ? photos.reduce((a, b) => ((b.created_at || "") > (a.created_at || "") ? b : a)) : null;
  return `<button class="card ${cover ? "has-cover" : ""} ${p.status === "iptal" ? "iptal" : ""} ${sel ? "selected" : ""}" style="border-left-color:${catColor(p.category)}" data-id="${esc(p.id)}">
    <div class="cbody">
    <div class="t">${state.bulk ? `<span class="selbox" aria-hidden="true">${sel ? "☑" : "☐"}</span>` : ""}${esc(p.name)}</div>
    <div class="m">
      ${soon ? `<span class="badge soon">${esc(soon)}</span>` : ""}
      ${p.meet_time ? `<span>🕙 ${esc(hhmm(p.meet_time))}</span>` : ""}
      <span>${esc(catLabel(p.category))}${p.district ? " · " + esc(p.district) : ""}</span>
      ${FEATURES.rsvp ? `<span>👥 ${esc(cap)} katılımcı</span>` : ""}
      ${photos.length ? `<span>📷 ${photos.length} fotoğraf</span>` : ""}
      <span>Öneren: ${esc(p.author_name)}</span>
      ${p.status !== "onerildi" ? `<span class="badge ${esc(p.status)}">${esc(STATUS[p.status])}</span>` : ""}
      ${mine ? `<span class="badge mine">Eklediğim</span>` : ""}
    </div></div>
    ${cover ? `<img class="cover" src="${esc(api.thumbUrl(cover.path))}" onerror="this.onerror=null;this.src='${esc(api.photoUrl(cover.path))}'" alt="" loading="lazy">` : ""}</button>`;
}

function renderList(list) {
  $("#count").textContent = `${list.length} yer` + (state.places.length !== list.length ? ` (toplam ${state.places.length})` : "");
  const box = $("#list");
  if (!list.length) {
    box.innerHTML = `<div class="empty">${state.places.length ? "Filtreye uyan yer yok." : "Henüz yer eklenmemiş. İlk öneriyi sen ekle!"}</div>`;
    return;
  }
  const today = todayStr();
  const upcoming = list.filter((p) => p.planned_date && p.planned_date >= today).sort(byDate);
  const undated = list.filter((p) => !p.planned_date);
  const past = list.filter((p) => p.planned_date && p.planned_date < today).sort((a, b) => byDate(b, a));
  // Aynı güne 2+ yer varsa Google Maps'te çok duraklı rota bağlantısı (saate göre sıralı)
  const routeLink = (ps) => {
    const stops = ps.filter((p) => p.status !== "iptal").sort((a, b) => hhmm(a.meet_time || "99:99").localeCompare(hhmm(b.meet_time || "99:99")));
    if (stops.length < 2 || stops.length > 9) return "";
    return ` <a class="route" href="https://www.google.com/maps/dir/${stops.map((p) => p.lat + "," + p.lng).join("/")}" target="_blank" rel="noopener">Rotayı aç</a>`;
  };
  const group = (items, cls, route = false) => {
    const by = new Map();
    for (const p of items) { if (!by.has(p.planned_date)) by.set(p.planned_date, []); by.get(p.planned_date).push(p); }
    return [...by].map(([d, ps]) => `<h3 class="group-title ${cls}">${esc(fmtDate(d))}${route ? routeLink(ps) : ""}</h3>${ps.map(cardHtml).join("")}`).join("");
  };
  const thisWeek = upcoming.filter((p) => daysUntil(p.planned_date) <= 6), later = upcoming.filter((p) => daysUntil(p.planned_date) > 6);
  box.innerHTML = (thisWeek.length ? `<h3 class="week-title">Bu hafta</h3>` + group(thisWeek, "", true) : "") +
    (thisWeek.length && later.length ? `<h3 class="week-title later">Daha sonra</h3>` : "") + group(later, "", true) +
    (undated.length ? `<h3 class="group-title">Tarihi belirlenmemiş</h3>${undated.map(cardHtml).join("")}` : "") +
    (past.length ? `<h3 class="group-title past">— Geçmiş —</h3>` + group(past, "past") : "");
}

// ------------------------------------------------------------------ veri yükleme
let lastSig = "", lastCatSig = "";
async function reload(fit = false, quiet = false) {
  try {
    const [places, cats] = await Promise.all([api.listPlaces(), api.listCategories().catch(() => state.cats)]);
    const sig = JSON.stringify([places, cats]);
    hideError($("#error-banner"));
    // Arka plan yenilemesinde veri değişmediyse yeniden çizme (kaydırma/odak bozulmasın)
    if (quiet && sig === lastSig) return;
    lastSig = sig; state.places = places; state.loaded = true;
    if ($("#dlg-photo").open) refreshPhotoPlaces();
    const cs = JSON.stringify(cats);
    if (cs !== lastCatSig) {
      lastCatSig = cs; state.cats = cats;
      if (state.cat && !catById(state.cat)) state.cat = "";
      renderCatChips();
      if ($("#dlg-place").open) fillCategorySelect();
    }
  } catch (e) {
    if (!quiet) showError($("#error-banner"), "Veriler yüklenemedi: " + e.message);
    return;
  }
  render(fit);
  if (state.detailId && $("#dlg-detail").open) renderDetail(state.detailId);
}

// ------------------------------------------------------------------ davet kodu
let codeResolve = null;
function askCode() {
  return new Promise((resolve) => {
    codeResolve = resolve;
    const f = $("#form-code"); f.reset(); hideError($("#code-error"));
    $("#dlg-code").showModal();
  });
}
async function ensureCode() {
  if (!state.codeRequired) return "";
  const saved = identity.code();
  if (saved && (await api.checkCode(saved))) return saved;
  return askCode();
}

// ------------------------------------------------------------------ yer ekle / düzenle
let pickMap, pickMarker, pick = null, pendingFiles = [], editingId = null, dupAck = "";

// Yinelenen kayıt uyarısı: 100 m içinde ya da (2 km içinde ve) benzer adlı kayıt
const norm = (s) => String(s || "").toLocaleLowerCase("tr").replace(/[^a-z0-9çğıöşü]+/g, " ").trim();
function distM(a, b) {
  const R = 6371000, rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function findDuplicates(d) {
  const n = norm(d.name);
  return state.places.map((p) => ({ p, m: distM(d, p) })).filter(({ p, m }) => {
    if (m <= 100) return true;
    const pn = norm(p.name);
    return m <= 2000 && n.length >= 4 && pn.length >= 4 && (pn === n || pn.includes(n) || n.includes(pn));
  }).sort((a, b) => a.m - b.m);
}

function setPick(lat, lng, zoom) {
  pick = { lat, lng };
  if (!pickMarker) {
    pickMarker = L.marker([lat, lng], { draggable: true, icon: pinIcon("dis") }).addTo(pickMap);
    pickMarker.on("dragend", () => { const ll = pickMarker.getLatLng(); setPick(ll.lat, ll.lng); });
  } else pickMarker.setLatLng([lat, lng]);
  $("#loc-status").textContent = `İşaretlendi: ${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  if (zoom) pickMap.setView([lat, lng], zoom);
}

function ensurePickMap() {
  if (pickMap) return;
  pickMap = L.map("pick-map").setView([ANKARA.lat, ANKARA.lng], 11);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "&copy; OpenStreetMap" }).addTo(pickMap);
  pickMap.on("click", (e) => setPick(e.latlng.lat, e.latlng.lng));
}

// Önizlemeler küçültülmüş kopyalardır (tam boyutlu fotoğrafları art arda çözmek telefonu zorlar).
// Küçültme sırayla yapılır; hazır olunca ilgili küçük resim güncellenir.
const previewUrls = new Map(); // File -> küçük önizleme adresi ("" = üretilemedi)
let previewQueue = Promise.resolve();
function clearPreviews() { previewUrls.forEach((u) => u && URL.revokeObjectURL(u)); previewUrls.clear(); }
function loadPreview(f, img) {
  if (previewUrls.has(f)) { if (previewUrls.get(f)) img.src = previewUrls.get(f); return; }
  previewQueue = previewQueue.then(async () => {
    if (!previewUrls.has(f)) {
      try { previewUrls.set(f, URL.createObjectURL(await resizeImage(f, 240, 0.6))); } catch { previewUrls.set(f, ""); }
    }
    if (img.isConnected && previewUrls.get(f)) img.src = previewUrls.get(f);
  });
}
function renderPreviews() {
  const box = $("#photo-previews");
  box.innerHTML = "";
  pendingFiles.forEach((f, i) => {
    const d = document.createElement("div"); d.className = "thumb";
    const img = document.createElement("img"); img.alt = f.name; img.decoding = "async"; loadPreview(f, img);
    const b = document.createElement("button"); b.type = "button"; b.textContent = "×"; b.setAttribute("aria-label", "Fotoğrafı kaldır");
    b.addEventListener("click", (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      const u = previewUrls.get(f); if (u) URL.revokeObjectURL(u); previewUrls.delete(f);
      pendingFiles.splice(i, 1); renderPreviews();
    });
    d.append(img, b); box.append(d);
  });
  updatePhotoQuota(); // "N tane daha ekleyebilirsiniz" seçime göre anlık güncellenir
}

// opts.name: ad kutusu önceden doldurulur; opts.onSaved(id): yeni yer kaydedilince çağrılır (fotoğraf penceresinden gelindiyse oraya dönmek için)
let afterPlaceSave = null;
function openPlaceForm(place = null, opts = {}) {
  const f = $("#form-place");
  afterPlaceSave = place ? null : opts.onSaved || null;
  fillCategorySelect(); f.reset(); hideError($("#place-error")); pick = null; editingId = place ? place.id : null; dupAck = "";
  if (!place && opts.name) f.name.value = opts.name;
  $("#place-title").textContent = place ? "Yeri Düzenle" : "Yer Ekle";
  $("#place-submit").textContent = place ? "Güncelle" : "Kaydet";
  $("#loc-block").hidden = false;
  $$(".ext-only", f).forEach((el) => (el.hidden = !api.ext));
  $("#place-photo-hint").hidden = !!place; $("#status-wrap").hidden = !place;
  f.author.closest("label").hidden = !!place;
  f.max_attendees.closest("label").hidden = !FEATURES.rsvp; // kontenjan yalnızca katılım açıkken
  $("#addr-results").hidden = true;
  if (place) {
    f.name.value = place.name; f.category.value = place.category; f.planned_date.value = place.planned_date || "";
    f.district.value = place.district || ""; f.address.value = place.address || ""; f.notes.value = place.notes || "";
    f.max_attendees.value = place.max_attendees || ""; f.status.value = place.status;
    f.meet_time.value = hhmm(place.meet_time); f.meet_point.value = place.meet_point || ""; f.info.value = place.info || "";
  } else {
    const p = identity.profile();
    f.author.value = p.author || [p.first, p.last].filter(Boolean).join(" ");
  }
  $("#dlg-place").showModal();
  ensurePickMap();
  if (pickMarker) { pickMap.removeLayer(pickMarker); pickMarker = null; }
  if (place) setPick(place.lat, place.lng); else $("#loc-status").textContent = "Haritaya dokunarak işaretleyin";
  setTimeout(() => {
    pickMap.invalidateSize();
    pickMap.setView(place ? [place.lat, place.lng] : [ANKARA.lat, ANKARA.lng], place ? 16 : 11);
  }, 60);
}

function placeFormData(f) {
  const max = f.max_attendees.value.trim();
  return {
    name: f.name.value.trim(), category: f.category.value, planned_date: f.planned_date.value || null,
    district: f.district.value.trim(), address: f.address.value.trim(), notes: f.notes.value.trim(),
    author: f.author.value.trim(), status: f.status.value || "onerildi", max_attendees: max ? parseInt(max, 10) : null,
    lat: pick?.lat, lng: pick?.lng,
    meet_time: f.meet_time.value || null, meet_point: f.meet_point.value.trim(), info: f.info.value.trim(),
  };
}

function validatePlace(d, isEdit) {
  if (d.name.length < 2) return "Mekan adı en az 2 karakter olmalı.";
  if (!catById(d.category)) return "Kategori seçin.";
  if (d.planned_date && !/^\d{4}-\d{2}-\d{2}$/.test(d.planned_date)) return "Çekim tarihi geçersiz.";
  if (pick == null || !inBounds(d.lat, d.lng)) return pick == null ? "Haritada konumu işaretleyin." : "Konum Ankara çevresinde olmalı.";
  if (!isEdit && d.author.length < 2) return "Adınızı yazın.";
  if (d.max_attendees != null && !(d.max_attendees >= 1 && d.max_attendees <= 100)) return "Kontenjan 1-100 arasında olmalı.";
  return null;
}

async function submitPlace(e) {
  e.preventDefault();
  const f = e.target;
  if (f.website.value) return; // honeypot
  const errBox = $("#place-error"); hideError(errBox);
  const d = placeFormData(f);
  const bad = validatePlace(d, !!editingId);
  if (bad) return showError(errBox, bad);
  if (!editingId) {
    const dups = findDuplicates(d), sig = dups.map((x) => x.p.id).join(",");
    if (dups.length && dupAck !== sig) {
      dupAck = sig; const x = dups[0];
      return showError(errBox, `Yakınlarda benzer bir kayıt var: "${x.p.name}" (${Math.round(x.m)} m, ${fmtShort(x.p.planned_date)}). Yine de yeni kayıt eklemek için tekrar Kaydet'e basın.`);
    }
  }
  const btn = $("#place-submit"); btn.disabled = true;
  try {
    if (editingId) {
      await api.updatePlace(editingId, d);
      $("#dlg-place").close(); toast("Kayıt güncellendi");
      await reload();
      return;
    }
    const code = await ensureCode();
    if (code === null) { btn.disabled = false; return; }
    btn.textContent = "Kaydediliyor…";
    let id;
    try { id = await api.addPlace(d, code); }
    catch (err) { if (/Davet kodu/.test(err.message)) identity.setCode(""); throw err; }
    rememberName(d.author);
    $("#dlg-place").close();
    toast("Yer eklendi, teşekkürler!");
    await reload();
    const cb = afterPlaceSave; afterPlaceSave = null;
    if (cb) cb(id); else map.setView([d.lat, d.lng], 15);
  } catch (err) {
    showError(errBox, err.message);
  } finally {
    btn.disabled = false; btn.textContent = editingId ? "Güncelle" : "Kaydet";
  }
}

// ------------------------------------------------------------------ detay
function renderDetail(id) {
  const p = state.places.find((x) => x.id === id);
  const box = $("#detail");
  if (!p) { $("#dlg-detail").close(); return; }
  const mineP = canEdit(p);
  const myAtt = identity.mine("attendees");
  const n = p.attendees.length;
  const full = p.max_attendees && n >= p.max_attendees;
  const joined = p.attendees.some((a) => myAtt.has(a.id)); // bu cihazdan zaten katılım var
  const myCount = p.place_photos.filter((ph) => myPhotoIds().has(ph.id)).length, canAdd = myCount < MAX_PHOTOS;
  const past = p.status === "cekildi" || (!!p.planned_date && p.planned_date < todayStr()); // çekim yapılmış / tarihi geçmiş
  const photos = p.place_photos.map((ph) => {
    const url = api.photoUrl(ph.path);
    const img = `<img src="${esc(api.thumbUrl(ph.path))}" onerror="this.onerror=null;this.src=this.dataset.zoom" alt="${esc(p.name)} fotoğrafı" title="${esc(ph.photographer && !hideNames() ? "Fotoğraf: " + ph.photographer : "")}" data-zoom="${esc(url)}" data-pid="${esc(ph.id)}" loading="lazy">`;
    return `<div class="thumb">${img}
      ${canDeletePhoto(ph, p) ? `<button type="button" class="icon-del" data-act="del-photo" data-id="${esc(ph.id)}" aria-label="Fotoğrafı sil" title="Sil">${ICON_TRASH(16)}</button>` : ""}</div>`;
  }).join("");
  const people = p.attendees.map((a) =>
    `<li class="${myAtt.has(a.id) ? "me" : ""}">${esc(fullName(a))}${(myAtt.has(a.id) || isAdmin()) ? `<button type="button" data-act="leave" data-id="${esc(a.id)}" title="Katılımdan vazgeç" aria-label="Katılımdan vazgeç">×</button>` : ""}</li>`).join("");
  const dir = dirUrl(p);
  const meet = [hhmm(p.meet_time), p.meet_point].filter(Boolean).join(" · ");
  const draft = { body: $("#comment-body")?.value || "", name: $("#comment-name")?.value };
  const myCom = identity.mine("comments");
  const comments = (p.place_comments || []).slice().sort((a, b) => a.created_at.localeCompare(b.created_at));
  const commentsHtml = !api.ext ? "" : `
      <div class="section-title">Yorumlar (${comments.length})</div>
      ${comments.length ? `<ul class="comments">${comments.map((c) => `<li><div class="ch"><b>${esc(c.author_name)}</b> <span class="muted">${esc(fmtStamp(c.created_at))}</span>${(isAdmin() || myCom.has(c.id)) ? `<button type="button" data-act="del-comment" data-id="${esc(c.id)}" aria-label="Yorumu sil">×</button>` : ""}</div><div>${esc(c.body).replace(/\n/g, "<br>")}</div></li>`).join("")}</ul>` : `<p class="muted">Henüz yorum yok.</p>`}
      <div class="comment-form">
        <input id="comment-name" maxlength="60" placeholder="Adınız" aria-label="Adınız" value="${esc(draft.name ?? profileName())}">
        <textarea id="comment-body" rows="2" maxlength="500" placeholder="Yorum yaz…" aria-label="Yorum">${esc(draft.body)}</textarea>
        <button type="button" class="btn ghost" data-act="add-comment">Yorum gönder</button>
      </div>`;
  const mainBtn = past
    ? (!FEATURES.detailPhotoUpload || p.status === "iptal" ? "" : `<button type="button" class="btn primary" data-act="add-photo" ${canAdd ? "" : "disabled"}>${canAdd ? `📷 Fotoğraf yükle${myCount ? ` (${myCount}/${MAX_PHOTOS})` : ""}` : "Fotoğraf sınırına ulaştınız"}</button>`)
    : !FEATURES.rsvp ? ""
    : joined
      ? `<button type="button" class="btn ghost" data-act="leave-mine">Katılmayacağım</button>`
      : `<button type="button" class="btn primary" data-act="join" ${full || p.status === "iptal" ? "disabled" : ""}>${full ? "Kontenjan dolu" : "Katılacağım"}</button>`;
  const footer = (mineP ? `<button type="button" class="btn danger" data-act="del-place">Sil</button><button type="button" class="btn ghost" data-act="edit">Düzenle</button>` : "") + mainBtn;
  box.innerHTML = `
    <header class="dlg-head"><h2>${esc(p.name)}</h2><button type="button" class="x" data-close aria-label="Kapat">×</button></header>
    <div class="dlg-body">
      <div><span class="badge ${esc(p.status)}">${esc(STATUS[p.status])}</span></div>
      ${photos ? `<div class="gallery">${photos}</div>` : ""}
      <dl class="kv">
        <dt>Kategori</dt><dd>${esc(catLabel(p.category))}</dd>
        <dt>Çekim tarihi</dt><dd>${esc(fmtDate(p.planned_date))}</dd>
        ${p.district ? `<dt>İlçe</dt><dd>${esc(p.district)}</dd>` : ""}
        ${meet ? `<dt>Buluşma</dt><dd>${esc(meet)}</dd>` : ""}
        ${p.address ? `<dt>Adres / tarif</dt><dd>${esc(p.address)}</dd>` : ""}
        ${p.info ? `<dt>Pratik bilgi</dt><dd>${esc(p.info).replace(/\n/g, "<br>")}</dd>` : ""}
        ${p.notes ? `<dt>Not</dt><dd>${esc(p.notes).replace(/\n/g, "<br>")}</dd>` : ""}
        <dt>Öneren</dt><dd>${esc(p.author_name)}</dd>
        <dt>Konum</dt><dd><a href="${esc(dir)}" target="_blank" rel="noopener">Yol tarifi al</a></dd>
      </dl>
      <div class="quick">
        <button type="button" class="btn ghost" data-act="share">Paylaş</button>
        ${p.planned_date ? `<button type="button" class="btn ghost" data-act="ics">Takvime ekle</button>
        <a class="btn ghost" href="${esc(googleCalUrl(p))}" target="_blank" rel="noopener">Google Takvim</a>` : ""}
      </div>
      ${FEATURES.rsvp ? `<div class="section-title">Katılacaklar (${n}${p.max_attendees ? "/" + p.max_attendees : ""})</div>
      ${n ? `<ul class="people">${people}</ul>` : `<p class="muted">Henüz kimse katılmadı.</p>`}` : ""}
      ${FEATURES.detailPhotoUpload && canAdd && !past ? `<div class="add-photos">
        <div class="section-title">Fotoğraf ekle</div>
        <p class="muted"><small>Bu merdivende çektiğiniz fotoğrafları ekleyin; herkes ekleyebilir. Bir merdivene en fazla ${MAX_PHOTOS} fotoğraf ekleyebilirsiniz (şu an ${myCount}).</small></p>
        <div><button type="button" class="btn ghost" data-act="add-photo">📷 Fotoğraf yükle</button></div></div>` : ""}
      ${commentsHtml}
      <p id="detail-error" class="form-error" role="alert" hidden></p>
    </div>
    ${footer ? `<footer class="dlg-foot">${footer}</footer>` : ""}`;
}

function openDetail(id) {
  state.detailId = id; renderDetail(id);
  const d = $("#dlg-detail"); if (!d.open) d.showModal();
  history.replaceState(null, "", "#yer=" + id);
}

async function onDetailClick(e) {
  const el = e.target.closest("[data-act]");
  if (!el) return;
  const id = state.detailId, act = el.dataset.act, err = $("#detail-error");
  const place = state.places.find((p) => p.id === id);
  try {
    if (act === "join") openRsvp(place);
    else if (act === "add-photo") openPhotoForm(place.id);
    else if (act === "share") sharePlace(place);
    else if (act === "ics") downloadIcs(place);
    else if (act === "add-comment") {
      const body = $("#comment-body").value.trim(), name = $("#comment-name").value.trim();
      if (!body) return showError(err, "Yorum yazın.");
      if (name.length < 2) return showError(err, "Adınızı yazın.");
      el.disabled = true;
      try {
        const code = await ensureCode();
        if (code === null) return;
        try { await api.addComment(id, name, body, code); }
        catch (x) { if (/Davet kodu/.test(x.message)) identity.setCode(""); throw x; }
        rememberName(name);
        $("#comment-body").value = "";
        toast("Yorum eklendi"); await reload();
      } finally { el.disabled = false; }
    }
    else if (act === "del-comment") armed(el, "Sil?", async () => {
      try { await api.deleteComment(el.dataset.id); await reload(); } catch (x) { showError($("#detail-error"), x.message); }
    });
    else if (act === "edit") { $("#dlg-detail").close(); openPlaceForm(place); }
    else if (act === "del-place" && !isAdmin() && place.place_photos.some((ph) => !isMyPhoto(ph)))
      showError(err, "Bu merdivende başkalarının yüklediği fotoğraflar var; yeri yalnızca yönetici silebilir. Kaydı düzenleyebilir ya da durumunu “İptal” yapabilirsiniz.");
    else if (act === "del-place") armed(el, "Emin misiniz? Tekrar dokunun", async () => {
      try { await api.deletePlace(id); $("#dlg-detail").close(); toast("Yer silindi"); await reload(); } catch (x) { showError($("#detail-error"), x.message); }
    });
    else if (act === "leave-mine") armed(el, "Emin misiniz? Tekrar dokunun", async () => {
      try {
        const mine = identity.mine("attendees");
        for (const a of place.attendees.filter((x) => mine.has(x.id))) await api.removeAttendee(a.id);
        toast("Katılım kaldırıldı"); await reload();
      } catch (x) { showError($("#detail-error"), x.message); }
    });
    else if (act === "leave") { await api.removeAttendee(el.dataset.id); toast("Katılım kaldırıldı"); await reload(); }
    else if (act === "del-photo") { if (await askConfirm("Fotoğraf silinsin mi?", "Bu fotoğraf kalıcı olarak silinir.")) { await api.deletePhoto(el.dataset.id); await reload(); } }
  } catch (x) { showError(err, x.message); }
}

// ------------------------------------------------------------------ fotoğraf ekle (önce merdiven seçilir)
const myPhotoCount = (p) => p.place_photos.filter((ph) => myPhotoIds().has(ph.id)).length;
const photoRoom = () => {
  const p = state.places.find((x) => x.id === $("#form-photo").place.value);
  return p ? Math.max(0, MAX_PHOTOS - myPhotoCount(p)) : MAX_PHOTOS;
};
function updatePhotoQuota() {
  const el = $("#photo-quota"), id = $("#form-photo").place.value;
  if (!id) { el.hidden = true; return; }
  const room = photoRoom();
  if (pendingFiles.length > room) { pendingFiles.length = room; renderPreviews(); return; } // renderPreviews uyarıyı yeniden çizer
  const n = pendingFiles.length, left = room - n, before = MAX_PHOTOS - room;
  const prev = before ? ` (bu merdivene daha önce ${before} yüklediniz)` : "";
  el.textContent = !room ? "Bu merdivene ekleyebileceğiniz fotoğraf sınırına ulaştınız."
    : !n ? `Bu merdivene en fazla ${room} fotoğraf ekleyebilirsiniz${prev}.`
    : left ? `${n} fotoğraf seçildi, ${left} tane daha ekleyebilirsiniz${prev}.`
    : `${n} fotoğraf seçildi, sınıra ulaştınız${prev}.`;
  el.hidden = false;
}
// Merdiven listesinde arama: Türkçe harf ve büyük/küçük harf farkı gözetmez ("kugulu" -> "Kuğulu")
let photoPlaces = [];
const fold = (s) => String(s || "").toLocaleLowerCase("tr").replace(/[ıİ]/g, "i").replace(/ğ/g, "g").replace(/ü/g, "u").replace(/ş/g, "s").replace(/ö/g, "o").replace(/ç/g, "c").replace(/â/g, "a").replace(/î/g, "i").replace(/û/g, "u");
// Merdiven seçici: arama kutusuna dokununca liste açılır, seçilince liste kapanıp seçilen merdiven kart olarak görünür
// ("Değiştir" ile geri açılır). Değer gizli <select name="place"> içinde tutulur.
let ppAct = -1; // klavyeyle vurgulanan satır
const ppRows = () => $$("#photo-place-list li[data-id]");
function markPlaceRow() {
  ppRows().forEach((li, i) => li.classList.toggle("act", i === ppAct));
  // Yalnızca liste kutusunun içinde kaydırılır (scrollIntoView tüm formu kaydırıp kaymaya neden oluyordu)
  const row = ppRows()[ppAct], ul = $("#photo-place-list");
  if (row) { const t = row.offsetTop, b = t + row.offsetHeight; if (t < ul.scrollTop) ul.scrollTop = t; else if (b > ul.scrollTop + ul.clientHeight) ul.scrollTop = b - ul.clientHeight; }
}
function showPlaceList(open) {
  $("#photo-place-list").hidden = !open;
  $("#photo-place-q").setAttribute("aria-expanded", String(open));
  if (open) fillPhotoPlaces();
}
function setPhotoPlace(id) {
  const sel = $("#form-photo").place; sel.value = id || "";
  const p = photoPlaces.find((x) => x.id === sel.value), q = $("#photo-place-q");
  // Seçilen merdivenin adı kutunun içinde yazar; kutu sarı çerçeveli, solda yeşil ✓, sağda × olur
  $("#pp-search").classList.toggle("sel", !!p);
  $("#pp-ico").textContent = p ? "✓" : "🔍";
  $("#pp-clear").hidden = !p;
  if (p) { q.value = p.name; showPlaceList(false); q.blur(); } // klavye kapanır
  else if (id === "") q.value = "";
  updatePhotoQuota();
}
// Kutuda seçili bir merdiven yazıyorken (kullanıcı henüz yazmadıysa) arama süzgeci uygulanmaz: tüm liste görünür
const ppQuery = () => ($("#pp-search").classList.contains("sel") ? "" : $("#photo-place-q").value);
function fillPhotoPlaces() {
  const words = fold(ppQuery()).split(/\s+/).filter(Boolean);
  const hit = (p) => { const hay = fold([p.name, p.district, p.address, catLabel(p.category)].join(" ")); return words.every((w) => hay.includes(w)); };
  const list = photoPlaces.filter((p) => !words.length || hit(p));
  const cur = $("#form-photo").place.value;
  $("#photo-place-list").innerHTML = list.length ? list.map((p) =>
    `<li role="option" data-id="${esc(p.id)}"${p.id === cur ? ' class="sel" aria-selected="true"' : ""}><span class="pp-dot" style="--c:${esc(catColor(p.category))}" aria-hidden="true"></span>${esc(p.name)}</li>`).join("")
    : `<li class="empty">${photoPlaces.length ? "Eşleşen merdiven yok. Başka bir kelime deneyin." : "Henüz merdiven eklenmemiş."}</li>`;
  const q = ppQuery().trim();
  $("#pp-add").textContent = q ? `＋ “${q.length > 40 ? q.slice(0, 40) + "…" : q}” adıyla yeni merdiven ekle` : "＋ Merdiven listede yok mu? Yeni merdiven ekle";
  ppAct = words.length && list.length ? 0 : -1; // yazınca ilk sonuç hazır: Enter ile seçilir
  markPlaceRow();
}
// Seçilebilir merdivenler: ada göre alfabetik; iptal edilenler listelenmez
function buildPhotoPlaces(placeId = "") {
  const f = $("#form-photo");
  photoPlaces = state.places.filter((p) => p.status !== "iptal" || p.id === placeId)
    .sort((a, b) => a.name.localeCompare(b.name, "tr"));
  f.place.innerHTML = `<option value=""></option>` + photoPlaces.map((p) => `<option value="${esc(p.id)}"></option>`).join("");
  const loading = !state.loaded; // merdivenler henüz sunucudan gelmediyse "yok" denmez
  $("#photo-place-q").value = ""; $("#photo-place-q").placeholder = loading ? "Merdivenler yükleniyor…" : photoPlaces.length ? `${photoPlaces.length} merdiven içinde ara…` : "Merdiven ara…";
  // Hiç merdiven yoksa arama kutusu gizlenir, tek ve belirgin bir "merdiven ekle" düğmesi kalır
  $("#pp-search").classList.toggle("pp-empty", !loading && !photoPlaces.length);
  $("#pp-add").textContent = (loading || photoPlaces.length) ? "＋ Merdiven listede yok mu? Yeni merdiven ekle" : "＋ Henüz merdiven yok: önce merdiveni ekle";
  showPlaceList(false); setPhotoPlace(placeId);
}
// Merdiven listede yoksa: yeni merdiven formu açılır (aranan ad hazır gelir); kaydedilince fotoğraf penceresine dönülür,
// yeni merdiven seçili gelir ve seçilen fotoğraflar korunur.
// Veri sonradan geldiyse (sayfa yeni açıldı, yenileme bitti) açık fotoğraf penceresindeki liste, seçim ve yazılan arama korunarak tazelenir
function refreshPhotoPlaces() {
  const sel = $("#form-photo").place.value, q = $("#photo-place-q").value, open = !$("#photo-place-list").hidden;
  buildPhotoPlaces(sel);
  $("#photo-place-q").value = q;
  if (open && !sel) showPlaceList(true);
}
function addPlaceFromPhotoForm() {
  const name = $("#photo-place-q").value.trim();
  showPlaceList(false);
  openPlaceForm(null, { name, onSaved: (id) => { buildPhotoPlaces(id); toast("Merdiven eklendi. Şimdi fotoğraflarını yükleyebilirsin."); } });
}
function openPhotoForm(placeId = "") {
  const f = $("#form-photo"); f.reset(); hideError($("#photo-error")); pendingFiles = []; clearPreviews(); renderPreviews();
  buildPhotoPlaces(placeId);
  f.author.value = profileName();
  updatePhotoQuota();
  $("#dlg-photo").showModal();
}
async function submitPhotos(e) {
  e.preventDefault();
  const f = e.target, err = $("#photo-error"), btn = $("#photo-submit"); hideError(err);
  const id = f.place.value, name = f.author.value.trim();
  if (!id) { showError(err, "Fotoğrafların hangi merdivene ait olduğunu seçin."); $("#photo-place-q").focus(); return; }
  if (name.length < 2) return showError(err, "Fotoğrafı çeken kişinin adını yazın.");
  if (!pendingFiles.length) return showError(err, "En az bir fotoğraf seçin.");
  if (!photoRoom()) return showError(err, "Bir merdivene en fazla " + MAX_PHOTOS + " fotoğraf ekleyebilirsiniz.");
  if (!f.consent.checked) return showError(err, "Fotoğraf eklemek için sergide gösterilmesine izin vermeniz gerekiyor. Kutuyu işaretleyin.");
  const code = await ensureCode(); if (code === null) return;
  rememberName(name);
  const files = pendingFiles.slice(0, photoRoom());
  btn.disabled = true;
  let failed = 0, lastErr = "";
  try {
    for (let i = 0; i < files.length; i++) {
      btn.textContent = `Yükleniyor ${i + 1}/${files.length}…`;
      try {
        const blob = await resizeImage(files[i]), thumb = await resizeImage(files[i], 480, 0.7).catch(() => null);
        await api.addPhoto(id, blob, { photographer: name, code, thumb });
      } catch (x) { failed++; lastErr = x.message; }
    }
  } finally { btn.disabled = false; btn.textContent = "Yükle"; }
  await reload();
  if (failed === files.length) return showError(err, lastErr || "Fotoğraflar yüklenemedi.");
  $("#dlg-photo").close();
  toast(failed ? `${files.length - failed} fotoğraf eklendi, ${failed} tanesi yüklenemedi: ${lastErr}` : `${files.length} fotoğraf eklendi, teşekkürler!`, !!failed);
}

// ------------------------------------------------------------------ katılım (RSVP)
let rsvpPlace = null;
function openRsvp(place) {
  rsvpPlace = place;
  const f = $("#form-rsvp"); f.reset(); hideError($("#rsvp-error"));
  const p = identity.profile().first ? identity.profile() : splitName(profileName()); f.first.value = p.first || ""; f.last.value = p.last || "";
  $("#rsvp-place").textContent = `${place.name} · ${fmtShort(place.planned_date)}`;
  $("#dlg-rsvp").showModal();
}
async function submitRsvp(e) {
  e.preventDefault();
  const f = e.target, errBox = $("#rsvp-error"); hideError(errBox);
  if (f.website.value) return;
  const first = f.first.value.trim(), last = f.last.value.trim();
  if (!first || !last) return showError(errBox, "Ad ve soyad zorunlu.");
  const btn = $("#rsvp-submit"); btn.disabled = true;
  try {
    const code = await ensureCode();
    if (code === null) return;
    try { await api.addAttendee(rsvpPlace.id, first, last, code); }
    catch (err) { if (/Davet kodu/.test(err.message)) identity.setCode(""); throw err; }
    rememberName(first + " " + last);
    $("#dlg-rsvp").close(); toast("Katılımın kaydedildi, görüşürüz!");
    await reload();
  } catch (err) { showError(errBox, err.message); }
  finally { btn.disabled = false; }
}

// ------------------------------------------------------------------ yönetici modu
// ---- Toplu işlem (yalnızca yönetici): seçilen kayıtları sil / durumunu değiştir
function updateBulkUi() {
  const on = isAdmin() && state.bulk;
  $("#bulk-bar").hidden = !on;
  $("#btn-bulk").textContent = on ? "Toplu işlemi kapat" : "Toplu işlem";
  $("#bulk-count").textContent = `${state.sel.size} seçili`;
}
function setBulk(on) { state.bulk = on && isAdmin(); state.sel.clear(); updateBulkUi(); render(); }
function toggleSel(id) {
  if (state.sel.has(id)) state.sel.delete(id); else state.sel.add(id);
  const card = $(`.card[data-id="${id}"]`), on = state.sel.has(id);
  if (card) { card.classList.toggle("selected", on); const b = card.querySelector(".selbox"); if (b) b.textContent = on ? "☑" : "☐"; }
  updateBulkUi();
}
async function bulkRun(fn, doneMsg) {
  if (!state.sel.size) return toast("Önce kayıt seçin.", true);
  let ok = 0, fail = 0;
  for (const id of [...state.sel]) {
    const p = state.places.find((x) => x.id === id);
    if (!p) continue;
    try { await fn(p); ok++; } catch (e) { fail++; console.warn(e); }
  }
  state.sel.clear(); updateBulkUi();
  toast(fail ? `${ok} kayıt işlendi, ${fail} kayıt başarısız.` : `${ok} kayıt ${doneMsg}.`, !!fail);
  await reload();
}
const bulkStatus = (status) => bulkRun((p) => api.updatePlace(p.id, {
  name: p.name, category: p.category, district: p.district, address: p.address, planned_date: p.planned_date,
  notes: p.notes, status, max_attendees: p.max_attendees, lat: p.lat, lng: p.lng,
  meet_time: p.meet_time, meet_point: p.meet_point, info: p.info,
}), "güncellendi");

function updateAdminUi() {
  if (!isAdmin()) { state.bulk = false; state.sel.clear(); }
  updateBulkUi(); updateExpoUi();
  $("#admin-banner").hidden = !isAdmin();
  $("#btn-admin").textContent = isAdmin() ? "Yönetici modundan çık" : "Yönetici girişi";
}
function onAdminClick() {
  if (isAdmin()) { api.adminLogout().catch(() => {}); identity.setAdmin(""); updateAdminUi(); render(); toast("Yönetici modundan çıkıldı"); return; }
  const f = $("#form-admin"); f.reset(); hideError($("#admin-error")); $("#dlg-admin").showModal();
}
async function submitAdmin(e) {
  e.preventDefault();
  const code = e.target.code.value.trim(), err = $("#admin-error");
  if (!code) return showError(err, "Kodu girin.");
  let token;
  try {
    token = await api.adminLogin(code); // kod yalnızca burada doğrulanır; geri dönen rastgele oturum anahtarı saklanır
    if (!token) return showError(err, "Yönetici kodu hatalı.");
  } catch (x) { return showError(err, x.message); }
  identity.setAdmin(token); $("#dlg-admin").close(); updateAdminUi(); render(); toast("Yönetici modu açık");
}

// ------------------------------------------------------------------ geri bildirim
function openFeedback() {
  const f = $("#form-fb"); f.reset(); hideError($("#fb-error"));
  f.author.value = profileName();
  $("#dlg-fb").showModal();
}
async function submitFeedback(e) {
  e.preventDefault();
  const f = e.target, err = $("#fb-error"), btn = $("#fb-submit");
  if (f.website.value) return; // honeypot
  const body = f.body.value.trim();
  if (body.length < 3) return showError(err, "Lütfen birkaç kelimeyle yazın.");
  btn.disabled = true;
  try { await api.addFeedback(f.author.value.trim(), body); rememberName(f.author.value); }
  catch (x) { return showError(err, x.message); }
  finally { btn.disabled = false; }
  $("#dlg-fb").close(); toast("Teşekkürler, geri bildiriminiz iletildi");
}
async function openFeedbackList() {
  const box = $("#fb-list");
  const head = `<header class="dlg-head"><h2>Geri bildirimler</h2><button type="button" class="x" data-close aria-label="Kapat">×</button></header>`;
  if (!$("#dlg-fb-list").open) { box.innerHTML = head + `<div class="dlg-body"><p class="muted">Yükleniyor…</p></div>`; $("#dlg-fb-list").showModal(); }
  let rows;
  try { rows = await api.listFeedback(); }
  catch (x) { box.innerHTML = head + `<div class="dlg-body"><p class="form-error">${esc(x.message)}</p></div>`; return; }
  box.innerHTML = head + `<div class="dlg-body">${rows.length ? `<ul class="comments">${rows.map((r) => `<li><div class="ch"><b>${esc(r.author_name || "İsimsiz")}</b> <span class="muted">${esc(fmtStamp(r.created_at))}</span><button type="button" data-act="fb-del" data-id="${esc(r.id)}" aria-label="Sil">×</button></div><div>${esc(r.body).replace(/\n/g, "<br>")}</div></li>`).join("")}</ul>` : `<p class="muted">Henüz geri bildirim yok.</p>`}</div>`;
}

// ------------------------------------------------------------------ ziyaretçi istatistiği (yalnızca yönetici)
const fmtDay = (s) => new Date(String(s).slice(0, 10) + "T00:00:00").toLocaleDateString("tr-TR", { day: "numeric", month: "short" });
const nf = (n) => Number(n || 0).toLocaleString("tr-TR");

async function openStats() {
  const box = $("#stats");
  const head = `<header class="dlg-head"><h2>Ziyaretçiler</h2><button type="button" class="x" data-close aria-label="Kapat">×</button></header>`;
  if (!$("#dlg-stats").open) { box.innerHTML = head + `<div class="dlg-body"><p class="muted">Yükleniyor…</p></div>`; $("#dlg-stats").showModal(); }
  let s;
  try { s = await api.visitStats(); }
  catch (x) { box.innerHTML = head + `<div class="dlg-body"><p class="form-error">${esc(x.message)}</p></div>`; return; }
  const tile = (label, value, sub) => `<div class="stat"><div class="stat-l">${esc(label)}</div><div class="stat-v">${nf(value)}</div><div class="stat-s">${sub}</div></div>`;
  const daily = s.daily || [];
  box.innerHTML = head + `<div class="dlg-body">
    <div class="stats-grid">
      ${tile("Bugün", s.today_visitors, `ziyaretçi · ${nf(s.today_hits)} görüntülenme`)}
      ${tile("Son 7 gün", s.week_visitors, "ziyaretçi")}
      ${tile("Son 30 gün", s.month_visitors, "ziyaretçi")}
      ${tile("Toplam", s.total_visitors, `ziyaretçi · ${nf(s.total_hits)} görüntülenme${s.first_day ? `<br>${esc(fmtShort(s.first_day))} tarihinden beri` : ""}`)}
    </div>
    <div class="section-title">Son 30 gün: günlük ziyaretçi</div>
    <div class="chart-wrap">${visitChart(daily)}<div class="chart-tip" role="status" hidden></div></div>
    <details class="help"><summary>Günlük tablo</summary>
      <table class="stats-table"><thead><tr><th>Gün</th><th>Ziyaretçi</th><th>Görüntülenme</th></tr></thead>
      <tbody>${daily.slice().reverse().map((d) => `<tr><td>${esc(fmtDay(d.day))}</td><td>${nf(d.visitors)}</td><td>${nf(d.hits)}</td></tr>`).join("")}</tbody></table>
    </details>
    <p class="muted"><small><b>Ziyaretçi</b>: o gün siteyi açan farklı cihaz (aynı kişi iki farklı telefon ya da tarayıcıyla girerse iki kez sayılır). <b>Görüntülenme</b>: sayfanın kaç kez açıldığı. Yönetici modundaki girişler sayılmaz. Kişisel bilgi (IP, ad vb.) tutulmaz.</small></p>
    <div class="quick"><button type="button" class="btn ghost" data-act="stats-refresh">Yenile</button></div>
  </div>`;
}

// Tek seri çubuk grafik: ince çubuklar, üst köşeleri yuvarlak, taban çizgisine oturan; çubuk başına üzerine gelince ipucu
function visitChart(daily) {
  if (!daily.length) return `<p class="muted">Henüz veri yok.</p>`;
  const W = 600, H = 190, L = 30, R = 6, T = 10, B = 24, pw = W - L - R, ph = H - T - B;
  const max = Math.max(1, ...daily.map((d) => d.visitors));
  const top = max <= 4 ? 4 : max <= 10 ? 10 : Math.ceil(max / 10) * 10;
  const slot = pw / daily.length, bw = Math.max(2, slot - 2), y = (v) => T + ph - (v / top) * ph;
  const bar = (x, v) => {
    const h = (v / top) * ph; if (h <= 0) return "";
    const yt = T + ph - h, r = Math.min(3, h, bw / 2);
    return `<path d="M${x} ${T + ph}V${yt + r}Q${x} ${yt} ${x + r} ${yt}H${x + bw - r}Q${x + bw} ${yt} ${x + bw} ${yt + r}V${T + ph}Z" fill="#2563c9"/>`;
  };
  const grid = [top / 2, top].map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#e6e9ee"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="#4b5766">${nf(v)}</text>`).join("");
  const xl = [0, Math.floor(daily.length / 2), daily.length - 1].map((i) => `<text x="${L + i * slot + slot / 2}" y="${H - 6}" text-anchor="middle" font-size="11" fill="#4b5766">${i === daily.length - 1 ? "Bugün" : esc(fmtDay(daily[i].day))}</text>`).join("");
  const bars = daily.map((d, i) => bar(L + i * slot + (slot - bw) / 2, d.visitors)).join("");
  const hits = daily.map((d, i) => `<rect class="hit" data-i="${i}" data-tip="${esc(fmtDay(d.day))}: ${nf(d.visitors)} ziyaretçi · ${nf(d.hits)} görüntülenme" x="${L + i * slot}" y="${T}" width="${slot}" height="${ph}" fill="transparent"/>`).join("");
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Son 30 günde günlük ziyaretçi sayısı">
    ${grid}<line x1="${L}" x2="${W - R}" y1="${T + ph}" y2="${T + ph}" stroke="#c9ced6"/>${bars}${xl}${hits}</svg>`;
}

function chartTip(e) {
  const hit = e.target.closest && e.target.closest(".hit"), wrap = e.target.closest && e.target.closest(".chart-wrap");
  if (!wrap) { const t = $("#stats .chart-tip"); if (t) t.hidden = true; return; }
  const tip = wrap.querySelector(".chart-tip");
  if (!hit) { tip.hidden = true; return; }
  const wr = wrap.getBoundingClientRect(), hr = hit.getBoundingClientRect();
  tip.textContent = hit.dataset.tip; tip.hidden = false;
  const x = Math.min(Math.max(hr.left - wr.left + hr.width / 2 - tip.offsetWidth / 2, 0), wr.width - tip.offsetWidth);
  tip.style.left = x + "px"; tip.style.top = "0px";
}

// ------------------------------------------------------------------ CSV
// ------------------------------------------------------------------ kategori filtresi, seçimi ve yönetimi
function renderCatChips() {
  const box = $("#cat-chips"); if (!box) return;
  const active = state.cat, ac = catById(active), activeRoot = ac ? ac.parent_id || ac.id : "";
  const chip = (c, sub) => `<button type="button" class="chip${sub ? " sub" : ""}${active === c.id ? " active" : ""}" data-cat="${esc(c.id)}"><i class="dot" style="background:${catColor(c.id)}"></i>${esc(c.name)}</button>`;
  box.innerHTML = `<button type="button" class="chip${active ? "" : " active"}" data-cat="">Tümü</button>` +
    catRoots().map((r) => chip(r, false) + (r.id === activeRoot ? catChildren(r.id).map((s) => chip(s, true)).join("") : "")).join("");
}

// Yer formundaki kategori listesi: ana kategoriler ve altlarında "Ana › Alt" biçiminde altkategoriler
function fillCategorySelect(selected) {
  const sel = $("#form-place").category;
  const keep = selected ?? sel.value;
  const opts = [];
  for (const r of catRoots()) opts.push(r, ...catChildren(r.id));
  sel.innerHTML = `<option value="">Seçin…</option>` + opts.map((c) => `<option value="${esc(c.id)}">${esc(catLabel(c.id))}</option>`).join("");
  sel.value = keep && catById(keep) ? keep : "";
}

const PALETTE = ["#d9641e", "#2563c9", "#1f8a4c", "#a855f7", "#e11d48", "#0891b2", "#ca8a04", "#6b7280"];
let catEdit = null; // formdaki taslak: { id|null, name, parent, color, children:Set }
const newCatDraft = () => ({ id: null, name: "", parent: "", color: PALETTE[state.cats.length % PALETTE.length], children: new Set() });

function openCats() {
  if (!api.catExt) return toast("Kategori düzenleme henüz etkin değil (schema.sql güncellenmeli).", true);
  catEdit = newCatDraft(); renderCats(); $("#dlg-cats").showModal();
}

function renderCats() {
  const d = catEdit, editing = !!d.id;
  const hasKids = editing && catChildren(d.id).length > 0;
  const parents = catRoots().filter((r) => r.id !== d.id);
  // Bu kategorinin altına alınabilecek adaylar: altı boş ana kategoriler ve zaten bunun altındakiler
  const cands = state.cats.filter((c) => c.id !== d.id && ((!c.parent_id && !catChildren(c.id).length) || c.parent_id === d.id));
  const used = (id) => state.places.filter((p) => p.category === id).length;
  const row = (c, sub) => `<li class="cat-row${sub ? " sub" : ""}"><i class="dot" style="background:${catColor(c.id)}"></i><span class="nm">${esc(c.name)}</span><span class="muted">${used(c.id)} yer</span>${canEditCat(c)
    ? `<button type="button" class="btn ghost small" data-act="cat-edit" data-id="${esc(c.id)}">Düzenle</button><button type="button" class="btn danger small" data-act="cat-del" data-id="${esc(c.id)}">Sil</button>` : ""}</li>`;
  $("#cats").innerHTML = `
    <header class="dlg-head"><h2>Kategoriler</h2><button type="button" class="x" data-close aria-label="Kapat">×</button></header>
    <div class="dlg-body">
      <div class="section-title">${editing ? "Kategoriyi düzenle" : "Yeni kategori ekle"}</div>
      <label>Ad <input id="cat-name" maxlength="40" value="${esc(d.name)}" placeholder="Örn. Tarihi yapılar" autocomplete="off"></label>
      <div class="row">
        <label>Üst kategori <select id="cat-parent" ${hasKids ? "disabled" : ""}><option value="">— Ana kategori —</option>${parents.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join("")}</select></label>
        <label>Renk <input id="cat-color" type="color" value="${esc(safeColor(d.color) || "#6b7280")}"></label>
      </div>
      ${hasKids ? `<p class="muted"><small>Altkategorisi olduğu için ana kategori olarak kalır. Başka bir kategorinin altına almak için önce altkategorilerini taşıyın.</small></p>` : ""}
      ${!d.parent && cands.length ? `<div><div class="label">Altına alınacaklar <small class="muted">(işaretlediğiniz kategoriler bunun altkategorisi olur)</small></div>
        <div class="cat-kids">${cands.map((c) => `<label class="check"><input type="checkbox" data-kid="${esc(c.id)}" ${d.children.has(c.id) ? "checked" : ""} ${canEditCat(c) ? "" : "disabled"}> ${esc(c.name)}</label>`).join("")}</div></div>` : ""}
      <p id="cat-error" class="form-error" role="alert" hidden></p>
      <div class="quick">
        <button type="button" class="btn primary" data-act="cat-save">${editing ? "Güncelle" : "Ekle"}</button>
        ${editing ? `<button type="button" class="btn ghost" data-act="cat-cancel">Vazgeç</button>` : ""}
      </div>
      <div class="section-title">Mevcut kategoriler</div>
      <ul class="cat-list">${catRoots().map((r) => row(r, false) + catChildren(r.id).map((s) => row(s, true)).join("")).join("")}</ul>
      <p class="muted"><small>Kendi eklediğiniz kategorileri düzenleyip silebilirsiniz; yönetici hepsini düzenler. İçinde yer olan kategori silinemez.</small></p>
    </div>`;
  $("#cat-parent").value = d.parent;
}

async function refreshCats() {
  state.cats = await api.listCategories();
  lastCatSig = JSON.stringify(state.cats);
  if (state.cat && !catById(state.cat)) state.cat = "";
  renderCatChips();
  if ($("#dlg-place").open) fillCategorySelect();
  render();
  if ($("#dlg-cats").open) renderCats();
}

async function saveCat() {
  const d = catEdit, err = $("#cat-error"); hideError(err);
  const name = d.name.trim();
  if (name.length < 2) return showError(err, "Kategori adı en az 2 karakter olmalı.");
  const color = safeColor(d.color) || null;
  let id = d.id;
  if (id) await api.updateCategory(id, { name, parent_id: d.parent || null, color });
  else {
    const code = await ensureCode(); if (code === null) return;
    try { id = await api.addCategory({ name, parent_id: d.parent || null, color }, code); }
    catch (x) { if (/Davet kodu/.test(x.message)) identity.setCode(""); throw x; }
  }
  if (!d.parent) { // ana kategori: işaretlenenleri altına al, işareti kaldırılanları ana kategoriye döndür
    for (const c of state.cats) {
      if (c.id === id) continue;
      const want = d.children.has(c.id), is = c.parent_id === id;
      if (want !== is) await api.updateCategory(c.id, { name: c.name, parent_id: want ? id : null, color: c.color });
    }
  }
  catEdit = newCatDraft();
  await refreshCats();
  toast(d.id ? "Kategori güncellendi" : "Kategori eklendi");
}

async function onCatsClick(e) {
  const el = e.target.closest("[data-act]"); if (!el) return;
  const act = el.dataset.act, id = el.dataset.id;
  try {
    if (act === "cat-edit") {
      const c = catById(id);
      catEdit = { id, name: c.name, parent: c.parent_id || "", color: safeColor(c.color) || catColor(id), children: new Set(catChildren(id).map((x) => x.id)) };
      renderCats(); $("#cats .dlg-body").scrollTop = 0;
    } else if (act === "cat-cancel") { catEdit = newCatDraft(); renderCats(); }
    else if (act === "cat-save") await saveCat();
    else if (act === "cat-del") armed(el, "Emin misiniz?", async () => {
      try { await api.deleteCategory(id); if (catEdit.id === id) catEdit = newCatDraft(); await refreshCats(); toast("Kategori silindi"); }
      catch (x) { showError($("#cat-error"), x.message); }
    });
  } catch (x) { showError($("#cat-error"), x.message); }
}

// ------------------------------------------------------------------ fotoğraflar galerisi (tüm fotoğraflar, filtreli)
const gal = { cat: "", place: "", by: "", mine: false, sort: "new", limit: 48 };
const allPhotos = () => state.places.flatMap((p) => (p.place_photos || []).map((ph) => ({ ...ph, place: p })));

// Fotoğraflar sekmesine geçildiğinde: oylama durumu (çeken adı gizli mi) tazelenir, galeri çizilir
async function showGallery() {
  renderGallery();
  if (api.ext2) {
    const vi = await api.votingInfo();
    if (vi.open !== expo.open) { expo.open = vi.open; updateExpoUi(); if (state.view === "photos") renderGallery(); }
  }
}

function renderGallery() {
  const blind = hideNames(); // oylama sürerken fotoğrafı çeken kişi gösterilmez ve ona göre filtrelenemez
  const all = allPhotos(), mine = myPhotoIds();
  const placesWith = [...new Map(all.map((x) => [x.place.id, x.place])).values()].sort((a, b) => a.name.localeCompare(b.name, "tr"));
  const people = blind ? [] : [...new Set(all.map((x) => x.photographer).filter(Boolean))].sort((a, b) => a.localeCompare(b, "tr"));
  if (gal.place && !placesWith.some((p) => p.id === gal.place)) gal.place = "";
  if (gal.by && !people.includes(gal.by)) gal.by = "";
  const ts = (x) => x.created_at || "";
  const list = all.filter((x) => inCat(x.place, gal.cat) && (!gal.place || x.place.id === gal.place) && (!gal.by || x.photographer === gal.by) && (!gal.mine || isMyPhoto(x)));
  list.sort(gal.sort === "old" ? (a, b) => ts(a).localeCompare(ts(b))
    : gal.sort === "place" ? (a, b) => a.place.name.localeCompare(b.place.name, "tr") || ts(b).localeCompare(ts(a))
    : (a, b) => ts(b).localeCompare(ts(a)));
  const shown = list.slice(0, gal.limit);
  const catOpts = []; for (const r of catRoots()) catOpts.push(r, ...catChildren(r.id));
  const option = (v, label, cur) => `<option value="${esc(v)}"${cur === v ? " selected" : ""}>${esc(label)}</option>`;
  const card = (x) => `<figure class="pcard">
      <div class="pimg">
        <img src="${esc(api.thumbUrl(x.path))}" onerror="this.onerror=null;this.src=this.dataset.zoom" data-zoom="${esc(api.photoUrl(x.path))}" data-pid="${esc(x.id)}" alt="${esc(x.place.name)} fotoğrafı" loading="lazy">
        ${canDeletePhoto(x) ? `<button type="button" class="icon-del" data-act="gal-del" data-id="${esc(x.id)}" aria-label="Fotoğrafı sil" title="Sil">${ICON_TRASH(18)}</button>` : ""}
      </div>
      <figcaption>
        <button type="button" class="linkbtn" data-act="gal-place" data-id="${esc(x.place.id)}">${esc(x.place.name)}</button>
        <span class="muted">${esc(catLabel(x.place.category))}</span>
        ${blind || !x.photographer ? "" : `<span>📷 ${esc(x.photographer)}</span>`}
        ${x.created_at ? `<span class="muted">${esc(fmtShort(x.created_at.slice(0, 10)))}</span>` : ""}
      </figcaption></figure>`;
  const pane = $("#photos-pane"), sc = pane.scrollTop;
  $("#gallery").innerHTML = `
    <div class="gal-body">
      <div class="gal-head"><h2>Fotoğraflar</h2><button type="button" class="btn primary" data-act="gal-upload">📷 Fotoğraf yükle</button></div>
      <div class="gal-filters">
        <select data-gf="cat" aria-label="Kategori"><option value="">Tüm kategoriler</option>${catOpts.map((c) => option(c.id, catLabel(c.id), gal.cat)).join("")}</select>
        <select data-gf="place" aria-label="Merdiven"><option value="">Tüm merdivenler</option>${placesWith.map((p) => option(p.id, p.name, gal.place)).join("")}</select>
        ${blind ? "" : `<select data-gf="by" aria-label="Fotoğrafı çeken"><option value="">Tüm fotoğrafçılar</option>${people.map((n) => option(n, n, gal.by)).join("")}</select>`}
        <select data-gf="sort" aria-label="Sıralama">${option("new", "Yeniden eskiye", gal.sort)}${option("old", "Eskiden yeniye", gal.sort)}${option("place", "Merdivene göre", gal.sort)}</select>
        <label class="check"><input type="checkbox" data-gf="mine" ${gal.mine ? "checked" : ""}> Benim fotoğraflarım</label>
      </div>
      <div class="count">${list.length} fotoğraf${all.length !== list.length ? ` (toplam ${all.length})` : ""}</div>
      ${shown.length ? `<div class="pgrid">${shown.map(card).join("")}</div>` : `<p class="muted">${all.length ? "Filtreye uyan fotoğraf yok." : "Henüz fotoğraf eklenmemiş. Çekimden sonra yukarıdaki “Fotoğraf yükle” ile ekleyebilirsiniz."}</p>`}
      ${list.length > shown.length ? `<button type="button" class="btn ghost" data-act="gal-more">Daha fazla göster (${list.length - shown.length})</button>` : ""}
    </div>`;
  pane.scrollTop = sc;
}

// ------------------------------------------------------------------ fotoğraf önizleme (aynı sayfada)
// Hız: tam boyutlu fotoğraf inene kadar listedeki küçük önizleme hemen gösterilir (zaten önbellekte),
// yanındaki fotoğraflar arkadan önceden indirilir; böylece ‹ › ve kaydırma anında açılır.
let lbList = [], lbIdx = 0, lbTok = 0;
const lbLoaded = new Set(), lbAsked = new Set();
function lbPreload(i) {
  const x = lbList[(i + lbList.length) % lbList.length];
  if (!x || lbAsked.has(x.src)) return;
  lbAsked.add(x.src);
  const im = new Image(); im.decoding = "async"; im.onload = () => lbLoaded.add(x.src); im.onerror = () => lbAsked.delete(x.src); im.src = x.src;
}
function showLb() {
  const x = lbList[lbIdx], multi = lbList.length > 1, img = $("#lightbox-img"), tok = ++lbTok;
  img.alt = x.alt;
  if (lbLoaded.has(x.src)) { img.classList.remove("lb-low"); img.src = x.src; }
  else {
    img.classList.add("lb-low"); img.src = x.thumb || x.src; // önce küçük hâli
    const im = new Image(); im.decoding = "async";
    const done = (ok) => { if (ok) lbLoaded.add(x.src); if (tok !== lbTok) return; if (ok) img.src = x.src; img.classList.remove("lb-low"); };
    im.onload = () => done(true); im.onerror = () => done(false); im.src = x.src;
    lbAsked.add(x.src);
  }
  $("#lb-count").textContent = multi ? `${lbIdx + 1} / ${lbList.length}` : "";
  $("#lb-prev").hidden = !multi; $("#lb-next").hidden = !multi;
  // Silme: yalnızca kendi yüklediğin fotoğrafta (yönetici hepsinde); sunucu da aynısını denetler
  $("#lb-del").hidden = !(x.id && canDeletePhoto(photoById(x.id) || { id: x.id }));
  if (multi) { lbPreload(lbIdx + 1); lbPreload(lbIdx - 1); setTimeout(() => { if (tok === lbTok) { lbPreload(lbIdx + 2); lbPreload(lbIdx - 2); } }, 300); }
}
function lbStep(d) { if (lbList.length < 2) return; lbIdx = (lbIdx + d + lbList.length) % lbList.length; showLb(); }
function openLightbox(img) {
  const scope = img.closest(".gallery, .expo-grid, .pgrid") || img.parentElement;
  lbList = [...scope.querySelectorAll("img[data-zoom]")].map((i) => ({ src: i.dataset.zoom, thumb: i.currentSrc || i.src, alt: i.alt, id: i.dataset.pid || "" }));
  lbIdx = Math.max(0, lbList.findIndex((x) => x.src === img.dataset.zoom));
  showLb(); $("#dlg-lightbox").showModal();
}
async function lbDelete() {
  const x = lbList[lbIdx]; if (!x?.id) return;
  if (!(await askConfirm("Fotoğraf silinsin mi?", "Bu fotoğraf kalıcı olarak silinir."))) return;
  try { await api.deletePhoto(x.id); } catch (err) { return toast(err.message || "Fotoğraf silinemedi", true); }
  toast("Fotoğraf silindi");
  lbList.splice(lbIdx, 1);
  if (!lbList.length) $("#dlg-lightbox").close(); else { lbIdx = Math.min(lbIdx, lbList.length - 1); showLb(); }
  await reload();
}

// ------------------------------------------------------------------ sergi seçkisi + gizli oylama
// Oy veren kimse saklanmaz. Oy sayılarını yönetici her zaman, diğerleri yalnızca oylama kapalıyken görür.
const expo = { filter: "all", open: false, limit: 10, mine: new Set(), counts: {} };
// Oylama sürerken fotoğrafı çeken kişinin adı ve tahmin ettirebilecek yer bilgisi gizlenir (yönetici hariç).
const hideNames = () => expo.open && !isAdmin();
// Sergi butonu: yönetici her zaman görür; diğerleri yalnızca oylama açıkken.
const updateExpoUi = () => { $("#btn-expo").hidden = !(api.ext2 && (isAdmin() || expo.open)); };
// Kendi eklediği yerin fotoğrafları oylamada kişiye gösterilmez (yönetici hariç).
const expoPhotos = () => {
  const mine = myPhotoIds(); // kişinin kendi yüklediği fotoğraflar oylamada gösterilmez (yönetici hariç)
  return state.places.flatMap((p) => p.place_photos.filter((ph) => isAdmin() || !isMyPhoto(ph)).map((ph) => ({ ...ph, place: p })));
};
const seedOf = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };

async function openExpo() {
  if (!api.ext2) return toast("Sergi özellikleri henüz etkin değil (schema.sql güncellenmeli).", true);
  $("#expo").innerHTML = `<header class="dlg-head"><h2>Sergi seçkisi</h2><button type="button" class="x" data-close aria-label="Kapat">×</button></header><div class="dlg-body"><p class="muted">Yükleniyor…</p></div>`;
  $("#dlg-expo").showModal();
  await refreshExpo();
}
async function refreshExpo() {
  await reload(false, true);
  const [info, mine, counts] = await Promise.all([api.votingInfo(), api.myVotes(), api.voteCounts()]);
  expo.open = info.open; expo.limit = info.limit; expo.mine = new Set(mine); expo.counts = counts;
  updateExpoUi();
  renderExpo();
}
function renderExpo() {
  const showCounts = isAdmin() || !expo.open;
  const votes = (x) => expo.counts[x.id] || 0;
  const F = expo.filter;
  const list = expoPhotos().filter((x) => F === "all" ? true : F === "aday" ? x.exhibit === "aday" : F === "secildi" ? x.exhibit === "secildi" : expo.mine.has(x.id));
  // Oylama sürerken sıra cihaza özgü rastgele (ilk/son sıra avantajını ve yer/kişi gruplamasını önler)
  if (hideNames()) list.sort((a, b) => seedOf(identity.token() + a.id) - seedOf(identity.token() + b.id));
  else if (showCounts) list.sort((a, b) => votes(b) - votes(a));
  const left = expo.limit - expo.mine.size;
  const chip = (k, label) => `<button type="button" class="chip ${F === k ? "active" : ""}" data-f="${k}">${label}</button>`;
  const card = (x) => {
    const url = api.photoUrl(x.path), img = `<img src="${esc(api.thumbUrl(x.path))}" onerror="this.onerror=null;this.src=this.dataset.zoom" alt="${hideNames() ? "Sergi fotoğrafı" : esc(x.place.name)}" data-zoom="${esc(url)}" loading="lazy">`;
    const voted = expo.mine.has(x.id);
    return `<div class="ph ${esc(x.exhibit || "")}">
      ${img}
      ${hideNames() ? "" : `<div class="cap"><b>${esc(x.photographer || "Çeken belirtilmemiş")}</b>
        <span class="muted">${esc(x.place.name)}${x.place.district ? " · " + esc(x.place.district) : ""}</span>
        ${x.exhibit === "secildi" ? `<span class="badge cekildi">Sergide</span>` : (x.exhibit === "aday" && isAdmin() ? `<span class="badge mine">Aday</span>` : "")}
      </div>`}
      <div class="acts">
        ${expo.open ? `<button type="button" class="btn ghost ${voted ? "on" : ""}" data-act="vote" data-id="${esc(x.id)}">${voted ? "♥ Oyumu geri al" : "♡ Oy ver"}</button>` : ""}
        ${isAdmin() ? ["aday", "secildi"].map((v) => `<button type="button" class="btn ghost flag ${x.exhibit === v ? "on" : ""}" data-act="flag" data-id="${esc(x.id)}" data-v="${v}">${v === "aday" ? "Aday" : "Seçildi"}</button>`).join("") : ""}
        ${showCounts ? `<span class="votes">${votes(x)} oy</span>` : ""}
      </div></div>`;
  };
  $("#expo").innerHTML = `
    <header class="dlg-head"><h2>Sergi seçkisi</h2><button type="button" class="x" data-close aria-label="Kapat">×</button></header>
    <div class="dlg-body">
      <div class="expo-bar">
        <div class="grow">${expo.open
          ? `<b>Oylama açık</b> · kalan oy: ${left}/${expo.limit}<br><span class="muted">Beğendiğiniz fotoğraflara oy verin; hepsine oy vermeniz gerekmez. Oyunuz gizlidir, kimin oy verdiği kaydedilmez.</span>`
          : `<b>Oylama kapalı</b><br><span class="muted">Sonuçlar aşağıda görünür.</span>`}</div>
        ${isAdmin() ? `<label class="limit">Oy hakkı <input id="expo-limit" type="number" min="1" max="100" value="${expo.limit}"></label>
          <button type="button" class="btn ghost" data-act="set-limit">Kaydet</button>
          <button type="button" class="btn ghost" data-act="toggle-voting">${expo.open ? "Oylamayı kapat" : "Oylamayı aç"}</button>
          <button type="button" class="btn ghost" data-act="expo-csv">Seçilenleri CSV indir</button>` : ""}
      </div>
      <div class="chips">${chip("all", "Hepsi")}${chip("mine", "Oy verdiklerim")}${chip("secildi", "Sergide")}${isAdmin() ? chip("aday", "Adaylar") : ""}</div>
      ${list.length ? `<div class="expo-grid">${list.map(card).join("")}</div>`
        : `<p class="muted">${expoPhotos().length ? "Bu filtreye uyan fotoğraf yok." : "Henüz fotoğraf yok."}</p>`}
    </div>`;
}
async function onExpoClick(e) {
  const el = e.target.closest("[data-act],[data-f]"); if (!el) return;
  if (el.dataset.f) { expo.filter = el.dataset.f; return renderExpo(); }
  const act = el.dataset.act, id = el.dataset.id;
  try {
    if (act === "vote") {
      const on = !expo.mine.has(id);
      const code = on ? await ensureCode() : "";
      if (code === null) return;
      try { await api.vote(id, on, code); } catch (x) { if (/Davet kodu/.test(x.message)) identity.setCode(""); throw x; }
      if (on) expo.mine.add(id); else expo.mine.delete(id);
      renderExpo(); toast(on ? "Oyunuz kaydedildi" : "Oyunuz geri alındı");
    } else if (act === "flag") {
      const cur = expoPhotos().find((x) => x.id === id)?.exhibit;
      await api.setExhibit(id, cur === el.dataset.v ? null : el.dataset.v); await refreshExpo();
    } else if (act === "set-limit") {
      const n = parseInt($("#expo-limit").value, 10);
      if (!(n >= 1 && n <= 100)) return toast("Oy hakkı 1-100 arasında olmalı.", true);
      await api.setVoteLimit(n); await refreshExpo(); toast("Oy hakkı güncellendi");
    } else if (act === "toggle-voting") {
      await api.setVoting(!expo.open); await refreshExpo(); toast(expo.open ? "Oylama açıldı" : "Oylama kapatıldı");
    } else if (act === "expo-csv") exportExpoCsv();
  } catch (x) { toast(x.message, true); }
}
function exportExpoCsv() {
  const chosen = expoPhotos().filter((x) => x.exhibit === "secildi").sort((a, b) => (expo.counts[b.id] || 0) - (expo.counts[a.id] || 0));
  if (!chosen.length) return toast("Henüz “Seçildi” işaretli fotoğraf yok.", true);
  const safe = (v) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
  const head = ["Fotoğrafı çeken", "Yer", "İlçe", "Çekim tarihi", "Oy", "Fotoğraf adresi"];
  const rows = chosen.map((x) => [x.photographer || "", x.place.name, x.place.district || "", x.place.planned_date || "", expo.counts[x.id] ?? "", isDemo ? "" : api.photoUrl(x.path)]);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿" + [head, ...rows].map((r) => r.map(safe).join(";")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
  a.download = `sergi-secimi-${todayStr()}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// Tüm veriyi (filtreden bağımsız; katılımcı, yorum ve fotoğraf adresleri dahil) JSON yedeği olarak indirir
function exportJson() {
  const data = {
    exported_at: new Date().toISOString(),
    places: state.places.map((p) => ({ ...p, place_photos: p.place_photos.map((ph) => (isDemo ? ph : { ...ph, url: api.photoUrl(ph.path) })) })),
  };
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  a.download = `ankara-merdivenleri-yedek-${todayStr()}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function exportCsv() {
  const safe = (v) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
  const head = ["Tarih", "Saat", "Yer", "Kategori", "İlçe", "Durum", "Ekleyen", "Katılımcı sayısı", "Katılımcılar", "Enlem", "Boylam", "Yol tarifi"];
  const rows = filtered().sort(byDate).map((p) => [
    p.planned_date || "", hhmm(p.meet_time), p.name, catLabel(p.category), p.district, STATUS[p.status], p.author_name, p.attendees.length,
    p.attendees.map(fullName).join("; "), p.lat, p.lng, dirUrl(p),
  ]);
  const csv = "﻿" + [head, ...rows].map((r) => r.map(safe).join(";")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  a.download = `ankara-merdivenleri-${todayStr()}.csv`; a.click(); URL.revokeObjectURL(a.href);
}

// ------------------------------------------------------------------ olaylar
// Geniş ekranda liste ve harita yan yana durur (tek sekme: "Merdivenler ve Harita"); telefonda ayrı sekmelerdir.
const isWide = () => !matchMedia("(max-width: 800px)").matches;
function setView(v) {
  state.view = v; $(".layout").dataset.view = v; document.body.dataset.view = v;
  const shown = isWide() && v === "map" ? "list" : v;
  $$(".tab").forEach((t) => { const on = t.dataset.view === shown; t.classList.toggle("active", on); t.setAttribute("aria-selected", String(on)); });
  if (v !== "photos") setTimeout(() => map.invalidateSize(), 50);
  else showGallery();
}

function bind() {
  $("#btn-new").onclick = () => $("#dlg-new").showModal();
  $("#new-place").onclick = () => { $("#dlg-new").close(); openPlaceForm(); };
  $("#new-photo").onclick = () => { $("#dlg-new").close(); openPhotoForm(); };
  $("#btn-me").onclick = () => { const f = $("#form-me"); f.fullname.value = profileName(); hideError($("#me-error")); $("#dlg-me").showModal(); };
  $("#form-me").addEventListener("submit", (e) => {
    e.preventDefault();
    const n = e.target.fullname.value.trim();
    if (n.length < 2) return showError($("#me-error"), "Adınızı yazın (en az 2 harf).");
    rememberName(n); $("#dlg-me").close(); toast("Adınız kaydedildi");
  });
  $("#btn-csv").onclick = exportCsv;
  $("#btn-json").onclick = exportJson;
  $("#btn-expo").onclick = openExpo;
  // Fotoğrafa dokununca aynı sayfada büyük önizleme (yeni sekme açılmaz)
  document.addEventListener("click", (e) => { const i = e.target.closest("img[data-zoom]"); if (i) openLightbox(i); });
  const lb = $("#dlg-lightbox");
  $("#lb-prev").onclick = () => lbStep(-1);
  $("#lb-next").onclick = () => lbStep(1);
  lb.addEventListener("click", (e) => { if (e.target === lb || e.target.id === "lb-stage") lb.close(); });
  lb.addEventListener("keydown", (e) => { if (e.key === "ArrowLeft") lbStep(-1); else if (e.key === "ArrowRight") lbStep(1); });
  lb.addEventListener("close", () => { lbTok++; $("#lightbox-img").removeAttribute("src"); });
  $("#lb-del").onclick = lbDelete;
  // Parmakla yana kaydırma (iki parmak = yakınlaştırma sayılır, geçilmez)
  let sx = 0, sy = 0, multiTouch = false;
  const stage = $("#lb-stage");
  stage.addEventListener("touchstart", (e) => { multiTouch = e.touches.length > 1; if (e.touches.length === 1) { sx = e.touches[0].clientX; sy = e.touches[0].clientY; } }, { passive: true });
  stage.addEventListener("touchend", (e) => {
    if (multiTouch || e.touches.length || e.target.closest("button")) return;
    const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) lbStep(dx < 0 ? 1 : -1);
  }, { passive: true });
  $("#expo").addEventListener("click", onExpoClick);
  $("#btn-bulk").onclick = () => setBulk(!state.bulk);
  $("#b-all").onclick = () => { filtered().forEach((p) => state.sel.add(p.id)); updateBulkUi(); render(); };
  $("#b-past").onclick = () => {
    const today = todayStr();
    state.places.filter((p) => p.status === "cekildi" && p.planned_date && p.planned_date < today).forEach((p) => state.sel.add(p.id));
    updateBulkUi(); render();
  };
  $("#b-clear").onclick = () => { state.sel.clear(); updateBulkUi(); render(); };
  $("#b-done").onclick = () => bulkStatus("cekildi");
  $("#b-cancel").onclick = () => bulkStatus("iptal");
  $("#b-del").onclick = (e) => {
    if (!state.sel.size) return toast("Önce kayıt seçin.", true);
    armed(e.currentTarget, `Emin misiniz? ${state.sel.size} kayıt silinecek`, () => bulkRun((p) => api.deletePlace(p.id), "silindi"));
  };
  $("#f-mine-places").onchange = (e) => { state.mineP = e.target.checked; render(true); };
  $("#btn-filters").onclick = () => {
    const open = $(".toolbar").classList.toggle("open");
    $("#btn-filters").setAttribute("aria-expanded", String(open));
  };
  $("#btn-admin").onclick = onAdminClick;
  $("#form-admin").addEventListener("submit", submitAdmin);
  $("#btn-fb").onclick = openFeedback;
  $("#btn-help").onclick = () => { $("#help .help-body").scrollTop = 0; $("#dlg-help").showModal(); };
  $("#form-fb").addEventListener("submit", submitFeedback);
  $("#btn-fb-admin").onclick = openFeedbackList;
  $("#btn-stats").onclick = openStats;
  $("#stats").addEventListener("click", (e) => { if (e.target.closest("[data-act=stats-refresh]")) openStats(); });
  $("#stats").addEventListener("pointermove", chartTip);
  $("#stats").addEventListener("pointerdown", chartTip);
  $("#stats").addEventListener("pointerleave", () => { const t = $("#stats .chart-tip"); if (t) t.hidden = true; });
  $("#fb-list").addEventListener("click", (e) => {
    const b = e.target.closest("[data-act=fb-del]"); if (!b) return;
    armed(b, "Sil?", async () => {
      try { await api.deleteFeedback(b.dataset.id); openFeedbackList(); } catch (x) { toast(x.message, true); }
    });
  });
  $("#cat-chips").addEventListener("click", (e) => {
    const c = e.target.closest(".chip"); if (!c) return;
    state.cat = c.dataset.cat; renderCatChips(); render(true);
  });
  $("#gallery").addEventListener("change", (e) => {
    const k = e.target.dataset.gf; if (!k) return;
    gal[k] = k === "mine" ? e.target.checked : e.target.value; gal.limit = 48; renderGallery();
  });
  $("#gallery").addEventListener("click", (e) => {
    const el = e.target.closest("[data-act]"); if (!el) return;
    if (el.dataset.act === "gal-more") { gal.limit += 48; renderGallery(); }
    else if (el.dataset.act === "gal-place") openDetail(el.dataset.id);
    else if (el.dataset.act === "gal-del") askConfirm("Fotoğraf silinsin mi?", "Bu fotoğraf kalıcı olarak silinir.").then(async (ok) => {
      if (!ok) return;
      try { await api.deletePhoto(el.dataset.id); toast("Fotoğraf silindi"); await reload(); }
      catch (err) { toast(err.message || "Fotoğraf silinemedi", true); }
    });
    else if (el.dataset.act === "gal-upload") openPhotoForm(gal.place);
  });
  $("#btn-cats").onclick = openCats;
  $("#btn-cats-admin").onclick = openCats;
  $("#cats").addEventListener("click", onCatsClick);
  $("#cats").addEventListener("input", (e) => {
    if (!catEdit) return;
    if (e.target.id === "cat-name") catEdit.name = e.target.value;
    else if (e.target.id === "cat-color") catEdit.color = e.target.value;
  });
  $("#cats").addEventListener("change", (e) => {
    if (!catEdit) return;
    if (e.target.id === "cat-parent") { catEdit.parent = e.target.value; renderCats(); }
    else if (e.target.dataset.kid) { if (e.target.checked) catEdit.children.add(e.target.dataset.kid); else catEdit.children.delete(e.target.dataset.kid); }
  });
  $("#f-search").oninput = (e) => { state.q = e.target.value; render(); };
  $("#f-status").onchange = (e) => { state.status = e.target.value; render(true); };
  $("#f-when").onchange = (e) => { state.when = e.target.value; render(true); };
  $("#f-mine").onchange = (e) => { state.mine = e.target.checked; render(true); };
  $$(".tab").forEach((t) => (t.onclick = () => setView(t.dataset.view)));
  $("#list").onclick = (e) => {
    const c = e.target.closest(".card"); if (!c) return;
    if (state.bulk) toggleSel(c.dataset.id); else openDetail(c.dataset.id);
  };

  $$("dialog").forEach((d) => {
    d.addEventListener("click", (e) => { if (e.target.closest("[data-close]")) d.close(); else if (e.target === d && d.id === "dlg-detail") d.close(); });
  });
  $("#dlg-detail").addEventListener("close", () => { state.detailId = null; history.replaceState(null, "", location.pathname + location.search); });
  $("#dlg-code").addEventListener("close", () => { if (codeResolve) { const r = codeResolve; codeResolve = null; r(null); } });

  $("#detail").addEventListener("click", onDetailClick);
  $("#form-place").addEventListener("submit", submitPlace);
  $("#form-photo").addEventListener("submit", submitPhotos);
  $("#form-photo").place.addEventListener("change", updatePhotoQuota);
  const ppq = $("#photo-place-q");
  ppq.addEventListener("focus", () => { showPlaceList(true); if ($("#pp-search").classList.contains("sel")) ppq.select(); });
  // Seçili merdivenin adı silinip/değiştirilirse seçim kalkar ve yazılana göre aranır
  ppq.addEventListener("input", () => { if ($("#pp-search").classList.contains("sel")) { setPhotoPlace(null); } showPlaceList(true); });
  $("#pp-clear").addEventListener("click", () => { setPhotoPlace(""); ppq.focus(); });
  ppq.addEventListener("keydown", (e) => {
    const n = ppRows().length, open = !$("#photo-place-list").hidden;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return showPlaceList(true);
      if (n) { ppAct = (ppAct + (e.key === "ArrowDown" ? 1 : -1) + n) % n; markPlaceRow(); }
    } else if (e.key === "Enter") {
      e.preventDefault(); const li = ppRows()[ppAct]; if (li) setPhotoPlace(li.dataset.id);
    } else if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); showPlaceList(false); }
  });
  $("#photo-place-list").addEventListener("click", (e) => { const li = e.target.closest("li[data-id]"); if (li) setPhotoPlace(li.dataset.id); });
  $("#pp-add").addEventListener("click", addPlaceFromPhotoForm);
  // Listeye basınca odak kutudan kaçıp listeyi kapatmasın: basma anındaki odak değişimi engellenir
  $("#photo-place-list").addEventListener("mousedown", (e) => e.preventDefault());
  // Liste yalnızca gerçekten başka bir yere dokunulunca ya da başka bir alana geçilince kapanır
  // (eskiden her odak değişiminde kapanıyordu; basma anında liste kaybolduğu için seçim tutmuyordu)
  const dlgPhoto = $("#dlg-photo");
  dlgPhoto.addEventListener("pointerdown", (e) => { if (!e.target.closest("#pp-search")) showPlaceList(false); });
  dlgPhoto.addEventListener("focusin", (e) => { const t = e.target; if (!t.closest("#pp-search") && t.matches("input, select, textarea, button")) showPlaceList(false); });
  $("#form-rsvp").addEventListener("submit", submitRsvp);

  $("#form-code").addEventListener("submit", async (e) => {
    e.preventDefault();
    const code = e.target.code.value.trim(); const err = $("#code-error");
    if (!code) return showError(err, "Kodu girin.");
    if (await api.checkCode(code)) {
      identity.setCode(code);
      const r = codeResolve; codeResolve = null; $("#dlg-code").close(); if (r) r(code);
    } else showError(err, "Davet kodu hatalı.");
  });

  $("#photo-input").addEventListener("change", (e) => {
    const room = Math.max(0, photoRoom() - pendingFiles.length);
    pendingFiles.push(...[...e.target.files].filter((f) => f.type.startsWith("image/")).slice(0, room));
    e.target.value = ""; renderPreviews();
  });

  const doSearch = async () => {
    const q = $("#addr-q").value.trim(), ul = $("#addr-results"); if (!q) return;
    ul.hidden = false; ul.innerHTML = `<li class="muted">Aranıyor…</li>`;
    try {
      const res = await searchAddress(q);
      ul.innerHTML = res.length ? "" : `<li class="muted">Sonuç bulunamadı. Yalnızca cadde/sokak adını ya da yakındaki bilinen bir yeri (park, cami, okul) yazmayı deneyin; Google Maps bağlantısı ya da koordinat da yapıştırabilirsiniz. Ya da haritaya dokunun.</li>`;
      for (const r of res) {
        const li = document.createElement("li"); li.tabIndex = 0; li.textContent = r.name;
        const choose = () => {
          ul.hidden = true;
          if (!inBounds(r.lat, r.lng)) return toast("Bu konum Ankara çevresinde değil.", true);
          setPick(r.lat, r.lng, 17);
          const f = $("#form-place"); if (!f.address.value && !r.name.startsWith("Koordinat")) f.address.value = r.name.split(",").slice(0, 3).join(",").trim();
        };
        li.onclick = choose; li.onkeydown = (ev) => { if (ev.key === "Enter") choose(); };
        ul.append(li);
      }
    } catch (x) { ul.innerHTML = `<li class="muted">${esc(x.message)}</li>`; }
  };
  $("#btn-addr").onclick = doSearch;
  $("#addr-q").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); doSearch(); } });
  $("#btn-geo").onclick = () => {
    if (!navigator.geolocation) return toast("Tarayıcı konum desteklemiyor.", true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude: lat, longitude: lng } = pos.coords;
        if (!inBounds(lat, lng)) return toast("Konumunuz Ankara çevresinde görünmüyor.", true);
        setPick(lat, lng, 18);
      },
      () => toast("Konum alınamadı, haritaya dokunarak işaretleyin.", true), { enableHighAccuracy: true, timeout: 10000 });
  };

  // Otomatik yenileme: form pencereleri (yazarken) ve seçili fotoğraf varken durur; sayfa görünürken 10 sn'de bir.
  // Detay penceresi açıkken de yenilenir; böylece yeni katılımcılar anında görünür.
  const busy = () => $$("dialog[open]").some((d) => d.id !== "dlg-detail") || !!$("#detail input[type=file]")?.files?.length || !!$("#comment-body")?.value;
  const refresh = () => {
    if (document.hidden) return;
    // Sergi butonu, oylama açılıp kapanınca yönetici dışındakilere görünür/gizlenir
    if (api.ext2) api.votingInfo().then((vi) => { if (vi.open !== expo.open) { expo.open = vi.open; updateExpoUi(); } expo.limit = vi.limit; });
    if (!busy()) reload(false, true);
  };
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("focus", refresh);
  window.addEventListener("online", refresh);
  setInterval(refresh, 10000);
}

// ------------------------------------------------------------------ başlangıç
(async function main() {
  $("#demo-banner").hidden = !isDemo;
  if (!FEATURES.rsvp) $("#f-mine").closest("label").hidden = true;
  updateAdminUi();
  initMap(); bind(); updateMeUi(); setView(state.view);
  const info = await api.init(); state.codeRequired = info.codeRequired;
  if (!isDemo && !isAdmin()) api.logVisit(); // ziyaret sayacı (yönetici girişleri sayılmaz)
  if (api.ext2) { const vi = await api.votingInfo(); expo.open = vi.open; expo.limit = vi.limit; }
  updateExpoUi();
  if (isAdmin() && !(await api.checkAdmin(identity.admin()).catch(() => true))) { identity.setAdmin(""); updateAdminUi(); }
  await reload(true);
  const m = location.hash.match(/^#yer=([0-9a-f-]{36})$/i);
  if (m && state.places.some((p) => p.id === m[1])) openDetail(m[1]);
})();
