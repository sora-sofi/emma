(() => {
  const $ = id => document.getElementById(id);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const IMG_W = 1774, IMG_H = 887;
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

  function show(name) {
    document.querySelectorAll(".screen").forEach(s => s.classList.toggle("active", s.id === "screen-" + name));
  }

  /* ---------- 1. secret code + decryption ----------
     Everything in /files is encrypted (AES-256-GCM). The only way
     to open it is the code, which is not stored anywhere in this repository. */
  let game = null, master = null, lock = null, typed = "", locked = true, failed = false;
  const say = t => { $("code-message").textContent = t; };
  const fromB64 = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
  async function getBytes(path, fresh) {
    const res = await fetch(path, fresh ? { cache: "no-cache" } : {});
    if (!res.ok) throw new Error("download");
    return res.arrayBuffer();
  }
  const open_ = (key, buf) => crypto.subtle.decrypt({ name: "AES-GCM", iv: buf.slice(0, 12) }, key, buf.slice(12));

  async function masterFrom(code) {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(code), "PBKDF2", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: fromB64(lock.salt), iterations: lock.iterations },
      base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
    return crypto.subtle.importKey("raw", await open_(key, fromB64(lock.data).buffer), "AES-GCM", false, ["decrypt"]);
  }

  // Each file is downloaded and decrypted once, then reused.
  const cache = {};
  const file = name => cache[name] || (cache[name] = (async () => {
    const f = game.files[name];
    const data = await open_(master, await getBytes("files/" + f.path));
    return URL.createObjectURL(new Blob([data], { type: f.type }));
  })().catch(e => { delete cache[name]; throw e; }));

  const slots = () => [...$("slots").children];
  const drawSlots = () => slots().forEach((s, i) => {
    s.classList.toggle("full", i < typed.length);
    if (lock.digits > 4) s.textContent = typed[i] || "";    // long codes show their digits
  });

  async function prepare() {
    if (location.protocol === "file:") return say("This version only opens once it’s online.");
    try { lock = JSON.parse(new TextDecoder().decode(await getBytes("lock.json", true))); }
    catch { return say("Couldn’t load. Check your connection and refresh."); }
    for (let i = 0; i < lock.digits; i++) $("slots").append(document.createElement("i"));
    if (lock.digits > 4) $("slots").className = "long";
    locked = false;
  }

  async function press(key) {
    if (locked) return;
    if (failed && key !== "back") typed = "";     // after a wrong code: a digit starts over, Delete fixes the end
    failed = false;
    if (key === "back") typed = typed.slice(0, -1);
    else { typed += key; }
    say("");
    drawSlots();
    if (typed.length < lock.digits) return;
    locked = true;
    say("Checking…");
    let problem = "That’s not it. Try again.";
    try {
      master = await masterFrom(typed);
      problem = "Couldn’t load. Check your connection and try again.";
      game = JSON.parse(new TextDecoder().decode(await open_(master, await getBytes("files/index.bin", true))));
      await Promise.all(["title", "map", ...game.locations.map(l => l.icon)].map(file));
      return await unlock();
    } catch (e) {
      const panel = document.querySelector(".panel");
      panel.classList.add("shake");
      say(problem);
      setTimeout(() => { panel.classList.remove("shake"); if (lock.digits > 4) failed = true; else typed = ""; drawSlots(); locked = false; }, 400);
    }
  }

  ["1","2","3","4","5","6","7","8","9","","0","back"].forEach(k => {
    if (!k) return $("keypad").append(document.createElement("span"));
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = k === "back" ? "Delete" : k;
    if (k === "back") b.className = "wide";
    b.onclick = () => press(k);
    $("keypad").append(b);
  });
  addEventListener("keydown", e => {
    if (!$("screen-code").classList.contains("active")) return;
    if (/^\d$/.test(e.key)) press(e.key);
    else if (e.key === "Backspace") press("back");
  });

  /* ---------- 2. title ---------- */
  async function unlock() {
    const mapUrl = await file("map");
    document.title = game.title;
    document.querySelector(".title-map").style.backgroundImage = `url(${mapUrl})`;
    $("title-image").src = await file("title");
    $("title-image").alt = game.titleAlt;
    await buildMap(mapUrl);
    drawCounter();
    $("reset").hidden = !foundCount();
    show("title");
    loadMusic();
  }

  $("start").onclick = () => {
    started = true;
    if (!musicReady) music.src = SILENCE;       // iPhones only allow sound that begins during a tap
    playMusic();
    $("sound").hidden = $("counter").hidden = false;
    showMap();
    mapPan.layout();
    Object.keys(game.scenes).forEach(s => file(s).catch(() => {}));
  };

  /* ---------- music ---------- */
  const SILENCE = "data:audio/wav;base64,UklGRkQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YSAAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==";
  const music = $("music");
  let playing = null;
  let musicOn = true, musicReady = false, started = false;
  // If the browser refuses to start the sound, try again on the next tap.
  const playMusic = () => {
    if (playing) return;                         // never over a video
    const p = music.play();
    if (p) p.catch(e => {
      if (e.name === "NotAllowedError") addEventListener("click", () => { if (musicOn) playMusic(); }, { once: true });
    });
  };
  async function loadMusic() {
    try {
      const url = await file("music");
      musicReady = true;
      music.src = url;
      if (started && musicOn && !document.hidden) playMusic();
    } catch { setTimeout(loadMusic, 5000); }
  }
  $("sound").onclick = () => {
    musicOn = !musicOn;
    musicOn ? playMusic() : music.pause();
    $("sound").classList.toggle("muted", !musicOn);
    $("sound").setAttribute("aria-label", musicOn ? "Turn music off" : "Turn music on");
  };
  document.addEventListener("visibilitychange", () => {
    if (!started) return;
    if (document.hidden) music.pause(); else if (musicOn) playMusic();
  });

  /* ---------- press-and-hold panning (mouse + touch) ---------- */
  function makePan(view, world, dim, scaleFor, start, onMove) {
    let x = 0, y = 0, s = 0, vx = 0, vy = 0, raf = 0, drag = null, moved = false;
    const w = () => view.clientWidth, h = () => view.clientHeight;

    function place(nx, ny) {
      x = clamp(nx, w() - dim.w * s, 0);
      y = clamp(ny, h() - dim.h * s, 0);
      world.style.transform = `translate3d(${x}px,${y}px,0)`;
    }
    const centerOn = (ix, iy) => place(w() / 2 - ix * s, h() / 2 - iy * s);

    function layout(reset) {
      if (!w() || !h()) return;
      const keep = s && !reset ? [(w0 / 2 - x) / s, (h0 / 2 - y) / s] : start(w() / scaleFor(w(), h()));
      s = scaleFor(w(), h()); w0 = w(); h0 = h();
      world.style.width = dim.w * s + "px";
      world.style.height = dim.h * s + "px";
      world.style.setProperty("--s", s);
      centerOn(...keep);
    }
    let w0 = 0, h0 = 0;

    function glide() {
      vx *= .92; vy *= .92;
      if (Math.hypot(vx, vy) < .3) return;
      place(x + vx, y + vy);
      raf = requestAnimationFrame(glide);
    }

    view.addEventListener("pointerdown", e => {
      if (drag || e.button) return;
      cancelAnimationFrame(raf);
      moved = false; vx = vy = 0;
      drag = { id: e.pointerId, px: e.clientX, py: e.clientY, x, y, lx: e.clientX, ly: e.clientY, t: e.timeStamp };
    });
    addEventListener("pointermove", e => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.px, dy = e.clientY - drag.py;
      if (!moved && Math.hypot(dx, dy) < 8) return;   // small wobble still counts as a tap
      if (!moved) { moved = true; view.classList.add("dragging"); onMove && onMove(); }
      const k = 16 / Math.max(4, e.timeStamp - drag.t);
      vx = .6 * vx + .4 * (e.clientX - drag.lx) * k;
      vy = .6 * vy + .4 * (e.clientY - drag.ly) * k;
      drag.lx = e.clientX; drag.ly = e.clientY; drag.t = e.timeStamp;
      place(drag.x + dx, drag.y + dy);
    });
    const end = e => {
      if (!drag || e.pointerId !== drag.id) return;
      const still = e.timeStamp - drag.t > 80;
      drag = null; view.classList.remove("dragging");
      vx = clamp(vx, -45, 45); vy = clamp(vy, -45, 45);
      if (moved && !still && !calm) raf = requestAnimationFrame(glide);
    };
    addEventListener("pointerup", end);
    addEventListener("pointercancel", end);
    // Letting go of a drag on top of an icon must not open it.
    view.addEventListener("click", e => {
      if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; }
    }, true);
    view.addEventListener("dragstart", e => e.preventDefault());
    view.addEventListener("scroll", () => { view.scrollLeft = view.scrollTop = 0; });
    addEventListener("resize", () => layout());
    addEventListener("keydown", e => {
      if (!view.parentElement.classList.contains("active")) return;
      const d = { ArrowLeft: [90, 0], ArrowRight: [-90, 0], ArrowUp: [0, 90], ArrowDown: [0, -90] }[e.key];
      if (d) { place(x + d[0], y + d[1]); onMove && onMove(); e.preventDefault(); }
    });
    return { layout, centerOn, view: () => ({ s, x: x + dim.w * s / 2, y: y + dim.h * s / 2 }) };
  }

  // The map is drawn bigger than the screen so there is always more to explore.
  const mapPan = makePan($("map-view"), $("map-world"), { w: IMG_W, h: IMG_H },
    (w, h) => Math.max(w * 1.35 / IMG_W, h * 1.15 / IMG_H, .62),
    visible => visible < 700 ? [1300, 440] : [1130, 440], () => $("map-hint").classList.add("gone"));

  // Wide pictures get some left/right room on any screen. Tall ones (the rooms) already have it.
  const placeDim = { w: IMG_W, h: IMG_H };
  let placeStart = [IMG_W / 2, IMG_H / 2];
  const placePan = makePan($("place-view"), $("place-world"), placeDim,
    (w, h) => Math.max(w * (placeDim.w > placeDim.h * 1.5 ? 1.2 : 1) / placeDim.w, h / placeDim.h), () => placeStart);

  /* ---------- 3. map ---------- */
  async function buildMap(mapUrl) {
    const world = $("map-world");
    world.style.backgroundImage = `url(${mapUrl})`;
    world.replaceChildren();
    const icons = await Promise.all(game.locations.map(l => file(l.icon)));
    game.locations.forEach((l, i) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "marker";
      b.setAttribute("aria-label", l.label.join(" "));
      b.style.cssText = `left:${l.x / IMG_W * 100}%;top:${l.y / IMG_H * 100}%;width:${l.width / IMG_W * 100}%;--c:${l.color}`;
      if (l.ownLabel) b.classList.add("own-label");      // the name is already part of the picture
      b.innerHTML = `<img class="icon" src="${icons[i]}" alt="" draggable="false">
        ${l.ownLabel ? "" : `<span class="label">${l.label.join("<br>")}</span>`}
        ${l.ownPin ? "" : `<svg class="pin" viewBox="0 0 34 43" aria-hidden="true"><path d="M17 41 5 25C-3 12 5 2 17 2s20 10 12 23z" fill="${l.color}" stroke="#fff" stroke-width="3"/><circle cx="17" cy="16" r="6" fill="#fff"/></svg>`}`;
      b.onclick = () => enter(l.scene, 1);
      b.onfocus = () => { if (b.matches(":focus-visible")) mapPan.centerOn(l.x, l.y - 90); };
      world.append(b);
    });
  }

  /* ---------- 4. places and rooms ---------- */
  const DIAL = `<span class="pulse"></span><span class="pulse late"></span>
    <svg viewBox="0 0 64 64"><circle class="face" cx="32" cy="32" r="22"/><circle class="ticks" cx="32" cy="32" r="26"/><circle class="core" cx="32" cy="32" r="9"/></svg>`;
  let current = null, depth = 0;

  function render(name, d) {
    const scene = game.scenes[name], img = $("place-image"), world = $("place-world");
    current = name; depth = d;
    world.querySelectorAll(".hotspot, .memory").forEach(b => b.remove());
    img.removeAttribute("src");
    img.alt = scene.alt;
    placeDim.w = scene.w; placeDim.h = scene.h;
    placeStart = scene.start || [scene.w / 2, scene.h / 2];
    $("back-label").textContent = scene.back || "Back to map";
    $("to-map").hidden = d < 2;
    show("place");
    placePan.layout(true);
    file(name).then(url => {
      if (current !== name) return;
      img.src = url;
      (scene.hotspots || []).forEach(h => {
        const [x, y, w, hh] = h.area, b = document.createElement("button");
        b.type = "button"; b.className = "hotspot"; b.title = h.label;
        b.setAttribute("aria-label", h.label);
        b.style.cssText = `left:${x / scene.w * 100}%;top:${y / scene.h * 100}%;width:${w / scene.w * 100}%;height:${hh / scene.h * 100}%`;
        b.innerHTML = `<span class="dial" style="left:${(h.dial[0] - x) / w * 100}%;top:${(h.dial[1] - y) / hh * 100}%">${DIAL}</span>`;
        b.onclick = () => enter(h.to, depth + 1);
        b.onfocus = () => { if (b.matches(":focus-visible")) placePan.centerOn(...h.dial); };
        world.append(b);
      });
      (scene.memories || []).forEach((m, i) => {
        const b = document.createElement("button");
        b.type = "button"; b.className = "memory"; b.dataset.id = m.id;
        b.classList.toggle("found", found.has(m.id));
        b.setAttribute("aria-label", "Memory " + (i + 1));
        b.style.cssText = `left:${m.at[0] / scene.w * 100}%;top:${m.at[1] / scene.h * 100}%;--wait:${-i * .7}s`;
        b.innerHTML = "<span></span>";
        b.onclick = () => {
          history.pushState({ scene: name, depth: d, memory: m.id }, "");
          openMemory(m.id);
        };
        b.onfocus = () => { if (b.matches(":focus-visible")) placePan.centerOn(...m.at); };
        world.append(b);
        file(m.id).catch(() => {});          // have the photo ready before it is tapped
      });
    }).catch(() => {});
  }
  function enter(name, d) {
    history.pushState({ scene: name, depth: d }, "");   // lets the browser's Back button step back too
    render(name, d);
  }
  $("back").onclick = () => history.back();
  $("to-map").onclick = () => history.go(-depth);
  addEventListener("popstate", e => {
    if (!started) return;
    const s = e.state;
    closeVideo();
    if (s && s.space && allFound()) {
      if (!inSpace) enterSpace(true);
      if (s.video) openVideo(s.video);
      return;
    }
    leaveSpace();
    const wasOpen = $("viewer").classList.contains("open");
    closeMemory();
    if (s && s.scene === current && (wasOpen || s.memory)) { if (s.memory) openMemory(s.memory); }
    else if (s && game.scenes[s.scene]) render(s.scene, s.depth);
    else { current = null; showMap(); }
  });

  /* ---------- 5. memories ---------- */
  const SAVE = "memories-found";
  let opened = null;
  const found = new Set((() => { try { return JSON.parse(localStorage.getItem(SAVE)) || []; } catch { return []; } })());
  const save = () => { try { localStorage.setItem(SAVE, JSON.stringify([...found])); } catch {} };
  const allMemories = () => Object.values(game.scenes).flatMap(s => s.memories || []);
  const foundCount = () => allMemories().filter(m => found.has(m.id)).length;
  const allFound = () => foundCount() === allMemories().length;
  const drawCounter = () => {
    $("counter-label").textContent = inSpace ? "Messages Watched" : "Memories Collected";
    $("counter-number").textContent = inSpace ? watchedCount() + "/" + game.space.videos.length : foundCount() + "/" + allMemories().length;
  };
  function bump() {
    const c = $("counter");
    c.classList.remove("bump"); void c.offsetWidth; c.classList.add("bump");
  }

  function openMemory(id) {
    const img = $("viewer-photo");
    opened = id;
    img.removeAttribute("src");
    $("viewer").classList.add("open");
    $("viewer-close").focus({ preventScroll: true });
    file(id).then(url => {
      if (opened !== id) return;
      img.onload = () => { if (opened === id) collect(id); };     // counts once the photo is really showing
      img.src = url;
    }).catch(() => { if (opened === id) leaveMemory(); });
  }
  function collect(id) {
    if (found.has(id)) return;
    found.add(id); save(); drawCounter();
    const dot = document.querySelector(`.memory[data-id="${id}"]`);
    if (dot) dot.classList.add("found");
    bump();
  }
  function closeMemory() {
    opened = null;
    $("viewer").classList.remove("open");
  }
  const leaveMemory = () => { if (opened) { opened = null; history.back(); } };
  $("viewer").onclick = e => { if (e.target !== $("viewer-photo")) leaveMemory(); };
  addEventListener("keydown", e => { if (e.key === "Escape") { leaveMemory(); leaveVideo(); } });

  $("reset").onclick = () => {
    if (!$("reset").classList.contains("sure")) {
      $("reset").classList.add("sure");
      $("reset").textContent = "Tap again to clear all memories";
      return;
    }
    found.clear(); save(); watched.clear(); saveWatched(); drawCounter();
    $("reset").hidden = true;
  };

  /* ---------- 6. space ---------- */
  const SEEN = "messages-watched";
  const watched = new Set((() => { try { return JSON.parse(localStorage.getItem(SEEN)) || []; } catch { return []; } })());
  const saveWatched = () => { try { localStorage.setItem(SEEN, JSON.stringify([...watched])); } catch {} };
  const watchedCount = () => game.space.videos.filter(v => watched.has(v)).length;
  const urls = {};                               // videos that are ready to play straight away
  const video = $("video");
  let inSpace = false, engine = null, engineReady = null;

  function showMap() {
    show("map");
    $("launch").hidden = !allFound();
    $("screen-map").classList.toggle("ready", allFound());
    if (allFound()) prepareSpace().catch(() => {});
  }
  const picture = name => file(name).then(url => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; }));
  function prepareSpace() {
    return engineReady || (engineReady = (async () => {
      const k = { near: "space-1", mid: "space-2", far: "space-3", earth: "space-earth", clouds: "space-clouds", map: "map" }, im = {};
      await Promise.all(Object.keys(k).map(async n => { im[n] = await picture(k[n]); }));
      engine = makeSpace($("screen-space"), { home: game.space.home, view: mapPan.view, up: 14, down: 7 });
      engine.load(im);
    })().catch(e => { engineReady = null; throw e; }));
  }
  const loadVideo = v => file(v).then(url => (urls[v] = url));
  async function loadVideos() { for (const v of game.space.videos) { try { await loadVideo(v); } catch {} } }

  $("launch").onclick = async () => {
    if ($("launch").classList.contains("busy")) return;
    $("launch").classList.add("busy"); $("launch-label").textContent = "Getting ready…";
    try {
      await prepareSpace();
      history.pushState({ space: true }, "");
      enterSpace(calm);
    } catch { $("launch-label").textContent = "Try again"; }
    $("launch").classList.remove("busy");
    if (inSpace) $("launch-label").textContent = "Launch";
  };

  async function enterSpace(instant) {
    inSpace = true;
    loadVideos();
    if (!engine) { try { await prepareSpace(); } catch { return history.back(); } if (!inSpace) return; }
    $("stars").replaceChildren();
    $("land").hidden = true; $("counter").hidden = true; $("skip").hidden = instant;
    $("space-hint").classList.add("gone");
    show("space");
    engine.fly(arrive, instant);
  }
  function arrive() {
    $("skip").hidden = true;
    placeStars();
    drawCounter(); $("counter").hidden = false;
    if (!watchedCount()) $("space-hint").classList.remove("gone");
    $("land").hidden = watchedCount() < game.space.videos.length;
  }
  function leaveSpace() {
    if (!inSpace) return;
    inSpace = false;
    if (engine) engine.stop();
    drawCounter(); $("counter").hidden = false;
  }
  $("skip").onclick = () => engine.skip();
  $("land").onclick = () => {
    $("land").hidden = true; $("counter").hidden = true;
    $("stars").replaceChildren(); $("space-hint").classList.add("gone");
    if (calm) return history.back();
    engine.land(() => history.back());
  };

  // Star spots as fractions of the screen, clear of the Earth in the middle.
  const SPOTS = {
    tall: [[.22, .13], [.78, .17], [.25, .76], [.74, .775], [.47, .215], [.1, .29], [.9, .68], [.9, .3], [.09, .67], [.5, .79], [.5, .11], [.12, .5]],
    wide: [[.14, .25], [.84, .2], [.24, .58], [.79, .56], [.11, .8], [.9, .8], [.27, .17], [.72, .15], [.05, .5], [.95, .48], [.27, .85], [.73, .85]]
  };
  function placeStars() {
    const spots = SPOTS[engine.tall() ? "tall" : "wide"];
    $("stars").replaceChildren(...game.space.videos.map((v, i) => {
      const b = document.createElement("button"), [x, y] = spots[i % spots.length];
      b.type = "button"; b.className = "star"; b.dataset.id = v;
      b.classList.toggle("found", watched.has(v));
      b.setAttribute("aria-label", "Video message " + (i + 1));
      b.style.cssText = `left:${x * 100}%;top:${y * 100}%;--wait:${-i * .63}s`;
      b.innerHTML = '<svg viewBox="-50 -50 100 100"><path d="M0-46C3-9 9-3 46 0 9 3 3 9 0 46-3 9-9 3-46 0-9-3-3-9 0-46z"/><path class="thin" d="M0-24C2-5 5-2 24 0 5 2 2 5 0 24-2 5-5 2-24 0-5-2-2-5 0-24z" transform="rotate(45)"/></svg>';
      b.onclick = () => { history.pushState({ space: true, video: v }, ""); openVideo(v); };
      return b;
    }));
  }
  addEventListener("resize", () => { if (inSpace && $("stars").children.length) placeStars(); });

  function openVideo(v) {
    playing = v;
    music.pause();
    if (engine) engine.pause(true);
    $("space-hint").classList.add("gone");
    $("theater").classList.add("open");
    const start = url => {
      if (playing !== v) return;
      $("theater").classList.add("ready");
      video.src = url;
      const p = video.play();                    // if the browser says no, the play button is right there
      if (p) p.catch(() => {});
    };
    if (urls[v]) start(urls[v]);
    else loadVideo(v).then(start).catch(() => { if (playing === v) leaveVideo(); });
  }
  function markWatched() {
    if (!playing || watched.has(playing)) return;
    watched.add(playing); saveWatched(); drawCounter(); bump();
    const s = document.querySelector(`.star[data-id="${playing}"]`);
    if (s) s.classList.add("found");
    $("land").hidden = watchedCount() < game.space.videos.length;
  }
  function closeVideo() {
    if (!playing) return;
    if (video.duration && video.currentTime > video.duration - 1.5) markWatched();
    playing = null;
    video.pause(); video.removeAttribute("src"); video.load();
    $("theater").classList.remove("open", "ready");
    if (engine) engine.pause(false);
    if (musicOn) playMusic();
  }
  const leaveVideo = () => { if (playing) history.back(); };
  video.onended = () => { const v = playing; markWatched(); setTimeout(() => { if (v && playing === v) leaveVideo(); }, 900); };
  $("theater-close").onclick = leaveVideo;

  history.replaceState(null, "");
  prepare();
})();
