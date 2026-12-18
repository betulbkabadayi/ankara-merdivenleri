// Veri katmanı: Supabase (PostgREST + Storage) veya demo (localStorage).
// Giriş yok: yazma işlemleri cihaz anahtarı (edit token) ve isteğe bağlı davet koduyla yapılır.

const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { localStorage.setItem(k, JSON.stringify(v)); },
};

function randomToken() {
  const a = new Uint8Array(24);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}
function uuid() { return crypto.randomUUID(); }

// ---- Cihaz kimliği: bu cihazda oluşturulan kayıtları düzenleme yetkisi
export const identity = {
  token() {
    let t = LS.get("st_token", null);
    if (!t) { t = randomToken(); LS.set("st_token", t); }
    return t;
  },
  mine(kind) { return new Set(LS.get("st_mine_" + kind, [])); },
  addMine(kind, id) { const s = identity.mine(kind); s.add(id); LS.set("st_mine_" + kind, [...s]); },
  removeMine(kind, id) { const s = identity.mine(kind); s.delete(id); LS.set("st_mine_" + kind, [...s]); },
  code() { return LS.get("st_code", ""); },
  setCode(c) { LS.set("st_code", c); },
  admin() { return LS.get("st_admin", ""); },
  setAdmin(c) { LS.set("st_admin", c); },
  profile() { return LS.get("st_profile", { first: "", last: "" }); },
  setProfile(p) { LS.set("st_profile", p); },
};

// Küçük önizleme dosyası: özgün fotoğrafın yanında "<ad>_t.jpg" olarak saklanır (listelerde veri tasarrufu).
const thumbPath = (path) => path.replace(/\.jpg$/, "_t.jpg");

// Kategori tablosu henüz kurulmadıysa (schema.sql çalıştırılmadıysa) kullanılan sabit liste.
export const DEFAULT_CATS = [
  { id: "dis_mekan", name: "Dış mekan", parent_id: null, color: "#d9641e", sort: 1 },
  { id: "ic_mekan", name: "İç mekan", parent_id: null, color: "#2563c9", sort: 2 },
  { id: "diger", name: "Diğer", parent_id: null, color: "#6b7280", sort: 3 },
];

const ERRORS = {
  KATEGORI_VAR: "Bu adla bir kategori zaten var.",
  KATEGORI_SEVIYE: "Kategoriler en fazla iki seviyeli olabilir (ana kategori › alt kategori). Altkategorisi olan bir kategori başka bir kategorinin altına alınamaz.",
  KATEGORI_KULLANIMDA: "Bu kategoride yer var. Önce yerleri başka bir kategoriye taşıyın.",
  KATEGORI_ALT_VAR: "Bu kategorinin altkategorileri var. Önce onları silin ya da taşıyın.",
  DAVET_KODU_HATALI: "Davet kodu hatalı.",
  COK_FAZLA_ISTEK: "Çok fazla istek geldi, bir dakika sonra tekrar deneyin.",
  YETKISIZ: "Bu kaydı düzenleme yetkiniz yok (başka cihazdan eklenmiş olabilir).",
  GECERSIZ_ANAHTAR: "Cihaz anahtarı geçersiz, sayfayı yenileyin.",
  KONTENJAN_DOLU: "Bu çekimin kontenjanı dolu.",
  ZATEN_KATILIYOR: "Bu isimle zaten katılım kaydı var.",
  FOTOGRAF_LIMITI: "Bir merdivene en fazla 10 fotoğraf ekleyebilirsiniz.",
  YER_YOK: "Bu yer artık yok.",
  OYLAMA_KAPALI: "Oylama şu an kapalı.",
  OY_LIMITI: "Oy hakkınızı doldurdunuz. Yeni oy için önce bir oyunuzu geri alın.",
  KENDI_FOTOGRAF: "Kendi eklediğiniz yerin fotoğraflarına oy veremezsiniz.",
  GECERSIZ_DEGER: "Geçersiz değer.",
  FOTOGRAF_YOK: "Bu fotoğraf artık yok ya da sergi izni verilmemiş.",
  BASKA_FOTOGRAF_VAR: "Bu merdivende başkalarının yüklediği fotoğraflar var; yeri yalnızca yönetici silebilir. Kaydı düzenleyebilir ya da durumunu “İptal” yapabilirsiniz.",
  add_feedback: "Geri bildirim henüz etkin değil (schema.sql güncellenmeli).",
  list_feedback: "Geri bildirim henüz etkin değil (schema.sql güncellenmeli).",
  visit_stats: "Ziyaretçi istatistiği henüz etkin değil (schema.sql güncellenmeli).",
};
function friendly(msg) {
  for (const k of Object.keys(ERRORS)) if (msg && msg.includes(k)) return new Error(ERRORS[k]);
  if (msg && /check constraint|violates/.test(msg)) return new Error("Girilen bilgiler geçerli değil, alanları kontrol edin.");
  return new Error(msg || "Bilinmeyen hata");
}

