/* ========== helpers ========== */
const $ = (s, r = document) => r.querySelector(s),
  $$ = (s, r = document) => [...r.querySelectorAll(s)];
function h(tag, p = {}, ...kids) {
  const e = document.createElement(tag);
  for (const k in p) {
    const v = p[k];
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "style") e.style.cssText = v;
    else if (k === "text") e.textContent = v;
    else if (k.startsWith("on") && typeof v === "function")
      e.addEventListener(k.slice(2), v);
    else if (k in e && typeof v !== "string") e[k] = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat()) {
    if (c == null || c === false) continue;
    e.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return e;
}
const uid = () =>
  Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-5);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const fmtDate = (d) =>
  new Date(d).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
let toastT;
function toast(m) {
  const t = $("#toast");
  t.textContent = m;
  t.classList.add("on");
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove("on"), 2600);
}
function ask(msg, yes = "Delete") {
  return new Promise((res) => {
    const c = $("#confirm");
    $("#cMsg").textContent = msg;
    $("#cYes").textContent = yes;
    c.hidden = false;
    $("#cNo").focus();
    const done = (v) => {
      c.hidden = true;
      $("#cYes").onclick = $("#cNo").onclick = null;
      res(v);
    };
    $("#cYes").onclick = () => done(true);
    $("#cNo").onclick = () => done(false);
  });
}
function setSaved() {
  const s = $("#saved");
  s.textContent = "Saved";
  s.style.opacity = 1;
  clearTimeout(setSaved.t);
  setSaved.t = setTimeout(() => (s.style.opacity = 0.45), 1600);
}

/* ========== storage ========== */
const Store = {
  mode: "cloud",
  sb: null,
  user: null,
  assets: null,
  chains: {},
  timers: {},
  imgCache: {},
  urls: {},
  pending: 0,
  async init() {
    const cfg = window.ASTER_CONFIG || {};
    if (!cfg.supabaseUrl || !cfg.supabaseAnonKey || !window.supabase) {
      throw new Error("Add your Supabase URL and anon key to config.js");
    }
    const url = String(cfg.supabaseUrl)
      .trim()
      .replace(/\/(rest|auth|storage)\/v1\/?.*$/, "")
      .replace(/\/+$/, "");
    this.sb = window.supabase.createClient(url, cfg.supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        storageKey: "aster-auth",
      },
    });
    const { data } = await this.sb.auth.getSession();
    this.user = data && data.session ? data.session.user : null;
    if (!this.user) this.user = await signIn();
    this.assets = Assets;
  },
  clean(d) {
    return JSON.parse(
      JSON.stringify(d, (k, v) =>
        k && (k[0] === "_" || k === "id") ? undefined : v,
      ),
    );
  },
  async list(col) {
    const out = [];
    let from = 0;
    for (;;) {
      const { data, error } = await this.sb
        .from("docs")
        .select("id,data")
        .eq("col", col)
        .range(from, from + 999);
      if (error) {
        console.warn(col, error);
        toast("Could not load your data. Check your connection.");
        break;
      }
      for (const r of data)
        out.push(Object.assign({}, r.data || {}, { id: r.id }));
      if (data.length < 1000) break;
      from += 1000;
    }
    return out;
  },
  async get(col, id) {
    const { data, error } = await this.sb
      .from("docs")
      .select("data")
      .eq("col", col)
      .eq("id", id)
      .maybeSingle();
    if (error) {
      console.warn(error);
      return null;
    }
    return data ? Object.assign({}, data.data) : null;
  },
  put(col, id, data, delay = 450) {
    const k = col + "/" + id;
    if (!this.timers[k]) this.pending++;
    clearTimeout(this.timers[k]);
    this.timers[k] = setTimeout(() => {
      delete this.timers[k];
      this.pending--;
      this.write(col, id, data);
    }, delay);
  },
  write(col, id, data, tries = 0) {
    const k = col + "/" + id,
      body = this.clean(data);
    this.chains[k] = (this.chains[k] || Promise.resolve()).then(async () => {
      const { error } = await this.sb.from("docs").upsert(
        {
          user_id: this.user.id,
          col,
          id,
          data: body,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,col,id" },
      );
      if (error) {
        if (tries < 2) {
          setTimeout(
            () => this.write(col, id, data, tries + 1),
            1500 * (tries + 1),
          );
        } else {
          toast("Could not save. Check your connection.");
          console.warn(error);
        }
      } else setSaved();
    });
  },
  remove(col, id) {
    const k = col + "/" + id;
    if (this.timers[k]) {
      clearTimeout(this.timers[k]);
      delete this.timers[k];
      this.pending--;
    }
    this.chains[k] = (this.chains[k] || Promise.resolve()).then(async () => {
      const { error } = await this.sb
        .from("docs")
        .delete()
        .eq("col", col)
        .eq("id", id);
      if (error) {
        toast("Could not delete. Check your connection.");
        console.warn(error);
      } else setSaved();
    });
  },
  assetUrl(id) {
    return this.urls[id] || "";
  },
  async signUrls(ids) {
    ids = [...new Set(ids.filter((x) => x && !this.urls[x]))];
    for (let i = 0; i < ids.length; i += 100) {
      const { data } = await this.sb.storage
        .from("files")
        .createSignedUrls(ids.slice(i, i + 100), 60 * 60 * 24 * 7);
      (data || []).forEach((r) => {
        if (r.signedUrl) this.urls[r.path] = r.signedUrl;
      });
    }
  },
};
const MIME = {
  md: "text/markdown",
  markdown: "text/markdown",
  txt: "text/plain",
  csv: "text/csv",
  json: "application/json",
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  heic: "image/heic",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  woff2: "font/woff2",
  woff: "font/woff",
  ttf: "font/ttf",
  otf: "font/otf",
};
const Assets = {
  async upload(f, opts = {}) {
    const ext = ((f.name && f.name.split(".").pop()) || "").toLowerCase();
    const type = opts.type || f.type || MIME[ext] || "application/octet-stream";
    const safe = (f.name || "file").replace(/[^\w.\-]+/g, "-").slice(-80);
    const path = Store.user.id + "/" + uid() + "-" + safe;
    const { error } = await Store.sb.storage
      .from("files")
      .upload(path, f, { contentType: type, upsert: false });
    if (error) {
      const e = new Error(error.message);
      e.code = /size|large/i.test(error.message)
        ? "too_large"
        : "upstream_error";
      throw e;
    }
    const { data } = await Store.sb.storage
      .from("files")
      .createSignedUrl(path, 60 * 60 * 24 * 7);
    if (data) Store.urls[path] = data.signedUrl;
    return {
      id: path,
      url: Store.urls[path] || "",
      sizeBytes: f.size,
      contentType: type,
    };
  },
  async delete(path) {
    await Store.sb.storage.from("files").remove([path]);
    delete Store.urls[path];
    return { deleted: true };
  },
};
function signIn() {
  return new Promise((res) => {
    const f = $("#login"),
      en = $("#enter");
    en.hidden = true;
    f.hidden = false;
    let mode = "in";
    const msg = $("#loginMsg");
    const swap = () => {
      mode = mode === "in" ? "up" : "in";
      $("#loginHead").textContent =
        mode === "in" ? "Sign in" : "Create account";
      $("#lGo").textContent = mode === "in" ? "Sign in" : "Create account";
      $("#lSwap").textContent =
        mode === "in" ? "Create an account" : "I already have an account";
      $("#lPass").autocomplete =
        mode === "in" ? "current-password" : "new-password";
      msg.textContent = "";
    };
    $("#lSwap").onclick = swap;
    setTimeout(() => $("#lEmail").focus(), 50);
    f.onsubmit = async (e) => {
      e.preventDefault();
      const email = $("#lEmail").value.trim(),
        password = $("#lPass").value;
      $("#lGo").disabled = true;
      msg.textContent = mode === "in" ? "Signing in" : "Creating your account";
      const r =
        mode === "in"
          ? await Store.sb.auth.signInWithPassword({ email, password })
          : await Store.sb.auth.signUp({ email, password });
      $("#lGo").disabled = false;
      if (r.error) {
        msg.textContent = /invalid/i.test(r.error.message)
          ? "That email and password do not match."
          : r.error.message;
        return;
      }
      if (!r.data.session) {
        msg.textContent = "Check your email to confirm, then sign in here.";
        swap();
        return;
      }
      f.hidden = true;
      en.hidden = false;
      res(r.data.session.user);
    };
  });
}
/* ========== state ========== */
const S = {
  nodes: new Map(),
  edges: [],
  focus: { items: [] },
  view: "constellation",
};
const TYPES = [
  ["idea", "Idea"],
  ["plan", "Plan"],
  ["task", "Task"],
  ["brand", "Brand"],
  ["client", "Client"],
  ["resource", "Resource"],
  ["question", "Question"],
  ["note", "Notes"],
];
const TL = Object.fromEntries(TYPES);
function saveEdges() {
  Store.put("meta", "edges", { list: S.edges });
}
function saveFocus() {
  Store.put("meta", "focus", S.focus);
}
function saveNode(n) {
  Store.put("nodes", n.id, n);
}

/* ========== view switching ========== */
const VIEWS = ["constellation"];
const CAPS = {
  constellation: () =>
    `Constellation   ${S.nodes.size} thoughts   ${S.edges.length} links`,
};
function show(v) {
  if (!VIEWS.includes(v)) v = "constellation";
  S.view = v;
  for (const x of VIEWS) $("#v-" + x).classList.toggle("on", x === v);
  $$(".nav button").forEach((b) =>
    b.setAttribute("aria-current", b.dataset.v === v ? "page" : "false"),
  );
  try {
    localStorage.setItem("aster.view", v);
  } catch (e) {}
  if (location.hash !== "#" + v) history.replaceState(null, "", "#" + v);
  cap();
  if (v === "constellation") G.resize();
  $("#menu").hidden = true;
  $("#menuBtn").setAttribute("aria-expanded", "false");
}
function cap() {
  $("#cap").textContent = CAPS[S.view]();
}

/* =====================================================================
   CONSTELLATION
   ===================================================================== */
