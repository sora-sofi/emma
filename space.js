/* The flight from the map up into space and back. Everything is drawn live, so it
   fills any screen shape: wide on a computer, tall on a phone. */
window.makeSpace = function (stage, cfg) {
  const R = 6371, RAD = Math.PI / 180, { sin, cos, exp, log, min, max, PI } = Math;
  const clamp01 = v => min(1, max(0, v)), smooth = v => { v = clamp01(v); return v * v * (3 - 2 * v); }, mix = (a, b, t) => a + (b - a) * t;
  const layer = id => stage.querySelector(id);
  const sky = layer("#sky"), globe = layer("#globe"), flat = layer("#flat");
  const sc = sky.getContext("2d"), fc = flat.getContext("2d");
  const gl = globe.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false });
  let img = null, W = 0, H = 0, D = 1, u = 0, dir = 0, last = 0, raf = 0, done = null, lonOff = 0, lon0 = 0, t0 = 0, paused = false;
  let uni = null;

  /* ---------- globe ---------- */
  function setupGlobe() {
    if (!gl) return;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, `#version 300 es
      void main(){ vec2 v=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.); gl_Position=vec4(v,0.,1.); }`));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, `#version 300 es
      precision highp float;
      uniform vec2 c; uniform float rad,lat,lon,lit,lod,drift; uniform sampler2D earth,clouds; out vec4 o;
      void main(){
        vec2 p=(gl_FragCoord.xy-c)/rad; float r=length(p); vec3 L=normalize(vec3(-.45,.38,.8));
        float side=.55+.45*dot(p/max(r,.001),normalize(L.xy));
        if(r>1.){ float g=exp(-(r-1.)*11.)*.62*side*lit; g*=smoothstep(1.5,1.2,r); o=vec4(vec3(.32,.6,1.)*g,g*.9); return; }
        float z=sqrt(max(0.,1.-r*r));
        float sy=p.y*cos(lat)+z*sin(lat), cz=z*cos(lat)-p.y*sin(lat);
        float la=asin(clamp(sy,-1.,1.)), lo=lon+atan(p.x,cz);
        vec2 uv=vec2(lo/6.2831853+.5,.5-la/3.14159265);
        vec3 col=textureLod(earth,uv,lod).rgb;
        float cl=textureLod(clouds,uv+vec2(drift,0.),max(0.,lod-1.)).r*lit;
        float shade=textureLod(clouds,uv+vec2(drift+.003,.003),max(0.,lod-1.)).r*lit;
        col*=1.-.3*shade; col=mix(col,vec3(.97,.985,1.),cl*.92);
        float d=dot(vec3(p,z),L); float li=mix(1.,clamp(.1+1.18*smoothstep(-.35,1.,d),0.,1.12),lit);
        col*=li; col=mix(col,vec3(.36,.64,1.),pow(1.-z,2.6)*.75*lit*side);
        float a=smoothstep(1.,1.-1.6/rad,r);
        o=vec4(col,1.); o=mix(vec4(vec3(.32,.6,1.)*.62*side*lit,.56*side*lit),o,a);
      }`));
    gl.linkProgram(p); gl.useProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return;
    const tex = (unit, im) => {
      gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im); gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    };
    tex(0, img.earth); tex(1, img.clouds);
    uni = {}; ["c", "rad", "lat", "lon", "lit", "lod", "drift", "earth", "clouds"].forEach(n => { uni[n] = gl.getUniformLocation(p, n); });
    gl.uniform1i(uni.earth, 0); gl.uniform1i(uni.clouds, 1);
  }
  function drawGlobe(cx, cy, rad, lat, lon, lit, t) {
    if (!uni) {                                   // very old devices: a still Earth instead of a turning one
      globe.width = globe.width; return;
    }
    gl.viewport(0, 0, globe.width, globe.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(uni.c, cx * D, (H - cy) * D); gl.uniform1f(uni.rad, rad * D);
    gl.uniform1f(uni.lat, lat); gl.uniform1f(uni.lon, lon); gl.uniform1f(uni.lit, lit);
    gl.uniform1f(uni.lod, max(0, Math.log2(4096 / (2 * PI * rad * D)))); gl.uniform1f(uni.drift, t * .0012);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /* ---------- small drawn things ---------- */
  let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const stars = Array.from({ length: 300 }, () => ({ x: rnd(), y: rnd(), r: rnd() < .12 ? 2 : rnd() < .5 ? 1.3 : .9, p: rnd() * 7, s: .6 + rnd() * 2, a: .35 + rnd() * .65, warm: rnd() < .25 }));
  function puff() {                                // pixel-art cloud
    const c = document.createElement("canvas"), g = c.getContext("2d"); c.width = 44; c.height = 20;
    const b = Array.from({ length: 7 }, (_, i) => ({ x: 7 + i * 5 + rnd() * 2, r: 3.2 + sin((i + .5) / 7 * PI) * (4 + rnd() * 3) }));
    for (let y = 0; y < 20; y++) for (let x = 0; x < 44; x++) {
      const k = b.reduce((m, o) => max(m, o.r - Math.hypot(x - o.x, (y - 15) * 1.15)), -9);
      if (k > 0 && y < 17) { g.fillStyle = y > 14 ? "#9fc3e6" : y > 12 ? "#cfe3f5" : k < 1.3 && y > 9 ? "#dcebf8" : "#fff"; g.fillRect(x, y, 1, 1); }
    }
    return c;
  }
  const puffs = Array.from({ length: 5 }, puff);
  const clouds = Array.from({ length: 30 }, (_, i) => { const s = 1.1 * 1.25 ** i, a = rnd() * 2 * PI, d = s * (1.2 + rnd() * 2.6); return { s, x: cos(a) * d, y: sin(a) * d * .9, c: puffs[i % 5], v: .03 + rnd() * .04 }; });

  /* ---------- one frame ---------- */
  function size() {
    W = stage.clientWidth; H = stage.clientHeight; D = min(2, window.devicePixelRatio || 1);
    [sky, globe, flat].forEach(c => { c.width = Math.round(W * D); c.height = Math.round(H * D); });
  }
  const tall = () => W / H <= 1.25;
  const finalRadius = () => tall() ? min(.4 * W, .205 * H) : min(.38 * H, .21 * W);

  function draw(now, dt) {
    const v = cfg.view(), p0 = v.s * 1774 / 16, p1 = finalRadius() / R;      // pixels per km at each end
    const e = .5 - .5 * cos(PI * u), ppk = exp(mix(log(p0), log(p1), e)), span = max(W, H) / ppk;
    const q = clamp01(log(span / 4300) / log(max(W, H) / p1 / 4300)), fa = 1 - smooth((span - 2600) / 1700);
    if (dir < 0) lonOff = lon0 * smooth(q); else lonOff -= dt * 9 * RAD * q;
    const hold = 1 - smooth(e / .3), cx = W / 2 + (v.x - W / 2) * hold * ppk / p0, cy = mix(H / 2, H * .48, q) + (v.y - H / 2) * hold * ppk / p0;
    const t = now / 1000;

    if (span > 5000) {
      sc.setTransform(D, 0, 0, D, 0, 0);
      const bg = sc.createRadialGradient(W / 2, H * .48, 0, W / 2, H * .48, max(W, H) * .75);
      bg.addColorStop(0, "#0b1233"); bg.addColorStop(1, "#03040f"); sc.fillStyle = bg; sc.fillRect(0, 0, W, H);
      for (const s of stars) {
        sc.globalAlpha = s.a * (.65 + .35 * sin(t * s.s + s.p)); sc.fillStyle = s.warm ? "#ffe9b8" : "#fff";
        sc.fillRect(s.x * W, s.y * H, s.r, s.r);
      }
      sc.globalAlpha = 1;
    }
    if (fa < 1) drawGlobe(cx, cy, R * ppk, mix(cfg.home[0], 16, smooth(q)) * RAD, cfg.home[1] * RAD + lonOff, smooth(q * 2.2), t);
    globe.style.visibility = fa < 1 ? "visible" : "hidden";
    flat.style.opacity = fa;
    if (fa > 0) {
      fc.setTransform(D, 0, 0, D, 0, 0); fc.clearRect(0, 0, W, H);
      const put = (im, kw, kh) => { const w = kw * ppk, h = kh * ppk; if (w > 6) fc.drawImage(im, cx - w / 2, cy - h / 2, w, h); };
      if (span > 560) put(img.far, 5200, 5200);
      if (span > 56) put(img.mid, 800, 800);
      // each closer picture melts into the next one as it gets small
      fc.globalAlpha = smooth((96 * ppk / max(W, H) - .32) / .45); if (fc.globalAlpha > 0) put(img.near, 96, 96);
      const block = 1 - smooth((span - 34) / 22);
      if (block > 0) {                            // sharp, mirrored city blocks around the real map
        const k = 16 / 1774, tw = 1160 * k * ppk, th = 770 * k * ppk, x0 = cx + (-8 + 340 * k) * ppk, y0 = cy + (-4 + 60 * k) * ppk;
        fc.save(); fc.globalAlpha = block; fc.beginPath(); fc.rect(cx - 7.6 * ppk, 0, W * 9, H); fc.clip();
        for (let j = Math.floor(-y0 / th); y0 + j * th < H; j++) for (let i = max(-1, Math.floor(-x0 / tw)); x0 + i * tw < W; i++) {
          const fx = i & 1, fy = j & 1;
          fc.save(); fc.translate(x0 + (i + fx) * tw, y0 + (j + fy) * th); fc.scale(fx ? -1 : 1, fy ? -1 : 1);
          fc.drawImage(img.map, 340, 60, 1160, 770, 0, 0, tw + .5, th + .5); fc.restore();
        }
        fc.restore();
      }
      fc.globalAlpha = smooth((min(16 * ppk / W, 8 * ppk / H) - .14) / .3); if (fc.globalAlpha > 0) put(img.city, 16, 8);
      fc.globalAlpha = 1;
      fc.imageSmoothingEnabled = false;
      for (const c of clouds) {
        const px = c.s * ppk, a = clamp01((px - 16) / 30) * clamp01((min(W, H) * .8 - px) / 90) * smooth(e / .05) * .95;
        if (a <= 0) continue;
        fc.globalAlpha = a; const x = cx + (c.x + t % 600 * c.s * c.v) * ppk; fc.drawImage(c.c, x - px / 2, cy + c.y * ppk - px * .23, px, px * .46);
      }
      fc.globalAlpha = 1; fc.imageSmoothingEnabled = true;
    }
  }
  function tick(now) {
    raf = requestAnimationFrame(tick);
    const dt = min(.05, (now - last) / 1000); last = now;
    if (paused) return;
    if (dir) {
      u = clamp01(u + dir * dt / (dir > 0 ? cfg.up : cfg.down));
      if (u === (dir > 0 ? 1 : 0)) { dir = 0; const f = done; done = null; draw(now, dt); f && f(); return; }
    }
    draw(now, dt);
  }

  addEventListener("resize", () => { if (raf) size(); });
  return {
    tall: () => stage.clientWidth / stage.clientHeight <= 1.25,
    load(images) {
      img = images;
      const c = document.createElement("canvas"), g = c.getContext("2d"), m = images.map; c.width = m.naturalWidth; c.height = m.naturalHeight;
      g.drawImage(m, 0, 0); g.globalCompositeOperation = "destination-in";      // soften the edge of the city
      [[c.width, 0, .07], [0, c.height, .1]].forEach(([x, y, f]) => { const k = g.createLinearGradient(0, 0, x, y); k.addColorStop(0, "transparent"); k.addColorStop(f, "#000"); k.addColorStop(1 - f, "#000"); k.addColorStop(1, "transparent"); g.fillStyle = k; g.fillRect(0, 0, c.width, c.height); });
      img.city = c; setupGlobe();
    },
    fly(onDone, instant) { size(); lonOff = 0; u = instant ? .9999 : 0; dir = 1; done = onDone; paused = false; last = performance.now(); cancelAnimationFrame(raf); raf = requestAnimationFrame(tick); },
    skip() { if (dir > 0) u = .9999; },
    land(onDone) { lon0 = Math.atan2(sin(lonOff), cos(lonOff)); dir = -1; done = onDone; },
    pause(on) { paused = on; },
    stop() { cancelAnimationFrame(raf); raf = 0; dir = 0; done = null; }
  };
};