const cfg = window.APP_CONFIG || {};
const params = new URLSearchParams(location.search);
export const isDemo = !cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY || params.get("demo") === "1";

// ======================================================= Supabase
const remote = {
  headers(extra = {}) {
    return { apikey: cfg.SUPABASE_ANON_KEY, Authorization: "Bearer " + cfg.SUPABASE_ANON_KEY, ...extra };
  },
  async request(path, opts = {}) {
    const res = await fetch(cfg.SUPABASE_URL + path, { cache: "no-store", ...opts, headers: this.headers(opts.headers) });
    const text = await res.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = text; }
    if (!res.ok) throw friendly((body && (body.message || body.error)) || String(text));
    return body;
  },
  rpc(name, args) {
    return this.request("/rest/v1/rpc/" + name, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(args),
    });
  },
  ext2: false,
  catExt: false, // categories tablosu var mı?
  ext: false, // yeni alanlar (saat, buluşma yeri, pratik bilgi, yorumlar) veritabanında var mı?
  async init() {
    // schema.sql güncel çalıştırılmadıysa yeni özellikler gizlenir, uygulama eskisi gibi çalışır.
    this.ext = await this.request("/rest/v1/places?select=meet_time&limit=1").then(() => true, () => false);
    // Sergi alanları (fotoğrafı çeken, sergi izni, oylama) için ayrı kontrol
    this.ext2 = await this.request("/rest/v1/place_photos?select=photographer&limit=1").then(() => true, () => false);
    this.catExt = await this.request("/rest/v1/categories?select=id&limit=1").then(() => true, () => false);
    try { return { codeRequired: !!(await this.rpc("code_required", {})) }; } catch { return { codeRequired: false }; }
  },
  checkCode: (code) => remote.rpc("check_code", { p_code: code }),
  checkAdmin: (token) => remote.rpc("check_admin", { p_admin: token }), // oturum anahtarı geçerli mi?
  adminLogin: (code) => remote.rpc("admin_login", { p_code: code }),
  adminLogout: () => remote.rpc("admin_logout", { p_admin: identity.admin() || null }),
  listPlaces() {
    const sel = "id,name,category,lat,lng,district,address,planned_date,notes,status,max_attendees,author_name,created_at," +
      (this.ext ? "meet_time,meet_point,info,place_comments(id,author_name,body,created_at)," : "") +
      `place_photos(id,path,created_at${this.ext2 ? ",photographer,consent,exhibit" : ""}),attendees(id,first_name,last_name,created_at)`;
    return this.request("/rest/v1/places?select=" + encodeURIComponent(sel) + "&order=planned_date.asc.nullslast,created_at.asc");
  },
  async addPlace(d, code) {
    const id = await this.rpc("add_place", {
      p_code: code || null, p_token: identity.token(), p_name: d.name, p_category: d.category,
      p_lat: d.lat, p_lng: d.lng, p_district: d.district || null, p_address: d.address || null,
      p_planned_date: d.planned_date, p_notes: d.notes || null, p_author: d.author,
      p_max_attendees: d.max_attendees || null, ...this.extArgs(d),
    });
    identity.addMine("places", id);
    return id;
  },
  extArgs(d) {
    return this.ext ? { p_meet_time: d.meet_time || null, p_meet_point: d.meet_point || null, p_info: d.info || null } : {};
  },
  updatePlace(id, d) {
    return this.rpc("update_place", {
      p_token: identity.token(), p_id: id, p_name: d.name, p_category: d.category,
      p_district: d.district || null, p_address: d.address || null, p_planned_date: d.planned_date,
      p_notes: d.notes || null, p_status: d.status, p_max_attendees: d.max_attendees || null,
      p_lat: d.lat ?? null, p_lng: d.lng ?? null, p_admin: identity.admin() || null, ...this.extArgs(d),
    });
  },
  async addComment(placeId, author, body, code) {
    const id = await this.rpc("add_comment", {
      p_code: code || null, p_token: identity.token(), p_place_id: placeId, p_author: author, p_body: body,
    });
    identity.addMine("comments", id);
    return id;
  },
  async deleteComment(id) {
    await this.rpc("delete_comment", { p_token: identity.token(), p_id: id, p_admin: identity.admin() || null });
    identity.removeMine("comments", id);
  },
  async photoPaths(filter) {
    const rows = await this.request("/rest/v1/place_photos?select=path&" + filter);
    return rows.map((r) => r.path);
  },
  // Veritabanı kaydı silindikten sonra dosyalar yetim kalır; yetim dosyaları Storage API ile sileriz (en iyi çaba).
  async removeFiles(paths) {
    if (!paths.length) return;
    paths = paths.flatMap((p) => [p, thumbPath(p)]); // küçük önizleme dosyası da silinir
    try {
      await this.request("/storage/v1/object/place-photos", {
        method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: paths }),
      });
    } catch (e) { console.warn("Dosya temizliği başarısız:", e.message); }
  },
  // ---- Kategoriler
  async listCategories() {
    if (!this.catExt) return DEFAULT_CATS;
    // "Diğer" her zaman listenin sonunda durur
    return this.request("/rest/v1/categories?select=id,name,parent_id,color,sort,created_at&order=sort.asc,name.asc")
      .then((rows) => [...rows.filter((c) => c.name !== "Diğer"), ...rows.filter((c) => c.name === "Diğer")]);
  },
  async addCategory(d, code) {
    const id = await this.rpc("add_category", {
      p_code: code || null, p_token: identity.token(), p_name: d.name, p_parent: d.parent_id || null, p_color: d.color || null,
    });
    identity.addMine("categories", id);
    return id;
  },
  updateCategory(id, d) {
    return this.rpc("update_category", {
      p_token: identity.token(), p_id: id, p_name: d.name, p_parent: d.parent_id || null, p_color: d.color || null,
      p_admin: identity.admin() || null,
    });
  },
  async deleteCategory(id) {
    await this.rpc("delete_category", { p_token: identity.token(), p_id: id, p_admin: identity.admin() || null });
    identity.removeMine("categories", id);
  },
  async deletePlace(id) {
    const paths = await this.photoPaths("place_id=eq." + id).catch(() => []);
    await this.rpc("delete_place", { p_token: identity.token(), p_id: id, p_admin: identity.admin() || null });
    identity.removeMine("places", id);
    await this.removeFiles(paths);
  },
  // Herkes her merdivene fotoğraf ekleyebilir. meta: { photographer, code, thumb (küçük önizleme blob'u) }
  async addPhoto(placeId, blob, meta = {}) {
    const path = `${placeId}/${uuid()}.jpg`;
    const put = (p, b) => this.request(`/storage/v1/object/place-photos/${p}`, {
      method: "POST", headers: { "Content-Type": b.type || "image/jpeg", "x-upsert": "false" }, body: b,
    });
    await put(path, blob);
    if (meta.thumb) await put(thumbPath(path), meta.thumb).catch(() => {}); // önizleme yoksa liste özgün fotoğrafa döner
    try {
      const id = await this.rpc("add_photo", {
        p_token: identity.token(), p_place_id: placeId, p_path: path, p_admin: identity.admin() || null,
        ...(this.ext2 ? { p_photographer: meta.photographer || null, p_consent: true } : {}),
        ...(meta.code ? { p_code: meta.code } : {}),
      });
      // Dönen değer beklenen kimlik değilse (dizi/nesne vb.) ya da boşsa, kimlik dosya yolundan sorgulanır; bu cihazın "benim" listesi hiç boş kalmasın
      const isId = (v) => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);
      let pid = isId(id) ? id : (Array.isArray(id) ? id.find(isId) : id && typeof id === "object" ? Object.values(id).find(isId) : null);
      if (!pid) pid = (await this.request("/rest/v1/place_photos?select=id&path=eq." + encodeURIComponent(path)).catch(() => []))?.[0]?.id;
      if (pid) identity.addMine("photos", pid);
      return pid || id;
    } catch (e) { await this.removeFiles([path]); throw e; } // kayıt reddedilirse yüklenen dosyalar temizlenir
  },
  // ---- Sergi oylaması (gizli oy: sunucu oy verenin kimliğini saklamaz)
  votingInfo: () => remote.rpc("voting_info", {}).then((v) => ({ open: !!v?.open, limit: v?.limit || 10 }), () => ({ open: false, limit: 10 })),
  setVoteLimit: (n) => remote.rpc("set_vote_limit", { p_admin: identity.admin() || null, p_limit: n }),
  myVotes: () => remote.rpc("my_votes", { p_token: identity.token() }).catch(() => []),
  async voteCounts() {
    const rows = await this.rpc("vote_counts", { p_admin: identity.admin() || null }).catch(() => []);
    return Object.fromEntries(rows.map((r) => [r.photo_id, Number(r.votes)]));
  },
  async vote(photoId, on, code) {
    await this.rpc("vote_photo", { p_code: code || null, p_token: identity.token(), p_photo_id: photoId, p_on: on });
  },
  setVoting: (open) => remote.rpc("set_voting", { p_admin: identity.admin() || null, p_open: open }),
  setExhibit: (photoId, status) => remote.rpc("set_photo_exhibit", { p_admin: identity.admin() || null, p_photo_id: photoId, p_status: status || null }),
  async deletePhoto(photoId) {
    const paths = await this.photoPaths("id=eq." + photoId).catch(() => []);
    await this.rpc("delete_photo", { p_token: identity.token(), p_photo_id: photoId, p_admin: identity.admin() || null });
    await this.removeFiles(paths);
  },
  async addAttendee(placeId, first, last, code) {
    const id = await this.rpc("add_attendee", {
      p_code: code || null, p_token: identity.token(), p_place_id: placeId, p_first: first, p_last: last,
    });
    identity.addMine("attendees", id);
    return id;
  },
  async removeAttendee(id) {
    await this.rpc("remove_attendee", { p_token: identity.token(), p_id: id, p_admin: identity.admin() || null });
    identity.removeMine("attendees", id);
  },
  addFeedback(author, body) { return this.rpc("add_feedback", { p_token: identity.token(), p_author: author || null, p_body: body }); },
  listFeedback() { return this.rpc("list_feedback", { p_admin: identity.admin() || null }); },
  // Ziyaret sayacı: sayfa her açıldığında bir kez; hata olursa sessizce geçilir
  logVisit() { return this.rpc("log_visit", { p_visitor: identity.token() }).catch(() => {}); },
  visitStats() { return this.rpc("visit_stats", { p_admin: identity.admin() || null }); },
  deleteFeedback(id) { return this.rpc("delete_feedback", { p_admin: identity.admin() || null, p_id: id }); },
  photoUrl: (path) => `${cfg.SUPABASE_URL}/storage/v1/object/public/place-photos/${path}`,
  thumbUrl: (path) => `${cfg.SUPABASE_URL}/storage/v1/object/public/place-photos/${thumbPath(path)}`,
};

