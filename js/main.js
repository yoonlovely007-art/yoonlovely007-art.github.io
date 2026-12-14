(function () {
  "use strict";

  var P = window.PORTFOLIO;
  var CATEGORIES = ["Illustration", "Character", "Game Graphics"];
  var SLOT_RATIOS = [0.69, 1.55, 1.08, 1.55, 0.82];
  var HOVER_FIRST_DELAY = 550;  // 마우스를 올린 뒤 첫 이미지가 넘어가기까지(ms)
  var HOVER_INTERVAL = 1500;    // 이후 이미지가 넘어가는 간격(ms)

  var ARROW =
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 7h10v10"/><path d="M7 17 17 7"/></svg>';

  var works = (P.works || []).filter(function (w) { return w.images && w.images.length; });
  var current = "All";

  function label(cat) { return cat === "Game Graphics" ? "Game" : cat; }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function pad(n) { return String(n).padStart(2, "0"); }

  /* ---------- 기본 정보 ---------- */
  document.querySelectorAll("[data-bind]").forEach(function (node) {
    node.textContent = P[node.getAttribute("data-bind")] || "";
  });
  var portrait = document.getElementById("portrait");
  portrait.src = P.portrait; portrait.alt = P.name;

  var specs = document.getElementById("specs");
  [["Education", P.education], ["Tools", P.tools], ["Experience", P.experience]].forEach(function (s) {
    var d = el("div", "spec");
    d.appendChild(el("dt", null, s[0]));
    d.appendChild(el("dd", null, s[1]));
    specs.appendChild(d);
  });

  var contact = document.getElementById("contact-content");
  if (P.email) {
    var m = el("a"); m.href = "mailto:" + P.email;
    m.textContent = P.email; m.insertAdjacentHTML("beforeend", ARROW);
    contact.appendChild(m);
  }
  if (P.link) {
    var l = el("a"); l.href = P.link; l.target = "_blank"; l.rel = "noopener noreferrer";
    try { l.textContent = new URL(P.link).hostname; } catch (e) { l.textContent = P.link; }
    l.insertAdjacentHTML("beforeend", ARROW);
    contact.appendChild(l);
  }

  document.getElementById("work-count").textContent = pad(works.length) + " works";

  /* ---------- 필터 ---------- */
  var filters = document.getElementById("filters");
  ["All"].concat(CATEGORIES).forEach(function (cat) {
    var b = el("button", null, label(cat));
    b.type = "button";
    b.addEventListener("click", function () { current = cat; renderGallery(); });
    b.dataset.cat = cat;
    filters.appendChild(b);
  });

  /* ---------- 작품 목록 ---------- */
  var gallery = document.getElementById("gallery");

  function renderGallery() {
    filters.querySelectorAll("button").forEach(function (b) {
      var on = b.dataset.cat === current;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on);
    });
    gallery.innerHTML = "";
    var list = works.filter(function (w) { return current === "All" || w.category === current; });
    list.forEach(function (w, i) { gallery.appendChild(card(w, i)); });
    document.getElementById("empty-message").hidden = list.length > 0;
  }

  function card(w, i) {
    var art = el("article", "artwork");
    art.style.setProperty("--slot-ratio", SLOT_RATIOS[i % 5]);

    var btn = el("button", "artwork-button");
    btn.type = "button";
    btn.setAttribute("aria-label", (w.title || "작품") + " 크게 보기");
    var img = el("img"); img.src = w.images[0]; img.alt = w.title || label(w.category);
    btn.appendChild(img);

    var cap = el("span", "artwork-caption");
    cap.appendChild(el("span", null, w.title));
    cap.appendChild(el("span", null, label(w.category)));
    btn.appendChild(cap);
    btn.addEventListener("click", function () { openDetail(w); });
    art.appendChild(btn);

    var meta = el("div", "artwork-meta");
    meta.appendChild(el("span", null, pad(i + 1)));
    meta.appendChild(el("span", null, w.title));
    art.appendChild(meta);

    if (w.images.length > 1) setupHoverSlides(art, btn, w.images);
    return art;
  }

  /* ---------- 마우스 오버 슬라이드 (그 작품의 이미지만) ---------- */
  var canHover = window.matchMedia("(hover: hover)").matches;
  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function setupHoverSlides(art, btn, images) {
    if (!canHover) return;
    var wrap, track, dots, idx = 0, timer = null, built = false;
    var n = images.length;

    function build() {
      built = true;
      wrap = el("div", "hover-slides"); wrap.setAttribute("aria-hidden", "true");
      track = el("div", "hover-track");
      images.concat(images[0]).forEach(function (src) {   // 마지막에 첫 장을 한 번 더 → 자연스럽게 반복
        var im = el("img"); im.src = src; im.alt = ""; im.decoding = "async";
        track.appendChild(im);
      });
      wrap.appendChild(track);
      dots = el("div", "hover-dots"); dots.setAttribute("aria-hidden", "true");
      for (var k = 0; k < n; k++) dots.appendChild(el("i"));
      btn.insertBefore(wrap, btn.firstChild.nextSibling);
      btn.appendChild(dots);
      track.addEventListener("transitionend", function () {
        if (idx === n) { idx = 0; move(false); }
      });
    }
    function move(animate) {
      track.style.transition = animate && !reduceMotion ? "transform .6s cubic-bezier(.65,0,.35,1)" : "none";
      track.style.transform = "translateX(" + (-idx * 100) + "%)";
      [].forEach.call(dots.children, function (d, k) { d.classList.toggle("on", k === idx % n); });
    }
    function next() {
      idx += 1; move(true);
      timer = setTimeout(next, HOVER_INTERVAL);
    }
    function start() {
      if (!built) build();
      idx = 0; move(false);
      art.classList.add("is-sliding");
      clearTimeout(timer);
      timer = setTimeout(next, HOVER_FIRST_DELAY);
    }
    function stop() {
      clearTimeout(timer); timer = null;
      art.classList.remove("is-sliding");
    }
    btn.addEventListener("mouseenter", start);
    btn.addEventListener("mouseleave", stop);
    btn.addEventListener("focus", function () { if (btn.matches(":focus-visible")) start(); });
    btn.addEventListener("blur", stop);
  }

  /* ---------- 상세 보기 ---------- */
  var overlay = document.getElementById("dialog-overlay");
  var dialog = document.getElementById("art-dialog");
  var body = document.getElementById("dialog-body");
  var lastFocus = null;

  function videoEmbed(url) {
    var m;
    if ((m = url.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/)))
      return { type: "iframe", src: "https://www.youtube-nocookie.com/embed/" + m[1] + "?rel=0" };
    if ((m = url.match(/vimeo\.com\/(?:video\/)?(\d+)/)))
      return { type: "iframe", src: "https://player.vimeo.com/video/" + m[1] };
    if (/\.(mp4|webm|mov)(\?|$)/i.test(url)) return { type: "video", src: url };
    return null;
  }

  function linkify(text, parent) {
    var re = /https?:\/\/[^\s]+/g, last = 0, m;
    while ((m = re.exec(text))) {
      parent.appendChild(document.createTextNode(text.slice(last, m.index)));
      var a = el("a", null, m[0]); a.href = m[0]; a.target = "_blank"; a.rel = "noopener noreferrer";
      parent.appendChild(a);
      last = m.index + m[0].length;
    }
    parent.appendChild(document.createTextNode(text.slice(last)));
  }

  function openDetail(w) {
    lastFocus = document.activeElement;
    document.getElementById("dialog-title").textContent = w.title || "Untitled";
    document.getElementById("dialog-category").textContent = label(w.category);
    body.innerHTML = "";

    var imgs = el("div", "detail-images");
    w.images.forEach(function (src, k) {
      var im = el("img", "detail-image"); im.src = src;
      im.alt = (w.title || "") + (w.images.length > 1 ? " — " + (k + 1) : "");
      if (k > 0) im.loading = "lazy";
      imgs.appendChild(im);
    });
    body.appendChild(imgs);

    (w.videos || []).forEach(function (url) {
      var v = videoEmbed(url);
      if (!v) return;
      var box = el("div", "detail-video");
      if (v.type === "iframe") {
        var f = el("iframe"); f.src = v.src; f.title = (w.title || "") + " 영상"; f.loading = "lazy";
        f.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen";
        f.allowFullscreen = true;
        box.appendChild(f);
      } else {
        // 직접 올린 짧은 영상: 소리 없이 자동 반복 재생 (컨트롤로 소리 켜기 가능)
        box.className = "detail-video file";
        var vid = el("video"); vid.src = v.src; vid.controls = true; vid.preload = "auto"; vid.playsInline = true;
        vid.muted = true; vid.loop = true; vid.autoplay = true;
        vid.setAttribute("muted", ""); vid.setAttribute("playsinline", "");
        box.appendChild(vid);
      }
      body.appendChild(box);
    });

    if (w.role || w.tools) {
      var meta = el("div", "detail-meta");
      [["Role", w.role], ["Tools", w.tools]].forEach(function (r) {
        if (!r[1]) return;
        var p = el("p"); p.appendChild(el("span", null, r[0])); p.appendChild(document.createTextNode(r[1]));
        meta.appendChild(p);
      });
      body.appendChild(meta);
    }

    if (w.description) {
      var d = el("p", "detail-description");
      linkify(w.description, d);
      body.appendChild(d);
    }

    var links = (w.links || []).filter(function (l) { return l && l.url; });
    if (links.length) {
      var box2 = el("div", "detail-links");
      box2.appendChild(el("span", null, "Links"));
      links.forEach(function (l) {
        var a = el("a"); a.href = l.url; a.target = "_blank"; a.rel = "noopener noreferrer";
        a.textContent = l.label || l.url; a.insertAdjacentHTML("beforeend", ARROW);
        box2.appendChild(a);
      });
      body.appendChild(box2);
    }

    overlay.hidden = false; dialog.hidden = false;
    dialog.scrollTop = 0;
    document.body.classList.add("dialog-open");
    document.getElementById("dialog-close").focus({ preventScroll: true });
  }

  function closeDetail() {
    if (dialog.hidden) return;
    overlay.hidden = true; dialog.hidden = true;
    body.innerHTML = "";   // 영상 재생 멈춤
    document.body.classList.remove("dialog-open");
    if (lastFocus) lastFocus.focus({ preventScroll: true });
  }

  overlay.addEventListener("click", closeDetail);
  document.getElementById("dialog-close").addEventListener("click", closeDetail);
  document.addEventListener("keydown", function (e) {
    if (dialog.hidden) return;
    if (e.key === "Escape") closeDetail();
    if (e.key === "Tab") {  // 창 안에서만 포커스 이동
      var f = dialog.querySelectorAll("a[href],button,iframe,video,[tabindex]");
      if (!f.length) return;
      var first = f[0], lastEl = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); lastEl.focus(); }
      else if (!e.shiftKey && document.activeElement === lastEl) { e.preventDefault(); first.focus(); }
    }
  });

  renderGallery();
})();