const G = {
  cv: null,
  ctx: null,
  w: 0,
  h: 0,
  dpr: 1,
  rx: -0.32,
  ry: 0.5,
  iy: 0,
  ix: 0,
  zoom: 1,
  spin: !reduce,
  alpha: 0.3,
  hover: null,
  sel: null,
  linkMode: false,
  linkFrom: null,
  hidden: new Set(),
  query: "",
  drag: null,
  ptrs: new Map(),
  col: {},
  target: null,
  lastSave: 0,
  dirty: false,
  init() {
    this.dust = [];
    for (let k = 0; k < 22; k++) {
      const cx = (Math.random() - 0.5) * 900,
        cy = (Math.random() - 0.5) * 640,
        cz = (Math.random() - 0.5) * 700,
        m = 10 + Math.floor(Math.random() * 26),
        sp = 18 + Math.random() * 46;
      for (let i = 0; i < m; i++) {
        const a = Math.random() * 6.283,
          b = Math.acos(2 * Math.random() - 1),
          rr = sp * (0.55 + Math.random() * 0.45);
        this.dust.push([
          cx + rr * Math.sin(b) * Math.cos(a),
          cy + rr * Math.sin(b) * Math.sin(a),
          cz + rr * Math.cos(b),
          0.5 + Math.random() * 0.5,
          0.5 + Math.random() * 0.8,
        ]);
      }
    }
    for (let i = 0; i < 160; i++)
      this.dust.push([
        (Math.random() - 0.5) * 1100,
        (Math.random() - 0.5) * 760,
        (Math.random() - 0.5) * 800,
        0.35 + Math.random() * 0.4,
        0.45 + Math.random() * 0.5,
      ]);
    this.cv = $("#graph");
    this.ctx = this.cv.getContext("2d");
    this.readColors();
    this.resize();
    addEventListener("resize", () => this.resize());
    this.bind();
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  },
  readColors() {
    const cs = getComputedStyle(document.documentElement),
      g = (k) => cs.getPropertyValue(k).trim();
    this.col = {
      ink: g("--ink"),
      ink2: g("--ink2"),
      ink3: g("--ink3"),
      node: g("--node"),
      wire: g("--wire"),
      accent: g("--accent"),
      glow: g("--accent-glow"),
      bg: g("--bg"),
      hot: g("--hot"),
    };
  },
  resize() {
    const r = this.cv.getBoundingClientRect();
    this.w = r.width;
    this.h = r.height;
    this.dpr = Math.min(2, devicePixelRatio || 1);
    this.cv.width = this.w * this.dpr;
    this.cv.height = this.h * this.dpr;
  },
  rot(x, y, z) {
    const cy = Math.cos(this.ry),
      sy = Math.sin(this.ry),
      cx = Math.cos(this.rx),
      sx = Math.sin(this.rx);
    const x1 = x * cy - z * sy,
      z1 = x * sy + z * cy;
    return [x1, y * cx - z1 * sx, y * sx + z1 * cx];
  },
  unrot(x, y, z) {
    const cy = Math.cos(this.ry),
      sy = Math.sin(this.ry),
      cx = Math.cos(this.rx),
      sx = Math.sin(this.rx);
    const y0 = y * cx + z * sx,
      z1 = -y * sx + z * cx;
    return [x * cy + z1 * sy, y0, -x * sy + z1 * cy];
  },
  scale() {
    return (Math.min(this.w, this.h) / 820) * this.zoom;
  },
  proj(x, y, z) {
    const [a, b, c] = this.rot(x, y, z),
      f = 1000,
      s = f / (f + c),
      k = this.scale();
    return {
      x: this.w / 2 + a * s * k + (this.px || 0),
      y: this.h / 2 + b * s * k + 10 + (this.py || 0),
      s,
      z: c,
    };
  },
  screenToWorld(px, py, depth) {
    const f = 1000,
      s = f / (f + depth),
      k = this.scale();
    return this.unrot(
      (px - this.w / 2 - (this.px || 0)) / (s * k),
      (py - this.h / 2 - 10 - (this.py || 0)) / (s * k),
      depth,
    );
  },
  comps() {
    const key = S.edges.length + ":" + S.nodes.size + ":" + (this.topo || 0);
    if (this._comp && this._ck === key) return this._comp;
    const par = {};
    const f = (x) => {
      while (par[x] !== x) {
        par[x] = par[par[x]];
        x = par[x];
      }
      return x;
    };
    for (const id of S.nodes.keys()) par[id] = id;
    for (const [a, b] of S.edges) {
      if (par[a] != null && par[b] != null) {
        const ra = f(a),
          rb = f(b);
        if (ra !== rb) par[ra] = rb;
      }
    }
    const groups = {};
    for (const n of S.nodes.values()) {
      const r = f(n.id);
      (groups[r] = groups[r] || []).push(n);
    }
    const d = this.deg();
    const list = Object.values(groups)
      .filter((g) => g.length > 1)
      .sort(
        (a, b) =>
          Math.min(...a.map((n) => n.created || 0)) -
          Math.min(...b.map((n) => n.created || 0)),
      );
    const of = {};
    const info = [];
    list.forEach((g, i) => {
      const ang = i * 2.39996,
        rad = 360 * Math.sqrt(i + 1);
      const hub = g.slice().sort((a, b) => (d[b.id] || 0) - (d[a.id] || 0))[0];
      const colored =
        g.find((n) => n.color && n.id === hub.id) || g.find((n) => n.color);
      const c = {
        i,
        anchor: [Math.cos(ang) * rad, ((i % 3) - 1) * 110, Math.sin(ang) * rad],
        color: colored ? colored.color : null,
        nodes: g,
      };
      info.push(c);
      g.forEach((n) => (of[n.id] = c));
    });
    const loose = { i: -1, anchor: [0, 0, 0], color: null, nodes: [] };
    for (const n of S.nodes.values())
      if (!of[n.id]) {
        of[n.id] = loose;
        loose.nodes.push(n);
      }
    this._comp = { of, info };
    this._ck = key;
    return this._comp;
  },
  deg() {
    const d = {};
    for (const [a, b] of S.edges) {
      d[a] = (d[a] || 0) + 1;
      d[b] = (d[b] || 0) + 1;
    }
    return d;
  },
  neighbors(id) {
    const s = new Set([id]);
    for (const [a, b] of S.edges) {
      if (a === id) s.add(b);
      if (b === id) s.add(a);
    }
    return s;
  },
  radius(n, d) {
    return (
      (n.type === "brand" ? 4.6 : 2.4) +
      Math.min(4.2, Math.sqrt(d[n.id] || 0) * 1.15)
    );
  },
  visible(n) {
    return !this.hidden.has(n.type || "idea");
  },
  hit(px, py) {
    let best = null,
      bd = 1e9;
    const d = this.deg();
    for (const n of S.nodes.values()) {
      if (!this.visible(n)) continue;
      const p = this.proj(n.x, n.y, n.z),
        r = this.radius(n, d) * p.s * Math.sqrt(this.zoom) + 11;
      const dd = Math.hypot(px - p.x, py - p.y);
      if (dd < r && p.z < (best ? best.z : 1e9)) {
        best = { n, z: p.z };
        bd = dd;
      }
    }
    return best && best.n;
  },
  heat(a = 0.5) {
    this.alpha = Math.max(this.alpha, a);
    this.dirty = true;
  },
  step() {
    if (this.alpha < 0.004) return;
    const ns = [...S.nodes.values()],
      a = this.alpha;
    const CO = this.comps();
    for (const n of ns) {
      n._v = n._v || [0, 0, 0];
    }
    for (let i = 0; i < ns.length; i++) {
      const p = ns[i];
      for (let j = i + 1; j < ns.length; j++) {
        const q = ns[j];
        let dx = p.x - q.x,
          dy = p.y - q.y,
          dz = p.z - q.z,
          d2 = dx * dx + dy * dy + dz * dz + 0.1;
        const other = CO.of[p.id] !== CO.of[q.id];
        if (d2 > (other ? 1000000 : 360000)) continue;
        const f = ((other ? 24000 : 7000) * a) / d2,
          d = Math.sqrt(d2);
        dx /= d;
        dy /= d;
        dz /= d;
        p._v[0] += dx * f;
        p._v[1] += dy * f;
        p._v[2] += dz * f;
        q._v[0] -= dx * f;
        q._v[1] -= dy * f;
        q._v[2] -= dz * f;
      }
    }
    for (const [ai, bi] of S.edges) {
      const p = S.nodes.get(ai),
        q = S.nodes.get(bi);
      if (!p || !q) continue;
      let dx = q.x - p.x,
        dy = q.y - p.y,
        dz = q.z - p.z,
        d = Math.sqrt(dx * dx + dy * dy + dz * dz) + 0.01,
        f = (d - 165) * 0.016 * a;
      dx /= d;
      dy /= d;
      dz /= d;
      p._v[0] += dx * f;
      p._v[1] += dy * f;
      p._v[2] += dz * f;
      q._v[0] -= dx * f;
      q._v[1] -= dy * f;
      q._v[2] -= dz * f;
    }
    const dragId = this.drag && this.drag.node && this.drag.node.id;
    for (const n of ns) {
      const A = (CO.of[n.id] || { anchor: [0, 0, 0] }).anchor,
        ex = n.x - A[0],
        ey = n.y - A[1],
        ez = n.z - A[2];
      const r = Math.sqrt(ex * ex + ey * ey + ez * ez) + 0.01;
      const pull = (r > 260 ? 0.02 : 0.004) * a;
      n._v[0] -= ex * pull;
      n._v[1] -= ey * pull;
      n._v[2] -= ez * pull;
      if (n.id !== dragId) {
        n.x += clamp(n._v[0], -14, 14);
        n.y += clamp(n._v[1], -14, 14);
        n.z += clamp(n._v[2], -14, 14);
      }
      n._v[0] *= 0.55;
      n._v[1] *= 0.55;
      n._v[2] *= 0.55;
    }
    this.alpha *= 0.984;
    if (this.alpha < 0.02 && this.dirty) {
      this.dirty = false;
      for (const n of ns) {
        if (
          !n._s ||
          Math.abs(n._s[0] - n.x) +
            Math.abs(n._s[1] - n.y) +
            Math.abs(n._s[2] - n.z) >
            3
        ) {
          n._s = [n.x, n.y, n.z];
          n.x = Math.round(n.x);
          n.y = Math.round(n.y);
          n.z = Math.round(n.z);
          saveNode(n);
        }
      }
    }
  },
  glyph(c, type, x, y, r, done) {
    c.save();
    c.strokeStyle = this.col.ink;
    c.fillStyle = this.col.ink;
    c.lineWidth = 1;
    const k = r * 0.42;
    switch (type) {
      case "plan":
        c.beginPath();
        c.moveTo(x, y - k * 1.2);
        c.lineTo(x + k * 1.2, y);
        c.lineTo(x, y + k * 1.2);
        c.lineTo(x - k * 1.2, y);
        c.closePath();
        c.stroke();
        break;
      case "task":
        c.beginPath();
        c.rect(x - k, y - k, k * 2, k * 2);
        done ? c.fill() : c.stroke();
        break;
      case "brand":
        c.beginPath();
        c.arc(x, y, r * 0.58, 0, 7);
        c.stroke();
        c.beginPath();
        c.arc(x, y, r * 0.2, 0, 7);
        c.fill();
        break;
      case "client":
        c.beginPath();
        c.arc(x, y, k * 1.1, Math.PI / 2, Math.PI * 1.5);
        c.closePath();
        c.fill();
        c.beginPath();
        c.arc(x, y, k * 1.1, 0, 7);
        c.stroke();
        break;
      case "resource":
        c.beginPath();
        c.moveTo(x - k, y);
        c.lineTo(x + k, y);
        c.moveTo(x, y - k);
        c.lineTo(x, y + k);
        c.stroke();
        break;
      case "question":
        c.beginPath();
        c.arc(x, y, k * 1.1, 0, 7);
        c.stroke();
        c.beginPath();
        c.arc(x, y, k * 0.3, 0, 7);
        c.fill();
        break;
      default:
        c.beginPath();
        c.arc(x, y, k * 0.8, 0, 7);
        c.fill();
    }
    c.restore();
  },
  mark(c, type, x, y, r, done, color) {
    c.fillStyle = color;
    c.strokeStyle = color;
    c.lineWidth = 0.9;
    if (type === "task" && !done) {
      c.beginPath();
      c.arc(x, y, r, 0, 7);
      c.stroke();
      return;
    }
    if (type === "note") {
      c.fillRect(x - r * 0.85, y - r * 0.85, r * 1.7, r * 1.7);
      return;
    }
    if (type === "plan") {
      c.save();
      c.translate(x, y);
      c.rotate(Math.PI / 4);
      c.fillRect(-r * 0.9, -r * 0.9, r * 1.8, r * 1.8);
      c.restore();
      return;
    }
    c.beginPath();
    c.arc(x, y, r, 0, 7);
    c.fill();
    if (type === "client") {
      c.lineWidth = 0.6;
      c.beginPath();
      c.moveTo(x - r - 3, y);
      c.lineTo(x + r + 3, y);
      c.stroke();
    }
    if (type === "resource") {
      c.lineWidth = 0.6;
      c.beginPath();
      c.moveTo(x, y - r - 3);
      c.lineTo(x, y + r + 3);
      c.stroke();
    }
  },
  draw() {
    const c = this.ctx;
    let col = this.col;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.w, this.h);
    this.dim =
      (this.dim || 0) +
      ((this.sel && !reduce ? 1 : this.sel ? 1 : 0) - (this.dim || 0)) * 0.12;
    const dm = this.dim;
    if (dm > 0.01) {
      c.globalAlpha = 1;
      c.fillStyle = "rgba(12,12,14," + (0.58 * dm).toFixed(3) + ")";
      c.fillRect(0, 0, this.w, this.h);
      col = Object.assign({}, this.col, {
        ink: mixHex(this.col.ink, "#F3EFE6", dm),
      });
      c.shadowColor = "rgba(243,239,230," + (0.6 * dm).toFixed(3) + ")";
      c.shadowBlur = 7 * dm;
    } else {
      c.shadowBlur = 0;
    }
    // fine dust, clustered, rotates with the field
    c.fillStyle = col.ink;
    for (const p of this.dust) {
      const q = this.proj(p[0], p[1], p[2]);
      c.globalAlpha =
        clamp(0.34 - ((q.z + 420) / 840) * 0.26, 0.05, 0.34) * p[3];
      c.beginPath();
      c.arc(q.x, q.y, Math.max(0.45, p[4] * q.s), 0, 7);
      c.fill();
    }
    const focusId =
      (this.drag && this.drag.node && this.drag.node.id) ||
      (this.hover && this.hover.id) ||
      (this.sel && this.sel.id);
    const nb = focusId ? this.neighbors(focusId) : null;
    const q = this.query.toLowerCase();
    const d = this.deg();
    const P = new Map();
    for (const n of S.nodes.values()) {
      if (this.visible(n)) P.set(n.id, this.proj(n.x, n.y, n.z));
    }
    const da = (z) => clamp(1 - ((z + 300) / 700) * 0.55, 0.35, 1);
    const CO = this.comps();
    const webCol = (id) => {
      const cc = CO.of[id];
      const k = cc && cc.color;
      return k ? (dm > 0.01 ? mixHex(k, "#F3EFE6", dm * 0.55) : k) : col.ink;
    };
    for (const [a, b] of S.edges) {
      const p = P.get(a),
        r = P.get(b);
      if (!p || !r) continue;
      const on = nb && (a === focusId || b === focusId);
      c.globalAlpha = (on ? 1 : nb ? 0.07 : 0.5) * Math.min(da(p.z), da(r.z));
      c.strokeStyle = on ? col.hot : webCol(a);
      c.lineWidth = on ? 1.4 : 0.55;
      if (on) {
        c.save();
        c.strokeStyle = col.ink;
        c.lineWidth = 2.6;
        c.globalAlpha *= 0.18;
        c.beginPath();
        c.moveTo(p.x, p.y);
        c.lineTo(r.x, r.y);
        c.stroke();
        c.restore();
      }
      c.beginPath();
      c.moveTo(p.x, p.y);
      c.lineTo(r.x, r.y);
      c.stroke();
    }
    if (this.linkFrom && this.ptr) {
      const p = P.get(this.linkFrom.id);
      if (p) {
        c.globalAlpha = 1;
        c.setLineDash([2, 4]);
        c.strokeStyle = col.ink;
        c.lineWidth = 0.8;
        c.beginPath();
        c.moveTo(p.x, p.y);
        c.lineTo(this.ptr[0], this.ptr[1]);
        c.stroke();
        c.setLineDash([]);
      }
    }
    const order = [...P.entries()].sort((a, b) => b[1].z - a[1].z);
    const hotLabels = [];
    for (const [id, p] of order) {
      const n = S.nodes.get(id),
        k = p.s * Math.sqrt(this.zoom),
        r = this.radius(n, d) * k;
      let a = da(p.z);
      const match =
        q &&
        ((n.title || "").toLowerCase().includes(q) ||
          (n.body || "").toLowerCase().includes(q));
      if (nb && !nb.has(id)) a *= 0.18;
      if (q && !match) a *= 0.22;
      const isSel = this.sel && this.sel.id === id,
        hot =
          id === focusId ||
          isSel ||
          match ||
          (this.linkFrom && this.linkFrom.id === id);
      const near = nb && nb.has(id) && !hot;
      c.globalAlpha = a;
      if (hot) {
        c.globalAlpha = 1;
        this.mark(
          c,
          n.type === "task" && !n.done ? "idea" : n.type,
          p.x,
          p.y,
          r,
          n.done,
          col.hot,
        );
      } else this.mark(c, n.type, p.x, p.y, r, n.done, webCol(id));
      let t = (n.title || "Untitled").toUpperCase();
      if (t.length > 30) t = t.slice(0, 28) + "…";
      const fs = Math.round(
        clamp(9.5 * Math.pow(p.s, 1.2) * Math.pow(this.zoom, 0.3), 8, 12.5),
      );
      {
        if (hot) a = 1;
        c.font = `400 ${fs}px "Geist Mono", ui-monospace, Menlo, monospace`;
        try {
          c.letterSpacing = "0.08em";
        } catch (e) {}
        c.fillStyle = col.ink;
        c.globalAlpha = a * (near || hot ? 1 : 0.72);
        c.fillText(t, p.x + r + 7, p.y + fs * 0.36);
        if (n.done) {
          const w = c.measureText(t).width;
          c.fillRect(p.x + r + 7, p.y, w, 0.8);
        }
      }
    }
    for (const [t, x, y, fs] of hotLabels) {
      c.globalAlpha = 1;
      c.font = `500 ${fs + 1}px "Geist Mono", ui-monospace, Menlo, monospace`;
      try {
        c.letterSpacing = "0.1em";
      } catch (e) {}
      const w = c.measureText(t).width,
        ph = fs + 11;
      c.fillStyle = col.ink;
      c.beginPath();
      c.roundRect
        ? c.roundRect(x, y - ph / 2, w + 16, ph, ph / 2)
        : c.rect(x, y - ph / 2, w + 16, ph);
      c.fill();
      c.fillStyle = col.hot;
      c.fillText(t, x + 8, y + fs * 0.38);
    }
    try {
      c.letterSpacing = "0px";
    } catch (e) {}
    c.globalAlpha = 1;
    c.shadowBlur = 0;
  },
  loop() {
    if (S.view === "constellation" && !document.hidden) {
      if (this.target) {
        const t = this.target;
        let dy = t.ry - this.ry;
        dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        this.ry += dy * 0.08;
        this.rx += (t.rx - this.rx) * 0.08;
        this.zoom += (t.zoom - this.zoom) * 0.08;
        if (t.px != null) {
          this.px += (t.px - this.px) * 0.1;
          this.py += (t.py - this.py) * 0.1;
        }
        if (
          Math.abs(dy) < 0.002 &&
          Math.abs(t.rx - this.rx) < 0.002 &&
          (t.px == null ||
            Math.abs(t.px - this.px) + Math.abs(t.py - this.py) < 1)
        ) {
          this.target = null;
        }
      } else if (!this.drag) {
        this.ry += this.iy;
        this.rx = clamp(this.rx + this.ix, -1.35, 1.35);
        this.iy *= 0.94;
        this.ix *= 0.94;
        if (this.spin && !this.hover && Math.abs(this.iy) < 0.002) {
          this.ry += 0.00045;
          this.rx += Math.sin(performance.now() / 7000) * 0.00018;
        }
      }
      this.step();
      this.draw();
    }
    requestAnimationFrame(this.loop);
  },
  focusOn(n) {
    const tz = Math.max(this.zoom, 1.15);
    this.target = {
      ry: Math.atan2(-n.x, -n.z),
      rx: clamp(Math.atan2(n.y, Math.hypot(n.x, n.z)) * 0.9, -1.2, 1.2),
      zoom: tz,
      px: 0,
      py: 0,
    };
  },
  pos(e) {
    const r = this.cv.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  },
  bind() {
    const cv = this.cv;
    cv.addEventListener("pointerdown", (e) => {
      cv.setPointerCapture(e.pointerId);
      const p = this.pos(e);
      this.ptrs.set(e.pointerId, p);
      this.target = null;
      if (this.ptrs.size === 2) {
        const [a, b] = [...this.ptrs.values()];
        this.pinch = {
          d: Math.hypot(a[0] - b[0], a[1] - b[1]),
          z: this.zoom,
        };
        this.drag = null;
        return;
      }
      if (this.space || e.button === 1) {
        this.drag = { pan: true, start: p, last: p, moved: false };
        cv.classList.add("grabbing");
        return;
      }
      const n = this.hit(p[0], p[1]);
      if (n) {
        const pr = this.proj(n.x, n.y, n.z);
        this.drag = {
          node: n,
          depth: pr.z,
          start: p,
          moved: false,
          off: [p[0] - pr.x, p[1] - pr.y],
        };
      } else {
        this.drag = { rot: true, start: p, last: p, moved: false };
      }
      cv.classList.add("grabbing");
      $("#ghint").style.opacity = 0;
    });
    cv.addEventListener("pointermove", (e) => {
      const p = this.pos(e);
      this.ptr = p;
      if (this.ptrs.has(e.pointerId)) this.ptrs.set(e.pointerId, p);
      if (this.pinch && this.ptrs.size === 2) {
        const [a, b] = [...this.ptrs.values()];
        this.zoom = clamp(
          (this.pinch.z * Math.hypot(a[0] - b[0], a[1] - b[1])) / this.pinch.d,
          0.4,
          3,
        );
        return;
      }
      const d = this.drag;
      if (!d) {
        const n = this.hit(p[0], p[1]);
        if (n !== this.hover) {
          this.hover = n;
          cv.classList.toggle("pointer", !!n);
        }
        return;
      }
      if (Math.hypot(p[0] - d.start[0], p[1] - d.start[1]) > 3) d.moved = true;
      if (d.node && d.moved) {
        const w = this.screenToWorld(p[0] - d.off[0], p[1] - d.off[1], d.depth);
        d.node.x = w[0];
        d.node.y = w[1];
        d.node.z = w[2];
        d.node._v = [0, 0, 0];
        this.heat(0.25);
      } else if (d.pan) {
        this.px = (this.px || 0) + p[0] - d.last[0];
        this.py = (this.py || 0) + p[1] - d.last[1];
        d.last = p;
      } else if (d.rot) {
        const dx = p[0] - d.last[0],
          dy = p[1] - d.last[1];
        this.ry += dx * 0.0055;
        this.rx = clamp(this.rx - dy * 0.0055, -1.35, 1.35);
        this.iy = dx * 0.0055;
        this.ix = -dy * 0.0055;
        d.last = p;
      }
    });
    const end = (e) => {
      this.ptrs.delete(e.pointerId);
      if (this.ptrs.size < 2) this.pinch = null;
      const d = this.drag;
      this.drag = null;
      cv.classList.remove("grabbing");
      if (!d) return;
      if (d.node && !d.moved) {
        this.clickNode(d.node);
      } else if (d.node && d.moved) {
        saveNode(d.node);
        this.heat(0.3);
      } else if (d.rot && !d.moved) {
        if (this.linkMode && this.linkFrom) {
          this.linkFrom = null;
        } else {
          this.select(null);
        }
      }
    };
    cv.addEventListener("pointerup", end);
    cv.addEventListener("pointercancel", end);
    cv.addEventListener("pointerleave", () => {
      this.hover = null;
      this.ptr = null;
    });
    cv.addEventListener("dblclick", (e) => {
      const p = this.pos(e);
      if (this.hit(p[0], p[1])) return;
      const w = this.screenToWorld(p[0], p[1], 0);
      const n = addNode({
        title: "",
        type: "idea",
        x: w[0],
        y: w[1],
        z: w[2],
      });
      this.select(n, true);
    });
    cv.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.target = null;
        const mul = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.h : 1;
        let dx = e.deltaX * mul,
          dy = e.deltaY * mul;
        $("#ghint").style.opacity = 0;
        if (e.metaKey || e.ctrlKey) {
          const m = this.pos(e),
            k0 = this.zoom,
            k1 = clamp(
              k0 * Math.exp(-dy * (e.ctrlKey && !e.metaKey ? 0.01 : 0.0025)),
              0.2,
              5,
            ),
            cx = this.w / 2,
            cy = this.h / 2 + 10;
          this.px = m[0] - cx - ((m[0] - cx - (this.px || 0)) * k1) / k0;
          this.py = m[1] - cy - ((m[1] - cy - (this.py || 0)) * k1) / k0;
          this.zoom = k1;
          return;
        }
        if (e.shiftKey && !dx) {
          dx = dy;
          dy = 0;
        }
        this.px = (this.px || 0) - dx;
        this.py = (this.py || 0) - dy;
      },
      { passive: false },
    );
    addEventListener("keydown", (e) => {
      if (
        e.code === "Space" &&
        !(
          e.target.closest &&
          e.target.closest("input,textarea,[contenteditable],select")
        ) &&
        S.view === "constellation"
      ) {
        this.space = true;
        cv.classList.add("grabbing");
        e.preventDefault();
      }
    });
    addEventListener("keyup", (e) => {
      if (e.code === "Space") {
        this.space = false;
        cv.classList.remove("grabbing");
      }
    });
  },
  clickNode(n) {
    if (this.linkMode) {
      if (!this.linkFrom) {
        this.linkFrom = n;
        toast("Now click the thought to connect it to");
      } else if (this.linkFrom.id !== n.id) {
        link(this.linkFrom.id, n.id);
        toast("Connected");
        this.linkFrom = null;
        if (this.sel) renderInsp();
      }
      return;
    }
    this.select(n);
  },
  select(n, focusTitle) {
    this.sel = n;
    const ins = $("#insp");
    this.cv.classList.toggle("over", !!n);
    if (!n) {
      ins.classList.remove("on");
      return;
    }
    renderInsp(focusTitle);
    ins.classList.add("on");
  },
};
function mixHex(a, b, t) {
  const p = (x) => {
    x = (x || "#000").trim().replace("#", "");
    if (x.length === 3)
      x = x
        .split("")
        .map((ch) => ch + ch)
        .join("");
    return [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16) || 0);
  };
  const A = p(a),
    B = p(b);
  return (
    "rgb(" + A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(",") + ")"
  );
}
function addNode(o) {
  const n = Object.assign(
    {
      id: uid(),
      title: "",
      type: "idea",
      body: "",
      done: false,
      created: Date.now(),
      x: (Math.random() - 0.5) * 200,
      y: (Math.random() - 0.5) * 200,
      z: (Math.random() - 0.5) * 200,
    },
    o,
  );
  S.nodes.set(n.id, n);
  saveNode(n);
  G.heat(0.4);
  cap();
  return n;
}
function link(a, b) {
  G.topo = (G.topo || 0) + 1;
  if (a === b) return;
  if (S.edges.some(([x, y]) => (x === a && y === b) || (x === b && y === a)))
    return;
  S.edges.push([a, b]);
  saveEdges();
  G.heat(0.45);
  cap();
}
function unlink(a, b) {
  G.topo = (G.topo || 0) + 1;
  S.edges = S.edges.filter(
    ([x, y]) => !((x === a && y === b) || (x === b && y === a)),
  );
  saveEdges();
  G.heat(0.3);
  cap();
}
async function delNode(n) {
  if (!(await ask(`Delete “${n.title || "Untitled"}” and its links?`))) return;
  S.nodes.delete(n.id);
  S.edges = S.edges.filter(([a, b]) => a !== n.id && b !== n.id);
  Store.remove("nodes", n.id);
  saveEdges();
  G.select(null);
  cap();
  toast("Deleted");
}