// ======================================================= Demo (localStorage)
const demo = {
  ext: true, ext2: true, catExt: true,
  db() { return { comments: [], votes: [], categories: DEFAULT_CATS.map((c) => ({ ...c })), ...LS.get("st_demo_db", { places: [], photos: [], attendees: [] }) }; },
  async listCategories() { return this.db().categories; },
  async addCategory(d) {
    const db = this.db(), name = (d.name || "").trim();
    if (name.length < 2) throw friendly("GECERSIZ_DEGER");
    if (d.parent_id && !db.categories.some((c) => c.id === d.parent_id && !c.parent_id)) throw friendly("KATEGORI_SEVIYE");
    if (db.categories.some((c) => c.name.toLowerCase() === name.toLowerCase() && (c.parent_id || null) === (d.parent_id || null))) throw friendly("KATEGORI_VAR");
    const id = "k_" + uuid().slice(0, 10);
    db.categories.push({ id, name, parent_id: d.parent_id || null, color: d.color || null, sort: 100 });
    this.save(db); identity.addMine("categories", id); return id;
  },
  async updateCategory(id, d) {
    const db = this.db(), c = db.categories.find((x) => x.id === id), name = (d.name || "").trim();
    if (!c) throw friendly("YETKISIZ");
    if (name.length < 2) throw friendly("GECERSIZ_DEGER");
    if (d.parent_id && (d.parent_id === id || !db.categories.some((x) => x.id === d.parent_id && !x.parent_id) || db.categories.some((x) => x.parent_id === id))) throw friendly("KATEGORI_SEVIYE");
    if (db.categories.some((x) => x.id !== id && x.name.toLowerCase() === name.toLowerCase() && (x.parent_id || null) === (d.parent_id || null))) throw friendly("KATEGORI_VAR");
    Object.assign(c, { name, parent_id: d.parent_id || null, color: d.color || null }); this.save(db);
  },
  async deleteCategory(id) {
    const db = this.db();
    if (db.places.some((p) => p.category === id)) throw friendly("KATEGORI_KULLANIMDA");
    if (db.categories.some((c) => c.parent_id === id)) throw friendly("KATEGORI_ALT_VAR");
    db.categories = db.categories.filter((c) => c.id !== id); this.save(db); identity.removeMine("categories", id);
  },
  save(db) {
    try { LS.set("st_demo_db", db); } catch { throw new Error("Demo depolama dolu (fotoğraf çok büyük)."); }
  },
  async init() { return { codeRequired: false }; },
  async checkCode() { return true; },
  async checkAdmin() { return false; },
  async adminLogin() { return null; },
  async adminLogout() {},
  async listPlaces() {
    const db = this.db();
    return db.places.map((p) => ({
      ...p,
      place_photos: db.photos.filter((x) => x.place_id === p.id),
      attendees: db.attendees.filter((x) => x.place_id === p.id),
      place_comments: db.comments.filter((x) => x.place_id === p.id),
    })).sort((a, b) => (a.planned_date || "9999").localeCompare(b.planned_date || "9999"));
  },
  async addPlace(d) {
    const db = this.db(); const id = uuid();
    db.places.push({
      id, name: d.name.trim(), category: d.category, lat: d.lat, lng: d.lng, district: d.district || null,
      address: d.address || null, planned_date: d.planned_date, notes: d.notes || null, status: "onerildi",
      max_attendees: d.max_attendees || null, author_name: d.author.trim(), created_at: new Date().toISOString(),
      meet_time: d.meet_time || null, meet_point: d.meet_point || null, info: d.info || null,
    });
    this.save(db); identity.addMine("places", id); return id;
  },
  async updatePlace(id, d) {
    const db = this.db(); const p = db.places.find((x) => x.id === id);
    if (!p) throw friendly("YER_YOK");
    Object.assign(p, {
      name: d.name.trim(), category: d.category, district: d.district || null, address: d.address || null,
      planned_date: d.planned_date || null, notes: d.notes || null, status: d.status, max_attendees: d.max_attendees || null,
      lat: d.lat ?? p.lat, lng: d.lng ?? p.lng,
      meet_time: d.meet_time || null, meet_point: d.meet_point || null, info: d.info || null,
    });
    this.save(db);
  },
  async addComment(placeId, author, body) {
    const db = this.db();
    if (!db.places.some((x) => x.id === placeId)) throw friendly("YER_YOK");
    const id = uuid();
    db.comments.push({ id, place_id: placeId, author_name: author.trim(), body: body.trim(), created_at: new Date().toISOString() });
    this.save(db); identity.addMine("comments", id); return id;
  },
  async deleteComment(id) {
    const db = this.db(); db.comments = db.comments.filter((x) => x.id !== id);
    this.save(db); identity.removeMine("comments", id);
  },
  async deletePlace(id) {
    const db = this.db();
    db.places = db.places.filter((x) => x.id !== id);
    db.photos = db.photos.filter((x) => x.place_id !== id);
    db.attendees = db.attendees.filter((x) => x.place_id !== id);
    db.comments = db.comments.filter((x) => x.place_id !== id);
    this.save(db); identity.removeMine("places", id);
  },
  async addPhoto(placeId, blob, meta = {}) {
    const db = this.db();
    if (db.photos.filter((x) => x.place_id === placeId && identity.mine("photos").has(x.id)).length >= 10) throw friendly("FOTOGRAF_LIMITI");
    const dataUrl = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob); });
    const id = uuid();
    db.photos.push({ id, place_id: placeId, path: dataUrl, photographer: meta.photographer || null, consent: true, exhibit: null, created_at: new Date().toISOString() });
    this.save(db); identity.addMine("photos", id); return id;
  },
  // Demo: tek kullanıcı; oylama her zaman açık, sonuçlar yalnızca oylama kapalıyken görünürdü (demoda gizli).
  async votingInfo() { return { open: true, limit: 10 }; },
  async setVoteLimit() {},
  async myVotes() { return this.db().votes; },
  async voteCounts() { return {}; },
  async vote(photoId, on) {
    const db = this.db(), has = db.votes.includes(photoId);
    if (on && !has) { if (db.votes.length >= 10) throw friendly("OY_LIMITI"); db.votes.push(photoId); }
    if (!on) db.votes = db.votes.filter((x) => x !== photoId);
    this.save(db);
  },
  async setVoting() {},
  async setExhibit() {},
  async deletePhoto(photoId) { const db = this.db(); db.photos = db.photos.filter((x) => x.id !== photoId); this.save(db); },
  async addAttendee(placeId, first, last) {
    const db = this.db(); const p = db.places.find((x) => x.id === placeId);
    if (!p) throw friendly("YER_YOK");
    const mine = db.attendees.filter((x) => x.place_id === placeId);
    if (p.max_attendees && mine.length >= p.max_attendees) throw friendly("KONTENJAN_DOLU");
    const key = (first + " " + last).trim().toLowerCase();
    if (mine.some((x) => (x.first_name + " " + x.last_name).toLowerCase() === key)) throw friendly("ZATEN_KATILIYOR");
    const id = uuid();
    db.attendees.push({ id, place_id: placeId, first_name: first.trim(), last_name: last.trim(), created_at: new Date().toISOString() });
    this.save(db); identity.addMine("attendees", id); return id;
  },
  async removeAttendee(id) {
    const db = this.db(); db.attendees = db.attendees.filter((x) => x.id !== id);
    this.save(db); identity.removeMine("attendees", id);
  },
  async addFeedback(author, body) {
    const db = this.db(); db.feedback = db.feedback || [];
    db.feedback.unshift({ id: uuid(), author_name: author?.trim() || null, body: body.trim(), created_at: new Date().toISOString() });
    this.save(db);
  },
  async listFeedback() { return this.db().feedback || []; },
  async logVisit() {},
  async visitStats() { throw new Error("Demo modunda ziyaretçi istatistiği yok."); },
  async deleteFeedback(id) { const db = this.db(); db.feedback = (db.feedback || []).filter((x) => x.id !== id); this.save(db); },
  photoUrl: (path) => path,
  thumbUrl: (path) => path,
};

