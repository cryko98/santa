(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const MAX_GENERATIONS = 3;

  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };

  /* ---------- toast ---------- */
  const toastEl = $('#toast');
  let toastTimer;
  function toast(text) {
    toastEl.textContent = text;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1800);
  }

  /* ---------- copy CA ---------- */
  document.querySelectorAll('[data-copy]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const text = btn.dataset.copy;
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        const ta = document.createElement('textarea');
        ta.value = text; document.body.appendChild(ta); ta.select();
        try { document.execCommand('copy'); } catch {}
        ta.remove();
      }
      const old = btn.textContent;
      btn.textContent = 'Copied!';
      toast('Contract address copied');
      setTimeout(() => (btn.textContent = old), 1400);
    });
  });

  /* ---------- snow ---------- */
  const canvas = $('#snow');
  const ctx = canvas.getContext('2d');
  let flakes = [], W = 0, H = 0, dpr = 1;
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = W * dpr; canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const count = Math.round(Math.min(140, W * H / 11000));
    flakes = Array.from({ length: count }, () => newFlake(true));
  }
  function newFlake(anywhere) {
    const z = Math.random();
    return {
      x: Math.random() * W,
      y: anywhere ? Math.random() * H : -10,
      s: 1.5 + z * 3.5,
      vy: .35 + z * 1.1,
      vx: (Math.random() - .5) * .3,
      a: Math.random() * Math.PI * 2,
      o: .35 + z * .6,
    };
  }
  function tick() {
    ctx.clearRect(0, 0, W, H);
    for (const f of flakes) {
      f.a += .01;
      f.x += f.vx + Math.sin(f.a) * .3;
      f.y += f.vy;
      if (f.y > H + 10) Object.assign(f, newFlake(false));
      // low-poly flake: a little diamond
      ctx.fillStyle = `rgba(246,242,233,${f.o})`;
      ctx.beginPath();
      ctx.moveTo(f.x, f.y - f.s);
      ctx.lineTo(f.x + f.s * .8, f.y);
      ctx.lineTo(f.x, f.y + f.s);
      ctx.lineTo(f.x - f.s * .8, f.y);
      ctx.closePath();
      ctx.fill();
    }
    requestAnimationFrame(tick);
  }
  if (!reduceMotion) {
    resize();
    window.addEventListener('resize', resize);
    requestAnimationFrame(tick);
  }

  /* ---------- drop hats in the square ---------- */
  const scene = $('#scene');
  const sceneHats = $('#sceneHats');
  const hatCountEl = $('#hatCount');
  let hatCount = store.get('santa-hat-count', 0);
  hatCountEl.textContent = hatCount.toLocaleString();

  function dropHat(xPct, yPct) {
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    const use = document.createElementNS(svgNS, 'use');
    use.setAttribute('href', '#hat');
    svg.appendChild(use);
    svg.style.left = xPct + '%';
    svg.style.top = yPct + '%';
    svg.style.setProperty('--r0', (Math.random() * 80 - 40) + 'deg');
    svg.style.setProperty('--r1', (Math.random() * 30 - 15) + 'deg');
    svg.style.setProperty('--d', (1 + Math.random() * .6) + 's');
    sceneHats.appendChild(svg);
    while (sceneHats.children.length > 60) sceneHats.firstElementChild.remove();
    hatCount++;
    hatCountEl.textContent = hatCount.toLocaleString();
    store.set('santa-hat-count', hatCount);
  }

  scene.addEventListener('click', e => {
    if (e.target.closest('.scene-hint')) return;
    const r = scene.getBoundingClientRect();
    dropHat(((e.clientX - r.left) / r.width) * 100, ((e.clientY - r.top) / r.height) * 100);
  });
  $('#dropHats').addEventListener('click', () => {
    for (let i = 0; i < 12; i++) {
      setTimeout(() => dropHat(5 + Math.random() * 90, 35 + Math.random() * 55), i * 90);
    }
  });

  /* ---------- quest log ---------- */
  const questBtns = [...document.querySelectorAll('#quest button')];
  const questState = store.get('santa-quest', []);
  const reward = $('#questReward');
  function syncQuest() {
    const done = questBtns.every(b => b.getAttribute('aria-pressed') === 'true');
    reward.textContent = done ? 'Quest complete! Merry Christmas, hat-wearer.' : 'Reward: a warm feeling, and a very good hat.';
    reward.classList.toggle('done', done);
  }
  questBtns.forEach((b, i) => {
    if (questState[i]) b.setAttribute('aria-pressed', 'true');
    b.addEventListener('click', () => {
      const on = b.getAttribute('aria-pressed') !== 'true';
      b.setAttribute('aria-pressed', String(on));
      store.set('santa-quest', questBtns.map(x => x.getAttribute('aria-pressed') === 'true'));
      syncQuest();
    });
  });
  syncQuest();

  /* ---------- PFP generator ---------- */
  const drop = $('#drop'), fileInput = $('#file'), pick = $('#pick');
  const dropEmpty = $('#dropEmpty'), preview = $('#preview');
  const resultEmpty = $('#resultEmpty'), compare = $('#compare'), working = $('#working'), workingText = $('#workingText');
  const afterImg = $('#afterImg'), beforeImg = $('#beforeImg'), beforeWrap = $('#beforeWrap'), range = $('#compareRange');
  const genBtn = $('#generate'), dlBtn = $('#download'), resetBtn = $('#reset'), msg = $('#msg');

  let imageData = null;  // data URL, resized
  let busy = false;
  let remaining = MAX_GENERATIONS - store.get('santa-gens-used', 0);

  function setMsg(text, isErr) {
    msg.textContent = text || '';
    msg.classList.toggle('err', !!isErr);
  }
  function updateQuota() {
    remaining = Math.max(0, Math.min(MAX_GENERATIONS, remaining));
    if (remaining <= 0) {
      genBtn.disabled = true;
      genBtn.textContent = 'No hats left';
    } else {
      genBtn.disabled = !imageData || busy;
      genBtn.textContent = `Put a hat on it (${remaining}/${MAX_GENERATIONS} left)`;
    }
  }

  // Ask the server how many generations this visitor has left.
  fetch('/api/santa-hat', { method: 'GET', credentials: 'same-origin' })
    .then(r => r.ok ? r.json() : null)
    .then(d => {
      if (d && typeof d.remaining === 'number') {
        remaining = d.remaining;
        store.set('santa-gens-used', MAX_GENERATIONS - d.remaining);
        updateQuota();
      }
    })
    .catch(() => {});
  updateQuota();

  pick.addEventListener('click', e => { e.stopPropagation(); fileInput.click(); });
  drop.addEventListener('click', () => { if (!busy) fileInput.click(); });
  fileInput.addEventListener('change', () => { if (fileInput.files[0]) loadFile(fileInput.files[0]); });
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('is-over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('is-over'); }));
  drop.addEventListener('drop', e => {
    const f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) loadFile(f);
  });

  function loadFile(file) {
    if (!/^image\/(png|jpe?g|webp)$/.test(file.type)) {
      setMsg('That file type won\'t fit under a hat. Use PNG, JPG or WEBP.', true);
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setMsg('That image is over 15 MB. Try a smaller one.', true);
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      // Square-crop from the centre and scale to 1000px. fal bills per megapixel and rounds up,
      // so staying at exactly 1 MP (not 1024² = 1.05 MP) keeps each image in the cheapest bracket.
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const out = Math.min(1000, side);
      const c = document.createElement('canvas');
      c.width = c.height = out;
      const cx = c.getContext('2d');
      cx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, out, out);
      imageData = c.toDataURL('image/jpeg', 0.9);
      URL.revokeObjectURL(url);
      preview.src = imageData;
      preview.hidden = false;
      dropEmpty.hidden = true;
      compare.hidden = true;
      resultEmpty.hidden = false;
      dlBtn.hidden = true;
      resetBtn.hidden = false;
      setMsg(remaining > 0 ? 'Looking good. Hit the button.' : '');
      updateQuota();
    };
    img.onerror = () => { setMsg('Couldn\'t read that image.', true); URL.revokeObjectURL(url); };
    img.src = url;
  }

  const lines = ['Knitting your hat...', 'Fluffing the pompom...', 'Measuring your head...', 'Checking it twice...', 'Adding the white trim...'];
  let lineTimer;

  genBtn.addEventListener('click', async () => {
    if (!imageData || busy || remaining <= 0) return;
    busy = true;
    updateQuota();
    setMsg('');
    working.hidden = false;
    resultEmpty.hidden = true;
    let li = 0;
    workingText.textContent = lines[0];
    lineTimer = setInterval(() => { li = (li + 1) % lines.length; workingText.textContent = lines[li]; }, 2200);

    try {
      const res = await fetch('/api/santa-hat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ image: imageData }),
      });
      const data = await res.json().catch(() => ({}));
      if (typeof data.remaining === 'number') {
        remaining = data.remaining;
        store.set('santa-gens-used', MAX_GENERATIONS - data.remaining);
      }
      if (!res.ok || !data.url) throw new Error(data.error || 'The hat machine jammed. Try again in a moment.');

      await new Promise((resolve, reject) => {
        afterImg.onload = resolve;
        afterImg.onerror = () => reject(new Error('Could not load the finished image.'));
        afterImg.src = data.url;
      });
      beforeImg.src = imageData;
      range.value = 0;
      beforeWrap.style.setProperty('--pos', '0%');
      compare.hidden = false;
      dlBtn.href = data.url;
      dlBtn.hidden = false;
      setMsg(remaining > 0
        ? `Hat on. Drag across the image to compare. ${remaining} generation${remaining === 1 ? '' : 's'} left.`
        : 'Hat on. That was your last one, wear it well.');
      if (!reduceMotion) for (let i = 0; i < 6; i++) setTimeout(() => dropHat(5 + Math.random() * 90, 40 + Math.random() * 50), i * 120);
    } catch (err) {
      resultEmpty.hidden = false;
      setMsg(err.message, true);
    } finally {
      clearInterval(lineTimer);
      working.hidden = true;
      busy = false;
      updateQuota();
    }
  });

  range.addEventListener('input', () => beforeWrap.style.setProperty('--pos', range.value + '%'));

  dlBtn.addEventListener('click', async e => {
    // Fetch as a blob so the browser saves the file instead of opening it.
    e.preventDefault();
    try {
      const r = await fetch(dlBtn.href);
      const blob = await r.blob();
      const a = document.createElement('a');
      const ext = (blob.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
      a.href = URL.createObjectURL(blob);
      a.download = `santa-hat-pfp.${ext}`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } catch {
      window.open(dlBtn.href, '_blank', 'noopener');
    }
  });

  resetBtn.addEventListener('click', () => {
    imageData = null;
    fileInput.value = '';
    preview.hidden = true; preview.removeAttribute('src');
    dropEmpty.hidden = false;
    compare.hidden = true;
    resultEmpty.hidden = false;
    dlBtn.hidden = true;
    resetBtn.hidden = true;
    setMsg('');
    updateQuota();
  });
})();