function renderInsp(focusTitle) {
  const n = G.sel;
  if (!n) return;
  const b = $("#inspBody");
  b.replaceChildren();
  $("#inspMeta").textContent =
    (TL[n.type] || "Idea") + "   " + fmtDate(n.created || Date.now());
  const title = h("textarea", {
    class: "insp-title",
    rows: 1,
    placeholder: "Name this thought",
    "aria-label": "Title",
  });
  title.value = n.title || "";
  title.addEventListener("input", () => {
    n.title = title.value;
    saveNode(n);
  });
  title.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      body.focus();
    }
  });
  const types = h(
    "div",
    { class: "chips" },
    TYPES.map(([k, l]) =>
      h(
        "button",
        {
          class: "chip",
          "aria-pressed": String(n.type === k),
          onclick: () => {
            n.type = k;
            saveNode(n);
            renderInsp();
            buildLegend();
          },
        },
        l,
      ),
    ),
  );
  const WEBC = [
    ["", "Ink"],
    ["#3E6E9E", "Ocean"],
    ["#2F8F8A", "Teal"],
    ["#6F8F4E", "Moss"],
    ["#B8892E", "Gold"],
    ["#7A5BC7", "Violet"],
    ["#C26A8A", "Rose"],
    ["#8A6A4F", "Clay"],
  ];
  const curCol = (G.comps().of[n.id] || {}).color || "";
  const webRow =
    G.comps().of[n.id] && G.comps().of[n.id].i >= 0
      ? h(
          "div",
          {
            style: "display:flex;align-items:center;gap:8px;flex-wrap:wrap",
          },
          h(
            "span",
            { class: "mono faint", style: "margin-right:4px" },
            "Web color",
          ),
          ...WEBC.map(([hx, nm]) =>
            h("button", {
              "aria-label": nm,
              title: nm,
              "aria-pressed": String(curCol === hx),
              style: `width:20px;height:20px;border-radius:50%;background:${hx || "var(--ink)"};box-shadow:0 0 0 ${curCol === hx ? "2px var(--bg2), 0 0 0 3.5px var(--ink)" : "0 0 0 0 transparent"};`,
              onclick: () => {
                const cc = G.comps().of[n.id];
                for (const m of cc.nodes) {
                  if (hx) m.color = hx;
                  else delete m.color;
                  saveNode(m);
                }
                G.topo = (G.topo || 0) + 1;
                renderInsp();
              },
            }),
          ),
        )
      : null;
  const extra =
    n.type === "task"
      ? h(
          "label",
          {
            style: "display:flex;gap:10px;align-items:center;cursor:pointer",
          },
          (() => {
            const c = h("input", { type: "checkbox", class: "check" });
            c.checked = !!n.done;
            c.onchange = () => {
              n.done = c.checked;
              saveNode(n);
            };
            return c;
          })(),
          h("span", {}, "Done"),
        )
      : null;
  const body = richEditor(n);
  const nb = [...G.neighbors(n.id)]
    .filter((x) => x !== n.id)
    .map((id) => S.nodes.get(id))
    .filter(Boolean);
  const links = h(
    "div",
    { class: "links" },
    nb.length
      ? nb.map((m) =>
          h(
            "div",
            { class: "link-row" },
            h(
              "button",
              {
                class: "go-to",
                onclick: () => {
                  G.select(m);
                  G.focusOn(m);
                },
              },
              m.title || "Untitled",
            ),
            h("span", { class: "mono faint" }, TL[m.type] || ""),
            h(
              "button",
              {
                class: "x-btn",
                "aria-label": "Remove link",
                onclick: () => {
                  unlink(n.id, m.id);
                  renderInsp();
                },
              },
              "×",
            ),
          ),
        )
      : h(
          "div",
          { class: "faint", style: "padding:6px 0" },
          "Not connected yet.",
        ),
  );
  const sg = h("div", { class: "sugg" });
  const si = h("input", {
    class: "field",
    placeholder: "Connect to…",
    "aria-label": "Connect to another thought",
  });
  const sl = h("div", { class: "sugg-list", hidden: true });
  sg.append(si, sl);
  let hi = 0,
    res = [];
  const drawS = () => {
    const q = si.value.trim().toLowerCase();
    if (!q) {
      sl.hidden = true;
      return;
    }
    const nbs = new Set(nb.map((x) => x.id));
    res = [...S.nodes.values()]
      .filter(
        (m) =>
          m.id !== n.id &&
          !nbs.has(m.id) &&
          (m.title || "").toLowerCase().includes(q),
      )
      .slice(0, 7);
    const create = h(
      "button",
      {
        onclick: () => {
          const m = addNode({
            title: si.value.trim(),
            type: "idea",
            x: n.x + (Math.random() - 0.5) * 60,
            y: n.y + (Math.random() - 0.5) * 60,
            z: n.z + (Math.random() - 0.5) * 60,
          });
          link(n.id, m.id);
          renderInsp();
        },
      },
      `Create “${si.value.trim()}”`,
    );
    sl.replaceChildren(
      ...res.map((m, i) =>
        h(
          "button",
          {
            class: i === hi ? "hi" : "",
            onclick: () => {
              link(n.id, m.id);
              renderInsp();
            },
          },
          m.title || "Untitled",
        ),
      ),
      create,
    );
    sl.hidden = false;
  };
  si.addEventListener("input", () => {
    hi = 0;
    drawS();
  });
  si.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      hi = Math.min(hi + 1, res.length);
      drawS();
      e.preventDefault();
    }
    if (e.key === "ArrowUp") {
      hi = Math.max(0, hi - 1);
      drawS();
      e.preventDefault();
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const b = sl.children[hi];
      b && b.click();
    }
    if (e.key === "Escape") {
      si.value = "";
      sl.hidden = true;
    }
  });
  b.append(
    title,
    types,
    webRow || "",
    extra || "",
    body,
    filesBox(n),
    h(
      "div",
      {},
      h(
        "div",
        { class: "mono faint", style: "margin-bottom:4px" },
        `Connected   ${nb.length}`,
      ),
      links,
    ),
    sg,
    h(
      "div",
      {
        style:
          "margin-top:auto;display:flex;justify-content:space-between;padding-top:8px",
      },
      h(
        "button",
        {
          class: "pill sm",
          onclick: () => {
            G.linkMode = true;
            G.linkFrom = n;
            setLinkBtn();
            toast("Click a thought to connect it");
          },
        },
        "Connect by clicking",
      ),
      h(
        "button",
        {
          class: "pill sm ghost",
          style: "color:var(--warn)",
          onclick: () => delNode(n),
        },
        "Delete",
      ),
    ),
  );
  if (focusTitle) {
    title.focus();
    setTimeout(() => {
      if (document.activeElement !== title) title.focus();
    }, 380);
  }
}
const RTE_OK = new Set([
  "B",
  "STRONG",
  "I",
  "EM",
  "U",
  "S",
  "STRIKE",
  "H3",
  "UL",
  "OL",
  "LI",
  "BLOCKQUOTE",
  "BR",
  "DIV",
  "P",
]);
function cleanHtml(html) {
  const t = document.createElement("template");
  t.innerHTML = html || "";
  const walk = (el) => {
    [...el.childNodes].forEach((ch) => {
      if (ch.nodeType === 1) {
        walk(ch);
        if (!RTE_OK.has(ch.tagName)) {
          ch.replaceWith(...ch.childNodes);
        } else {
          [...ch.attributes].forEach((a) => ch.removeAttribute(a.name));
        }
      } else if (ch.nodeType !== 3) ch.remove();
    });
  };
  walk(t.content);
  return t.innerHTML;
}
function escHtml(s) {
  return (s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\n/g, "<br>");
}
function richEditor(n) {
  const ed = h("div", {
    class: "rte-ed",
    contenteditable: "true",
    role: "textbox",
    "aria-multiline": "true",
    "aria-label": "Notes",
    "data-ph": "Write it out. Notes, plans, links, anything.",
  });
  ed.innerHTML = n.html != null ? cleanHtml(n.html) : escHtml(n.body);
  let t;
  const save = () => {
    clearTimeout(t);
    t = setTimeout(() => {
      n.html = cleanHtml(ed.innerHTML);
      n.body = ed.innerText;
      saveNode(n);
    }, 250);
  };
  const cmd = (c, v) => {
    ed.focus();
    try {
      document.execCommand(c, false, v);
    } catch (e) {}
    save();
    sync();
  };
  const B = (label, title, fn, style) =>
    h(
      "button",
      {
        type: "button",
        title,
        "aria-label": title,
        style: style || "",
        onmousedown: (e) => e.preventDefault(),
        onclick: fn,
      },
      label,
    );
  const bold = B("B", "Bold", () => cmd("bold"), "font-weight:700"),
    ital = B(
      "I",
      "Italic",
      () => cmd("italic"),
      "font-style:italic;font-family:var(--f-display);font-size:16px",
    ),
    und = B(
      "U",
      "Underline",
      () => cmd("underline"),
      "text-decoration:underline",
    ),
    strk = B(
      "S",
      "Strikethrough",
      () => cmd("strikeThrough"),
      "text-decoration:line-through",
    );
  const head = B(
      "Title",
      "Heading",
      () =>
        cmd(
          "formatBlock",
          document.queryCommandValue("formatBlock").toLowerCase() === "h3"
            ? "div"
            : "h3",
        ),
      "font-family:var(--f-display);font-size:15px",
    ),
    quote = B(
      "Quote",
      "Quote",
      () =>
        cmd(
          "formatBlock",
          document.queryCommandValue("formatBlock").toLowerCase() ===
            "blockquote"
            ? "div"
            : "blockquote",
        ),
      "font-family:var(--f-display);font-style:italic;font-size:15px",
    );
  const ul = B("•  List", "Bulleted list", () => cmd("insertUnorderedList")),
    ol = B("1.  List", "Numbered list", () => cmd("insertOrderedList")),
    clr = B("Clear", "Clear formatting", () => {
      cmd("removeFormat");
      cmd("formatBlock", "div");
    });
  const sync = () => {
    const q = (c) => {
      try {
        return document.queryCommandState(c);
      } catch (e) {
        return false;
      }
    };
    bold.classList.toggle("on", q("bold"));
    ital.classList.toggle("on", q("italic"));
    und.classList.toggle("on", q("underline"));
    strk.classList.toggle("on", q("strikeThrough"));
    ul.classList.toggle("on", q("insertUnorderedList"));
    ol.classList.toggle("on", q("insertOrderedList"));
  };
  ed.addEventListener("input", save);
  ed.addEventListener("keyup", sync);
  ed.addEventListener("mouseup", sync);
  ed.addEventListener("paste", (e) => {
    e.preventDefault();
    const txt = (e.clipboardData || window.clipboardData).getData("text/plain");
    document.execCommand("insertText", false, txt);
    save();
  });
  ed.addEventListener("blur", () => {
    clearTimeout(t);
    n.html = cleanHtml(ed.innerHTML);
    n.body = ed.innerText;
    saveNode(n);
  });
  const wrap = h(
    "div",
    { class: "rte" },
    h(
      "div",
      { class: "rte-bar", role: "toolbar", "aria-label": "Formatting" },
      bold,
      ital,
      und,
      strk,
      h("span", { class: "sep" }),
      head,
      quote,
      h("span", { class: "sep" }),
      ul,
      ol,
      h("span", { class: "sep" }),
      clr,
    ),
    ed,
  );
  wrap.focus = () => ed.focus();
  return wrap;
}
function initGrip() {
  const g = $("#inspGrip"),
    ins = $("#insp");
  let w0 = null;
  try {
    w0 = +localStorage.getItem("aster.inspW") || null;
  } catch (e) {}
  const apply = (w) => {
    const max = Math.max(360, innerWidth - 120);
    w = clamp(w, 340, max);
    if (innerWidth > 760) ins.style.width = w + "px";
    return w;
  };
  if (w0) apply(w0);
  let sx, sw;
  g.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    g.setPointerCapture(e.pointerId);
    sx = e.clientX;
    sw = ins.getBoundingClientRect().width;
    g.classList.add("on");
    ins.style.transition = "none";
  });
  g.addEventListener("pointermove", (e) => {
    if (sx == null) return;
    apply(sw + (sx - e.clientX));
  });
  const end = () => {
    if (sx == null) return;
    sx = null;
    g.classList.remove("on");
    ins.style.transition = "";
    try {
      localStorage.setItem(
        "aster.inspW",
        Math.round(ins.getBoundingClientRect().width),
      );
    } catch (e) {}
  };
  g.addEventListener("pointerup", end);
  g.addEventListener("pointercancel", end);
  g.addEventListener("keydown", (e) => {
    const w = ins.getBoundingClientRect().width;
    if (e.key === "ArrowLeft") {
      apply(w + 40);
      e.preventDefault();
    }
    if (e.key === "ArrowRight") {
      apply(w - 40);
      e.preventDefault();
    }
    try {
      localStorage.setItem(
        "aster.inspW",
        Math.round(ins.getBoundingClientRect().width),
      );
    } catch (e) {}
  });
  g.addEventListener("dblclick", () => {
    apply(340);
    try {
      localStorage.removeItem("aster.inspW");
    } catch (e) {}
  });
}
/* ---- markdown and files ---- */
const TEXT_EXT = /\.(md|markdown|txt)$/i;
const isTextFile = (f) =>
  TEXT_EXT.test(f.name) ||
  (f.type || "").startsWith("text/plain") ||
  (f.type || "") === "text/markdown";