const impl = isDemo ? demo : remote;
export const api = {
  init: () => impl.init(),
  get ext() { return impl.ext; },
  get ext2() { return impl.ext2; },
  votingInfo: () => impl.votingInfo(),
  setVoteLimit: (n) => impl.setVoteLimit(n),
  myVotes: () => impl.myVotes(),
  voteCounts: () => impl.voteCounts(),
  vote: (id, on, code) => impl.vote(id, on, code),
  setVoting: (open) => impl.setVoting(open),
  setExhibit: (id, status) => impl.setExhibit(id, status),
  addComment: (pid, author, body, code) => impl.addComment(pid, author, body, code),
  get catExt() { return impl.catExt; },
  listCategories: () => impl.listCategories(),
  addCategory: (d, code) => impl.addCategory(d, code),
  updateCategory: (id, d) => impl.updateCategory(id, d),
  deleteCategory: (id) => impl.deleteCategory(id),
  deleteComment: (id) => impl.deleteComment(id),
  checkCode: (c) => impl.checkCode(c),
  checkAdmin: (c) => impl.checkAdmin(c),
  adminLogin: (c) => impl.adminLogin(c),
  adminLogout: () => impl.adminLogout(),
  listPlaces: () => impl.listPlaces(),
  addPlace: (d, code) => impl.addPlace(d, code),
  updatePlace: (id, d) => impl.updatePlace(id, d),
  deletePlace: (id) => impl.deletePlace(id),
  addPhoto: (id, blob, meta) => impl.addPhoto(id, blob, meta),
  deletePhoto: (id) => impl.deletePhoto(id),
  addAttendee: (pid, f, l, code) => impl.addAttendee(pid, f, l, code),
  removeAttendee: (id) => impl.removeAttendee(id),
  addFeedback: (a, b) => impl.addFeedback(a, b),
  listFeedback: () => impl.listFeedback(),
  logVisit: () => impl.logVisit(),
  visitStats: () => impl.visitStats(),
  deleteFeedback: (id) => impl.deleteFeedback(id),
  photoUrl: (p) => impl.photoUrl(p),
  thumbUrl: (p) => impl.thumbUrl(p),
};