const baseName = (n) =>
  (n || "")
    .replace(/\.[^.]+$/, "")
    .replace(/[-_]+/g, " ")
    .trim();
const fmtSize = (b) =>
  b > 1048576
    ? (b / 1048576).toFixed(1) + " MB"
    : Math.max(1, Math.round(b / 1024)) + " KB";
function stripFront(md) {
  md = md.replace(/^﻿/, "").replace(/\r/g, "");
  if (md.startsWith("---\n")) {
    const e = md.indexOf("\n---", 4);
    if (e > 0) md = md.slice(md.indexOf("\n", e + 1) + 1);
  }
  return md;
}
function mdTitle(md) {
  const m = stripFront(md).match(/^\s*#\s+(.+)$/m);
  return m ? m[1].replace(/[*_`~]/g, "").trim() : "";
}
function mdInline(s) {
  s = s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  s = s
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (m, a, b) => b || a)
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1");
  s = s
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/__([^_]+)__/g, "<b>$1</b>")
    .replace(/~~([^~]+)~~/g, "<s>$1</s>")
    .replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\*)/g, "$1<i>$2</i>")
    .replace(/(^|[^\w])_([^_\s][^_]*?)_(?![\w])/g, "$1<i>$2</i>");
  return s;
}
function mdToHtml(md) {
  const lines = stripFront(md).split("\n");
  let out = "",
    list = null,
    quote = [],
    fence = false;
  const close = () => {
      if (list) {
        out += "</" + list + ">";
        list = null;
      }
    },
    flushQ = () => {
      if (quote.length) {
        out += "<blockquote>" + quote.join("<br>") + "</blockquote>";
        quote = [];
      }
    };
  for (const raw of lines) {
    const l = raw.replace(/\s+$/, "");
    let m;
    if (/^\s*```/.test(l)) {
      fence = !fence;
      continue;
    }
    if (fence) {
      close();
      flushQ();
      out += "<div>" + (mdInline(l) || "<br>") + "</div>";
      continue;
    }
    if ((m = l.match(/^\s*>\s?(.*)$/))) {
      close();
      quote.push(mdInline(m[1]));
      continue;
    }
    flushQ();
    if ((m = l.match(/^\s*#{1,6}\s+(.*)$/))) {
      close();
      out += "<h3>" + mdInline(m[1]) + "</h3>";
      continue;
    }
    if ((m = l.match(/^\s*[-*+]\s+(?:\[( |x|X)\]\s+)?(.*)$/))) {
      if (list !== "ul") {
        close();
        out += "<ul>";
        list = "ul";
      }
      const d = m[1] && m[1].toLowerCase() === "x";
      out +=
        "<li>" +
        (d ? "<s>" : "") +
        mdInline(m[2]) +
        (d ? "</s>" : "") +
        "</li>";
      continue;
    }
    if ((m = l.match(/^\s*\d+[.)]\s+(.*)$/))) {
      if (list !== "ol") {
        close();
        out += "<ol>";
        list = "ol";
      }
      out += "<li>" + mdInline(m[1]) + "</li>";
      continue;
    }
    close();
    if (/^\s*([-*_]\s*){3,}$/.test(l)) {
      out += "<div><br></div>";
      continue;
    }
    out += l.trim() ? "<div>" + mdInline(l) + "</div>" : "<div><br></div>";
  }
  close();
  flushQ();
  return out.replace(/^(<div><br><\/div>)+/, "");
}
function htmlText(html) {
  const d = document.createElement("div");
  d.innerHTML = html;
  return d.innerText || d.textContent || "";
}
const EXT_TYPES = {
  html: "text/html",
  htm: "text/html",
  md: "text/markdown",
  markdown: "text/markdown",
  txt: "text/plain",
  csv: "text/csv",
  json: "application/json",
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  mp4: "video/mp4",
  webm: "video/webm",
  woff2: "font/woff2",
  woff: "font/woff",
  ttf: "font/ttf",
  otf: "font/otf",
};
async function uploadFile(f) {
  const ext = (f.name.split(".").pop() || "").toLowerCase(),
    type = f.type || EXT_TYPES[ext] || "application/octet-stream";
  if (f.size > 50 * 1048576) {
    toast(`${f.name} is over 50 MB`);
    return null;
  }
  try {
    const r = await Store.assets.upload(f, { type });
    return {
      asset: r.id,
      name: f.name,
      size: r.sizeBytes || f.size,
      ext,
    };
  } catch (e) {
    const c = e && e.code;
    toast(
      c === "too_large"
        ? `${f.name} is too large`
        : c === "unsupported_type"
          ? `${f.name} can't be attached`
          : c === "quota_or_state"
            ? "File storage is full"
            : `${f.name} could not be attached`,
    );
    return null;
  }
}
async function addFilesTo(n, files) {
  let md = 0,
    at = 0;
  for (const f of files) {
    if (isTextFile(f)) {
      const t = await f.text();
      const html = cleanHtml(mdToHtml(t));
      const cur = n.html != null ? cleanHtml(n.html) : escHtml(n.body);
      const has = htmlText(cur).trim().length > 0;
      n.html = cur + (has ? "<div><br></div>" : "") + html;
      n.body = htmlText(n.html);
      if (!(n.title || "").trim()) n.title = mdTitle(t) || baseName(f.name);
      md++;
    } else {
      const r = await uploadFile(f);
      if (r) {
        n.files = (n.files || []).concat([r]);
        at++;
      }
    }
  }
  if (md || at) {
    saveNode(n);
    if (G.sel && G.sel.id === n.id) renderInsp();
    toast(
      [
        md ? `${md} note${md > 1 ? "s" : ""} added` : "",
        at ? `${at} file${at > 1 ? "s" : ""} attached` : "",
      ]
        .filter(Boolean)
        .join(", "),
    );
  }
}
function freeAsset(id) {
  if (!id || !Store.assets) return;
  const used = [...S.nodes.values()].some((m) =>
    (m.files || []).some((f) => f.asset === id),
  );
  if (!used) Store.assets.delete(id).catch(() => {});
}
const htmlCache = {};
const isHtml = (f) =>
  /^html?$/i.test(f.ext || "") || /\.html?$/i.test(f.name || "");
const IMG_RE = /^(png|jpe?g|gif|webp|svg|avif|heic|heif|bmp)$/i;
const isImg = (f) =>
  IMG_RE.test(f.ext || "") ||
  IMG_RE.test((f.name || "").split(".").pop() || "");
const isPrev = (f) => isHtml(f) || isImg(f);
const SANDBOX =
  "allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads allow-pointer-lock";
const LINK_SHIM =
  '<script>(function(){function go(h){var id=decodeURIComponent(h.slice(1));try{if(id){location.hash=h;}}catch(_){}var el=id?(document.getElementById(id)||document.getElementsByName(id)[0]):null;if(el)el.scrollIntoView({behavior:"smooth",block:"start"});else if(!id)window.scrollTo({top:0,behavior:"smooth"});}document.addEventListener("click",function(e){if(e.defaultPrevented||e.button!==0)return;var a=e.target&&e.target.closest?e.target.closest("a[href]"):null;if(!a)return;var h=a.getAttribute("href")||"";if(/^javascript:/i.test(h))return;e.preventDefault();if(h.charAt(0)==="#"){go(h);return}if(/^(https?:|mailto:|tel:)/i.test(h)){window.open(a.href,"_blank","noopener");return}var hp=h.split("#");parent.postMessage({asterLink:hp[0],hash:hp[1]||""},"*");},false);document.addEventListener("submit",function(e){var f=e.target;var act=f.getAttribute("action");if(!act||act.charAt(0)==="#"){if(!e.defaultPrevented)e.preventDefault()}},false);})()<\/script>';
function withShims(html) {
  const sh = STORE_SHIM + LINK_SHIM;
  let m = html.match(/<head[^>]*>/i);
  if (m) return html.replace(m[0], m[0] + sh);
  m = html.match(/<!doctype[^>]*>/i);
  if (m) return html.replace(m[0], m[0] + sh);
  return sh + html;
}
window.addEventListener("message", async (e) => {
  const d = e.data;
  if (!d || typeof d.asterLink !== "string") return;
  const fr = [...document.querySelectorAll("iframe")].find(
    (f) => f.contentWindow === e.source,
  );
  if (!fr) return;
  const want = decodeURIComponent(
    d.asterLink.split("?")[0].split("/").pop() || "",
  );
  const wrap = fr.closest(".hprev");
  if (wrap && wrap._open && wrap._open(want, d.hash)) return;
  const ov = fr.closest(".hfull");
  const f = findHtmlFile(want, ov && ov._list);
  if (f) {
    try {
      fr.srcdoc = withShims(await loadHtml(f));
    } catch (_) {
      toast("That page could not be loaded");
    }
    return;
  }
  toast(
    want
      ? `Attach ${want} to this thought to open it here`
      : "That link has nowhere to go",
  );
});
const STORE_SHIM =
  '<script>(function(){function mk(){var m={};return{getItem:function(k){return Object.prototype.hasOwnProperty.call(m,k)?m[k]:null},setItem:function(k,v){m[k]=String(v)},removeItem:function(k){delete m[k]},clear:function(){m={}},key:function(i){return Object.keys(m)[i]||null},get length(){return Object.keys(m).length}}}["localStorage","sessionStorage"].forEach(function(n){try{window[n].getItem("x")}catch(e){try{Object.defineProperty(window,n,{value:mk(),configurable:true})}catch(_){}}})})()<\/script>';
async function loadHtml(f, force) {
  if (!force && htmlCache[f.asset] != null) return htmlCache[f.asset];
  let url = Store.assetUrl(f.asset);
  if (!url) {
    await Store.signUrls([f.asset]);
    url = Store.assetUrl(f.asset);
  }
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error("load");
  const t = await r.text();
  htmlCache[f.asset] = t;
  return t;
}
function findHtmlFile(name, list) {
  name = (name || "").toLowerCase();
  const m = (x) => isHtml(x) && (x.name || "").toLowerCase() === name;
  return (
    (list || []).find(m) ||
    [...S.nodes.values()].flatMap((n) => n.files || []).find(m) ||
    null
  );
}
function htmlPreview(list) {
  if (!Array.isArray(list)) list = [list];
  list = list.slice();
  let cur =
    list.find((x) => /^(start|index|home|readme)/i.test(x.name || "")) ||
    list[0];
  const hist = [];
  const frame = h("iframe", {
    sandbox: SANDBOX,
    title: cur.name,
    referrerpolicy: "no-referrer",
  });
  const fail =
    '<p style="font:14px -apple-system,sans-serif;color:#888;padding:24px">This page could not be loaded. Check your connection, then press Reload.</p>';
  const nameEl = h(
    "span",
    {
      class: "mono faint",
      style:
        "flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap",
    },
    cur.name,
  );
  const sel = h("select", {
    class: "mono",
    "aria-label": "Choose page",
    style:
      "flex:1;min-width:0;background:transparent;border:0;outline:none;font-size:10.5px;letter-spacing:.12em;text-transform:uppercase;color:var(--ink2);cursor:pointer",
  });
  const fillSel = () => {
    sel.replaceChildren(
      ...list.map((x, i) => {
        const o = h("option", { value: String(i) }, x.name);
        if (x === cur) o.selected = true;
        return o;
      }),
    );
  };
  const back = h(
    "button",
    {
      class: "pill sm ghost",
      hidden: true,
      "aria-label": "Back",
      onclick: () => {
        const p = hist.pop();
        if (p) show(p.f, p.hash, true);
      },
    },
    "Back",
  );
  const show = async (f, hash, isBack) => {
    if (!isBack && f !== cur) hist.push({ f: cur });
    cur = f;
    if (!list.includes(f)) {
      list.push(f);
    }
    fillSel();
    nameEl.textContent = f.name;
    frame.title = f.name;
    back.hidden = !hist.length;
    try {
      const t = await loadHtml(f);
      frame.srcdoc =
        withShims(t) +
        (hash
          ? '<script>setTimeout(function(){location.hash="#' +
            String(hash).replace(/[^\w\-]/g, "") +
            '"},60)<\/script>'
          : "");
    } catch (e) {
      frame.srcdoc = fail;
    }
  };
  sel.onchange = () => show(list[+sel.value]);
  const load = async (force) => {
    try {
      frame.srcdoc = withShims(await loadHtml(cur, force));
    } catch (e) {
      frame.srcdoc = fail;
    }
  };
  const full = () => {
    const fr = h("iframe", {
      sandbox: SANDBOX,
      title: cur.name,
      referrerpolicy: "no-referrer",
    });
    fr.srcdoc =
      htmlCache[cur.asset] != null ? withShims(htmlCache[cur.asset]) : fail;
    const ov = h("div", {
      class: "hfull",
      role: "dialog",
      "aria-label": cur.name,
    });
    ov._list = list;
    const close = () => {
      ov.remove();
      removeEventListener("keydown", esc);
    };
    const esc = (e) => {
      if (e.key === "Escape") close();
    };
    ov.append(
      h(
        "div",
        { class: "hbar" },
        h(
          "span",
          {
            class: "mono",
            style:
              "flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap",
          },
          cur.name,
        ),
        h("button", { class: "pill sm", onclick: close }, "Close"),
      ),
      fr,
    );
    document.body.append(ov);
    addEventListener("keydown", esc);
  };
  fillSel();
  const wrap = h(
    "div",
    { class: "hprev" },
    h(
      "div",
      { class: "hbar" },
      back,
      list.length > 1 ? sel : nameEl,
      h(
        "button",
        { class: "pill sm ghost", onclick: () => load(true) },
        "Reload",
      ),
      h("button", { class: "pill sm ghost", onclick: full }, "Expand"),
    ),
    h("div", { class: "hbox" }, frame),
  );
  wrap._open = (name, hash) => {
    const f = findHtmlFile(name, list);
    if (!f) return false;
    if (list.length === 1 && !list.includes(f)) {
    }
    const hadSel = list.length > 1;
    show(f, hash);
    if (!hadSel && list.length > 1) {
      nameEl.replaceWith(sel);
    }
    return true;
  };
  load(false);
  return wrap;
}
function initSplit(sp, box) {
  const ed = () => box.previousElementSibling;
  const apply = (r) => {
    r = Math.max(0.12, Math.min(0.88, r));
    const e = ed();
    if (!e) return;
    e.style.flexGrow = r;
    box.style.flexGrow = 1 - r;
  };
  try {
    const v = parseFloat(localStorage.getItem("aster.split2"));
    if (v > 0 && v < 1) setTimeout(() => apply(v), 0);
  } catch (e) {}
  let y0 = null,
    h0 = 0,
    tot = 0;
  const save = () => {
    const e = ed();
    try {
      localStorage.setItem(
        "aster.split2",
        String(parseFloat(e.style.flexGrow) || 0.35),
      );
    } catch (_) {}
  };
  const measure = () => {
    const e = ed();
    h0 = e.getBoundingClientRect().height;
    tot = h0 + box.getBoundingClientRect().height;
  };
  sp.addEventListener("pointerdown", (e) => {
    if (!ed()) return;
    e.preventDefault();
    sp.setPointerCapture(e.pointerId);
    y0 = e.clientY;
    measure();
    sp.classList.add("on");
    $$("#insp iframe").forEach((f) => (f.style.pointerEvents = "none"));
  });
  sp.addEventListener("pointermove", (e) => {
    if (y0 == null) return;
    apply((h0 + (e.clientY - y0)) / tot);
  });
  const end = () => {
    if (y0 == null) return;
    y0 = null;
    sp.classList.remove("on");
    $$("#insp iframe").forEach((f) => (f.style.pointerEvents = ""));
    save();
  };
  sp.addEventListener("pointerup", end);
  sp.addEventListener("pointercancel", end);
  sp.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    measure();
    apply((h0 + (e.key === "ArrowDown" ? 40 : -40)) / tot);
    save();
  });
  sp.addEventListener("dblclick", () => {
    const e = ed();
    e.style.flexGrow = "";
    box.style.flexGrow = "";
    try {
      localStorage.removeItem("aster.split2");
    } catch (_) {}
  });
}
function imgPreview(f) {
  const img = h("img", {
    alt: f.name,
    draggable: false,
    decoding: "async",
  });
  const fail = () => {
    img.replaceWith(
      h(
        "div",
        { class: "faint", style: "padding:24px;font-size:13px" },
        "This image could not be loaded. Check your connection, then reopen the thought.",
      ),
    );
  };
  img.onerror = fail;
  (async () => {
    let u = Store.assetUrl(f.asset);
    if (!u) {
      try {
        await Store.signUrls([f.asset]);
        u = Store.assetUrl(f.asset);
      } catch (e) {}
    }
    if (u) img.src = u;
    else fail();
  })();
  const full = () => {
    const ov = h("div", {
      class: "hfull",
      role: "dialog",
      "aria-label": f.name,
    });
    const close = () => {
      ov.remove();
      removeEventListener("keydown", esc);
    };
    const esc = (e) => {
      if (e.key === "Escape") close();
    };
    ov.append(
      h(
        "div",
        { class: "hbar" },
        h(
          "span",
          {
            class: "mono",
            style:
              "flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap",
          },
          f.name,
        ),
        h(
          "a",
          {
            class: "pill sm ghost",
            href: img.src || "#",
            target: "_blank",
            rel: "noopener",
          },
          "Open original",
        ),
        h("button", { class: "pill sm", onclick: close }, "Close"),
      ),
      h(
        "div",
        {
          class: "ifull",
          onclick: (e) => {
            if (e.target === e.currentTarget) close();
          },
        },
        h("img", { src: img.src, alt: f.name }),
      ),
    );
    document.body.append(ov);
    addEventListener("keydown", esc);
  };
  img.addEventListener("dblclick", full);
  return h(
    "div",
    { class: "hprev" },
    h(
      "div",
      { class: "hbar" },
      h(
        "span",
        {
          class: "mono faint",
          style:
            "flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap",
        },
        f.name,
      ),
      h("button", { class: "pill sm ghost", onclick: full }, "Expand"),
    ),
    h("div", { class: "hbox ibox" }, img),
  );
}
function filesBox(n) {
  const fs = n.files || [];
  const inp = h("input", {
    type: "file",
    multiple: true,
    hidden: true,
    "aria-label": "Attach files",
  });
  inp.onchange = (e) => {
    addFilesTo(n, [...e.target.files]);
    e.target.value = "";
  };
  const box = h(
    "div",
    { class: "fbox" },
    h(
      "div",
      {
        style:
          "display:flex;justify-content:space-between;align-items:center;margin-bottom:2px",
      },
      h("span", { class: "mono faint" }, `Files   ${fs.length}`),
      h(
        "label",
        { class: "pill sm ghost", style: "cursor:pointer" },
        "Attach",
        inp,
      ),
    ),
  );
  const pv = fs.filter(isPrev);
  if (pv.length) {
    box.classList.add("has-prev");
    const hs = pv.filter(isHtml),
      is = pv.filter(isImg);
    box.prepend(...(hs.length ? [htmlPreview(hs)] : []), ...is.map(imgPreview));
    const sp = h(
      "div",
      {
        class: "hsplit",
        role: "separator",
        "aria-orientation": "horizontal",
        "aria-label": "Drag to resize notes and preview",
        tabindex: 0,
      },
      h("i"),
    );
    box.prepend(sp);
    initSplit(sp, box);
  }
  if (!fs.length)
    box.append(
      h(
        "div",
        { class: "faint", style: "padding:4px 0 6px;font-size:13px" },
        "Drop files or markdown here",
      ),
    );
  fs.forEach((f, i) =>
    box.append(
      h(
        "div",
        { class: "frow" },
        h("span", { class: "ext" }, f.ext || "file"),
        h(
          "a",
          {
            href: Store.assetUrl(f.asset) || "#",
            target: "_blank",
            rel: "noopener",
          },
          f.name,
        ),
        h("span", { class: "mono faint" }, fmtSize(f.size || 0)),
        h(
          "button",
          {
            class: "x-btn",
            "aria-label": "Remove " + f.name,
            style: "padding-top:0",
            onclick: async () => {
              if (!(await ask(`Remove ${f.name}?`, "Remove"))) return;
              n.files = (n.files || []).filter((x, j) => j !== i);
              saveNode(n);
              freeAsset(f.asset);
              renderInsp();
            },
          },
          "×",
        ),
      ),
    ),
  );
  return box;
}
function initDrops() {
  const ins = $("#insp"),
    vc = $("#v-constellation"),
    cv = $("#graph");
  const hasFiles = (e) =>
    e.dataTransfer && [...e.dataTransfer.types].includes("Files");
  addEventListener("dragover", (e) => {
    if (hasFiles(e)) e.preventDefault();
  });
  addEventListener("drop", (e) => {
    if (hasFiles(e)) e.preventDefault();
  });
  ins.addEventListener(
    "dragover",
    (e) => {
      if (!hasFiles(e) || !G.sel) return;
      e.preventDefault();
      e.stopPropagation();
      ins.classList.add("dropping");
    },
    true,
  );
  ins.addEventListener("dragleave", (e) => {
    if (!ins.contains(e.relatedTarget)) ins.classList.remove("dropping");
  });
  ins.addEventListener(
    "drop",
    (e) => {
      if (!hasFiles(e) || !G.sel) return;
      e.preventDefault();
      e.stopPropagation();
      ins.classList.remove("dropping");
      addFilesTo(G.sel, [...e.dataTransfer.files]);
    },
    true,
  );
  cv.addEventListener("dragover", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    vc.classList.add("gdrop");
  });
  cv.addEventListener("dragleave", () => vc.classList.remove("gdrop"));
  cv.addEventListener("drop", async (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    vc.classList.remove("gdrop");
    const p = G.pos(e);
    let last = null,
      k = 0;
    for (const f of [...e.dataTransfer.files]) {
      const w = G.screenToWorld(p[0] + k * 26, p[1] + k * 18, 0);
      k++;
      if (isTextFile(f)) {
        const t = await f.text();
        const tt = mdTitle(t);
        const html = cleanHtml(
          mdToHtml(tt ? stripFront(t).replace(/^\s*#\s+.+$/m, "") : t),
        );
        last = addNode({
          title: mdTitle(t) || baseName(f.name),
          type: "note",
          html,
          body: htmlText(html),
          x: w[0],
          y: w[1],
          z: w[2],
        });
      } else {
        const r = await uploadFile(f);
        if (r) {
          last = addNode({
            title: baseName(f.name),
            type: "resource",
            files: [r],
            x: w[0],
            y: w[1],
            z: w[2],
          });
        }
      }
    }
    if (last) {
      buildLegend();
      G.select(last);
      toast(k > 1 ? `${k} thoughts placed` : "Thought placed");
    }
  });
}
function setLinkBtn() {
  const b = $("#linkBtn");
  b.classList.toggle("on", G.linkMode);
  b.setAttribute("aria-pressed", String(G.linkMode));
  if (!G.linkMode) G.linkFrom = null;
}
function buildLegend() {
  const L = $("#legend");
  const cnt = {};
  for (const n of S.nodes.values()) cnt[n.type] = (cnt[n.type] || 0) + 1;
  L.replaceChildren(
    ...TYPES.map(([k, l]) => {
      const cv = h("canvas", { width: 24, height: 24 });
      const c = cv.getContext("2d");
      c.scale(2, 2);
      G.mark(c, k, 6, 6, 2.4, false, G.col.ink);
      return h(
        "button",
        {
          class: G.hidden.has(k) ? "off" : "",
          title: G.hidden.has(k) ? "Show" : "Hide",
          onclick: () => {
            G.hidden.has(k) ? G.hidden.delete(k) : G.hidden.add(k);
            buildLegend();
          },
        },
        cv,
        l,
        h("span", { class: "faint" }, String(cnt[k] || 0)),
      );
    }),
  );
}
function buildNow() {
  const L = $("#nowList");
  L.replaceChildren(
    ...S.focus.items.map((it, i) => {
      const c = h("input", {
        type: "checkbox",
        class: "check",
        "aria-label": "Done",
      });
      c.checked = !!it.done;
      const t = h("input", {
        type: "text",
        value: it.t || "",
        placeholder: "What matters today",
        "aria-label": "Focus item",
      });
      const row = h(
        "div",
        { class: "now-row" + (it.done ? " done" : "") },
        c,
        t,
        h(
          "button",
          {
            class: "x",
            "aria-label": "Remove",
            onclick: () => {
              S.focus.items.splice(i, 1);
              saveFocus();
              buildNow();
            },
          },
          "×",
        ),
      );
      c.onchange = () => {
        it.done = c.checked;
        row.classList.toggle("done", it.done);
        saveFocus();
      };
      t.oninput = () => {
        it.t = t.value;
        saveFocus();
      };
      t.onkeydown = (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          addFocus();
        }
      };
      return row;
    }),
  );
  if (!S.focus.items.length)
    L.append(
      h(
        "div",
        { class: "faint", style: "padding:6px 0" },
        "Three things, at most. Add the first.",
      ),
    );
  $("#nowAdd").hidden = S.focus.items.length >= 5;
}
function addFocus() {
  if (S.focus.items.length >= 5) {
    toast("Keep it to five or fewer");
    return;
  }
  S.focus.items.push({ t: "", done: false });
  saveFocus();
  buildNow();
  const ins = $$("#nowList input[type=text]");
  ins[ins.length - 1].focus();
}
function initConstellation() {
  G.init();
  initGrip();
  initDrops();
  $("#dockType").append(...TYPES.map(([k, l]) => h("option", { value: k }, l)));
  $("#dock").addEventListener("submit", (e) => {
    e.preventDefault();
    const v = $("#dockIn").value.trim();
    if (!v) return;
    const r = () => (Math.random() - 0.5) * 140;
    const w = G.unrot(r(), r(), -160);
    const n = addNode({
      title: v,
      type: $("#dockType").value,
      x: w[0],
      y: w[1],
      z: w[2],
    });
    if (G.sel) link(G.sel.id, n.id);
    $("#dockIn").value = "";
    buildLegend();
    toast(
      G.sel ? `Placed and linked to “${G.sel.title || "Untitled"}”` : "Placed",
    );
  });
  $("#inspClose").onclick = () => G.select(null);
  $("#linkBtn").onclick = () => {
    G.linkMode = !G.linkMode;
    setLinkBtn();
    if (G.linkMode) toast("Click one thought, then another");
  };
  $("#spinBtn").onclick = () => {
    G.spin = !G.spin;
    $("#spinBtn").classList.toggle("on", G.spin);
    $("#spinBtn").setAttribute("aria-pressed", String(G.spin));
  };
  $("#spinBtn").classList.toggle("on", G.spin);
  $("#centerBtn").onclick = () => {
    G.target = { ry: G.ry + 0.0001, rx: -0.32, zoom: 1, px: 0, py: 0 };
    G.query = "";
    $("#gsearch").value = "";
  };
  $("#gsearch").addEventListener("input", (e) => {
    G.query = e.target.value.trim();
  });
  $("#gsearch").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      const q = G.query.toLowerCase();
      const n = [...S.nodes.values()].find((m) =>
        (m.title || "").toLowerCase().includes(q),
      );
      if (n) {
        G.select(n);
        G.focusOn(n);
      } else toast("Nothing by that name yet");
    }
    if (e.key === "Escape") {
      e.target.value = "";
      G.query = "";
    }
  });
  $("#nowMin").onclick = () => {
    const m = $("#now").classList.toggle("min");
    $("#nowMin").textContent = m ? "Show" : "Hide";
    try {
      localStorage.setItem("aster.nowMin", m ? "1" : "");
    } catch (e) {}
  };
  try {
    if (localStorage.getItem("aster.nowMin")) {
      $("#now").classList.add("min");
      $("#nowMin").textContent = "Show";
    }
  } catch (e) {}
  $("#nowAdd").onclick = addFocus;
  buildNow();
  buildLegend();
  if (!S.nodes.size) {
    $("#ghint").innerHTML =
      '<div class="serif it" style="font-size:30px;color:var(--ink)">An empty sky</div><div class="mono" style="margin-top:8px">Double click anywhere, or type below, to place your first thought.</div>';
  }
}