// ---- Fotoğraf küçültme (1200 px, JPEG)
export async function resizeImage(file, maxSide = isDemo ? 640 : 1200, quality = 0.75) {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => null);
  if (!bmp) throw new Error("Bu fotoğraf okunamadı: " + file.name);
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("Küçültme başarısız"))), "image/jpeg", quality));
}

// ---- Adres arama (Ankara çevresi)
// İki kaynak birlikte sorulur: Photon (yazım hatasına ve "cad no 5" gibi yazımlara toleranslı) ve Nominatim.
// Sonuç yoksa sorgu sadeleştirilip ("merdivenleri", kapı no, kısaltmalar) bir kez daha denenir.
// Google Maps bağlantısı ya da "39.92, 32.85" gibi koordinat yapıştırılırsa doğrudan o nokta kullanılır.
const AREA = { w: 31.0, s: 39.0, e: 34.0, n: 40.8 }; // app.js'deki BOUNDS ile aynı
const inArea = (lat, lng) => lat >= AREA.s && lat <= AREA.n && lng >= AREA.w && lng <= AREA.e;
const CENTER = { lat: 39.9208, lng: 32.8541 };

function parseCoords(q) {
  const s = q.trim();
  const pats = [
    /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/,                                        // Google Maps yer bağlantısı (tam konum)
    /@(-?\d+\.\d+),\s*(-?\d+\.\d+)/,                                         // Google Maps görünüm bağlantısı
    /[?&](?:q|query|ll|destination|center)=(-?\d+\.\d+)(?:,|%2C)\s*(-?\d+\.\d+)/i,
    /^(-?\d{1,2}\.\d+)\s*[,; ]\s*(-?\d{1,3}\.\d+)$/,                          // 39.92, 32.85
    /^(-?\d{1,2},\d+)\s*[; ]\s*(-?\d{1,3},\d+)$/,                            // 39,92 32,85
  ];
  for (const re of pats) {
    const m = s.match(re); if (!m) continue;
    let lat = parseFloat(m[1].replace(",", ".")), lng = parseFloat(m[2].replace(",", "."));
    if (!inArea(lat, lng) && inArea(lng, lat)) [lat, lng] = [lng, lat]; // ters yazılmışsa
    return { name: `Koordinat: ${lat.toFixed(5)}, ${lng.toFixed(5)}`, lat, lng };
  }
  return null;
}

// Kısaltmaları açar: "Konur sk. no:12" -> "Konur Sokak 12"
const normalizeAddr = (q) => q
  .replace(/(^|[\s,])(cad|cadd|cd)\.?(?=[\s,]|$)/gi, "$1Caddesi")
  .replace(/(^|[\s,])(sok|sk)\.?(?=[\s,]|$)/gi, "$1Sokak")
  .replace(/(^|[\s,])(mah|mh)\.?(?=[\s,]|$)/gi, "$1Mahallesi")
  .replace(/(^|[\s,])(bulv|blv|bl)\.?(?=[\s,]|$)/gi, "$1Bulvarı")
  .replace(/(^|[\s,])no\s*[:.]?\s*(\d+)/gi, "$1$2")
  .replace(/\s+/g, " ").trim();
// Arama motorlarının bilmediği ekleri ve kapı/daire bilgisini atar.
const simplifyAddr = (q) => q
  .replace(/(^|\s)(merdiven[^\s,]*|basamak[^\s,]*|giriş[^\s,]*|kat\s*:?\s*\d+|d(aire)?\s*[:.]\s*\d+|\d{5})(?=[\s,]|$)/gi, " ")
  .replace(/(^|[\s,])\d+(\/\d+)?(\/?[a-zçğıöşü])?(?=[\s,]|$)/gi, " ") // kapı no: 12, 5/A, 7/3
  .replace(/\s*,\s*(,\s*)*/g, ", ").replace(/^[\s,]+|[\s,]+$/g, "").replace(/\s+/g, " ").trim();