/* ========== boot ========== */
function hello() {
  const hr = new Date().getHours();
  return hr < 5
    ? "Still up"
    : hr < 12
      ? "Good morning"
      : hr < 17
        ? "Good afternoon"
        : "Good evening";
}
function tickClock() {
  const d = new Date();
  $("#clock").textContent =
    d.toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    }) +
    "   " +
    d.toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
    });
}
function setTheme(t) {
  const r = document.documentElement;
  if (t === "dark") r.setAttribute("data-theme", "dark");
  else r.removeAttribute("data-theme");
  const m = document.querySelector('meta[name="theme-color"]');
  if (m) m.setAttribute("content", t === "dark" ? "#0A0B0F" : "#F5F4F0");
  try {
    localStorage.setItem("aster.theme", t);
  } catch (e) {}
  if (G && G.ctx) {
    G.readColors();
    try {
      buildLegend();
    } catch (e) {}
  }
}
function theme() {
  let t = "light";
  try {
    t = localStorage.getItem("aster.theme") || "light";
  } catch (e) {}
  setTheme(t);
  const b = document.getElementById("themeBtn");
  if (b)
    b.onclick = () =>
      setTheme(
        document.documentElement.getAttribute("data-theme") === "dark"
          ? "light"
          : "dark",
      );
}
async function boot() {
  theme();
  $("#eDate").textContent = new Date().toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  $("#eHello").textContent = hello();
  tickClock();
  setInterval(tickClock, 20000);
  await Store.init();
  const [nodes, meta] = await Promise.all([
    Store.list("nodes"),
    Promise.all([Store.get("meta", "edges"), Store.get("meta", "focus")]),
  ]);
  for (const n of nodes) {
    if (n.x == null) {
      n.x = (Math.random() - 0.5) * 300;
      n.y = (Math.random() - 0.5) * 300;
      n.z = (Math.random() - 0.5) * 300;
    }
    n._s = [n.x, n.y, n.z];
    S.nodes.set(n.id, n);
  }
  S.edges = ((meta[0] && meta[0].list) || []).filter(
    ([a, b]) => S.nodes.has(a) && S.nodes.has(b),
  );
  S.focus = meta[1] && meta[1].items ? meta[1] : { items: [] };
  await Store.signUrls(
    nodes.flatMap((n) => (n.files || []).map((f) => f.asset)),
  );
  G.alpha = 0.8;
  initConstellation();
  $$("[data-v]").forEach((b) =>
    b.addEventListener("click", () => show(b.dataset.v)),
  );
  $("#menuBtn").onclick = () => {
    const m = $("#menu");
    m.hidden = !m.hidden;
    $("#menuBtn").setAttribute("aria-expanded", String(!m.hidden));
  };
  document.addEventListener("keydown", (e) => {
    if (
      e.target.closest &&
      e.target.closest("input,textarea,[contenteditable],select")
    )
      return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (S.view === "constellation") {
      if (e.key === "/") {
        e.preventDefault();
        $("#gsearch").focus();
      }
      if (e.key === "n") {
        e.preventDefault();
        $("#dockIn").focus();
      }
      if (e.key === "Escape") {
        G.select(null);
        G.linkMode = false;
        setLinkBtn();
      }
    }
  });
  let start = "constellation";
  const hv = location.hash.slice(1);
  try {
    start = VIEWS.includes(hv)
      ? hv
      : localStorage.getItem("aster.view") || start;
  } catch (e) {}
  show(start);
  const en = $("#enter");
  en.disabled = false;
  en.textContent = "ENTER";
  const go = () => {
    $("#entry").classList.add("out");
    try {
      sessionStorage.setItem("aster.in", "1");
    } catch (e) {}
    setTimeout(() => {
      $("#entry").hidden = true;
    }, 1100);
  };
  en.onclick = go;
  let skip = false;
  try {
    skip = !!sessionStorage.getItem("aster.in");
  } catch (e) {}
  if (skip) {
    $("#entry").hidden = true;
  } else en.focus();
  $("#signOut").onclick = async () => {
    if (Store.pending) {
      toast("Saving, one moment");
      return;
    }
    await Store.sb.auth.signOut();
    try {
      sessionStorage.clear();
    } catch (e) {}
    location.reload();
  };
  let hiddenAt = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      hiddenAt = Date.now();
    } else if (
      hiddenAt &&
      Date.now() - hiddenAt > 3 * 60 * 1000 &&
      !Store.pending &&
      !document.querySelector(":focus")
    ) {
      location.reload();
    }
  });
}
const start = () =>
  boot().catch((e) => {
    console.error(e);
    const en = $("#enter");
    en.hidden = false;
    en.disabled = true;
    en.textContent = "OFFLINE";
    $("#entry").classList.add("err");
    $("#eHello").textContent =
      e && /config/.test(e.message)
        ? "Finish setup in config.js"
        : "Could not connect. Check your internet, then reopen.";
  });
(document.fonts && document.fonts.ready
  ? document.fonts.ready
  : Promise.resolve()
).then(start, start);