const SKIP = /^(Türkiye|İç Anadolu Bölgesi|\d{5})$/;
async function photon(q) {
  const url = "https://photon.komoot.io/api/?limit=8" + `&lat=${CENTER.lat}&lon=${CENTER.lng}&bbox=${AREA.w},${AREA.s},${AREA.e},${AREA.n}&q=` + encodeURIComponent(q);
  const res = await fetch(url);
  if (!res.ok) throw new Error("Adres araması başarısız");
  return (await res.json()).features.map((f) => {
    const p = f.properties, [lng, lat] = f.geometry.coordinates;
    const street = [p.street, p.housenumber].filter(Boolean).join(" ");
    const parts = [p.name, street, p.district || p.locality, p.county || p.city, p.state];
    return { name: [...new Set(parts.filter(Boolean))].join(", "), lat, lng };
  });
}
async function nominatim(q) {
  const url = "https://nominatim.openstreetmap.org/search?format=json&limit=6&accept-language=tr&countrycodes=tr" +
    "&viewbox=32.3,40.2,33.3,39.5&bounded=0&q=" + encodeURIComponent(/ankara/i.test(q) ? q : q + " Ankara");
  const res = await fetch(url);
  if (!res.ok) throw new Error("Adres araması başarısız");
  return (await res.json()).map((r) => ({
    name: r.display_name.split(",").map((x) => x.trim()).filter((x) => !SKIP.test(x)).join(", "),
    lat: parseFloat(r.lat), lng: parseFloat(r.lon),
  }));
}

async function searchBoth(q) {
  const out = await Promise.allSettled([photon(q), nominatim(normalizeAddr(q))]);
  if (out.every((r) => r.status === "rejected")) throw out[0].reason;
  // Sırayla karıştır (iki kaynaktan da ilk sonuçlar üstte), Ankara dışını ve aynı noktayı ele
  const lists = out.map((r) => (r.status === "fulfilled" ? r.value : []).filter((x) => inArea(x.lat, x.lng)));
  const merged = [];
  for (let i = 0; i < 8; i++) for (const l of lists) if (l[i]) merged.push(l[i]);
  const near = (a, b) => Math.abs(a.lat - b.lat) < 0.0004 && Math.abs(a.lng - b.lng) < 0.0005; // ~40 m
  return merged.filter((x, i) => !merged.slice(0, i).some((y) => near(x, y))).slice(0, 8);
}

export async function searchAddress(q) {
  const c = parseCoords(q);
  if (c) return [c];
  if (/maps\.app\.goo\.gl|goo\.gl\/maps/i.test(q))
    throw new Error("Kısa Google Maps bağlantısı okunamıyor. Bağlantıyı tarayıcıda açıp adres çubuğundaki uzun bağlantıyı ya da koordinatı yapıştırın.");
  let res = await searchBoth(q);
  if (res.length) return res;
  const simple = simplifyAddr(normalizeAddr(q));
  if (simple && simple.toLocaleLowerCase("tr") !== normalizeAddr(q).toLocaleLowerCase("tr")) {
    await new Promise((r) => setTimeout(r, 1000)); // Nominatim saniyede bir istek ister
    res = await searchBoth(simple);
  }
  return res;
}
