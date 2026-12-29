(function () {
  const container = document.getElementById("water-droplets");
  if (!container) return;

  const sizes = new Array(34, 86, 30, 96, 38, 62, 46, 70);

  const drops = [];
  const navEl = document.querySelector(".glass-nav");
  const footerEl = document.querySelector(".site-footer");
  const cardEls = Array.prototype.slice.call(
    document.querySelectorAll(".sender-layout .neu, .mobile-hero .neu"),
  );

  function getNavClearance() {
    if (!navEl) return 96;
    const rect = navEl.getBoundingClientRect();
    return (rect.bottom > 0 ? rect.bottom : 80) + 14;
  }

  function getFooterCeiling() {
    const h = window.innerHeight;
    if (!footerEl) return h - 18;
    const rect = footerEl.getBoundingClientRect();
    if (rect.top < h) {
      return Math.max(rect.top - 14, getNavClearance() + 140);
    }
    return h - 14;
  }

  function getVisibleCards() {
    const boxes = [];
    for (let i = 0; i < cardEls.length; i++) {
      const r = cardEls[i].getBoundingClientRect();
      if (
        r.width > 0 &&
        r.height > 0 &&
        r.bottom > 0 &&
        r.top < window.innerHeight
      ) {
        boxes.push(r);
      }
    }
    return boxes;
  }

  const mouse = { x: -9999, y: -9999, active: false };
  window.addEventListener(
    "mousemove",
    function (e) {
      mouse.x = e.clientX;
      mouse.y = e.clientY;
      mouse.active = true;
    },
    { passive: true },
  );
  window.addEventListener("mouseleave", function () {
    mouse.active = false;
  });

  const topSafe = getNavClearance();
  const botSafe = getFooterCeiling();
  const wInit = window.innerWidth;
  const cardsInit = getVisibleCards();

  // Helper to check if a point is too deep inside a card or too close to another droplet
  function isValidSpawn(x, y, r) {
    for (let c = 0; c < cardsInit.length; c++) {
      const box = cardsInit[c];
      const allowedOverlap = r * 0.65;
      if (
        x > box.left + allowedOverlap &&
        x < box.right - allowedOverlap &&
        y > box.top + allowedOverlap &&
        y < box.bottom - allowedOverlap
      ) {
        return false;
      }
    }
    for (let j = 0; j < drops.length; j++) {
      const d = drops[j];
      if (Math.hypot(x - d.x, y - d.y) < r + d.r + 48) {
        return false;
      }
    }
    return true;
  }

  // Randomly & evenly scatter droplets across the full screen without initial clumping
  sizes.forEach(function (size) {
    const el = document.createElement("span");
    el.className = "liquid-droplet";
    el.style.width = size + "px";
    el.style.height = size + "px";
    el.style.setProperty(
      "--morph-dur",
      (5.5 + Math.random() * 4.5).toFixed(1) + "s",
    );
    el.style.setProperty(
      "--morph-delay",
      (-Math.random() * 8).toFixed(1) + "s",
    );
    container.appendChild(el);

    const r = size * 0.5;
    let x = r + 16 + Math.random() * Math.max(wInit - size - 32, 60);
    let y =
      topSafe + r + Math.random() * Math.max(botSafe - topSafe - size, 80);

    // Try up to 60 random spots across the entire screen so they start evenly spaced & not buried
    for (let attempt = 0; attempt < 60; attempt++) {
      const candX = r + 16 + Math.random() * Math.max(wInit - size - 32, 60);
      const candY =
        topSafe + r + Math.random() * Math.max(botSafe - topSafe - size, 80);
      if (isValidSpawn(candX, candY, r)) {
        x = candX;
        y = candY;
        break;
      }
    }

    const angle = Math.random() * Math.PI * 2;
    const speed = 0.12 + Math.random() * 0.12;

    // Position immediately before first frame so there is zero jump/deflection on load
    el.style.transform =
      "translate3d(" +
      (x - r).toFixed(1) +
      "px," +
      (y - r).toFixed(1) +
      "px,0)";

    drops.push({
      el: el,
      r: r,
      x: x,
      y: y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      phase: Math.random() * Math.PI * 2,
    });
  });

  function animate(t) {
    const w = window.innerWidth;
    const navFloor = getNavClearance();
    const footerCeil = getFooterCeiling();
    const cards = getVisibleCards();
    const time = t * 0.0005;

    for (let i = 0; i < drops.length; i++) {
      const a = drops[i];

      // Gentle organic current drift
      a.vx += Math.cos(time + a.phase) * 0.0016;
      a.vy += Math.sin(time * 0.9 + a.phase) * 0.0016;

      // Allow droplets to go partially under cards (up to 70% of radius), gently nudge out if deeper
      for (let c = 0; c < cards.length; c++) {
        const box = cards[c];
        const allowedOverlap = a.r * 0.7;
        const innerL = box.left + allowedOverlap;
        const innerR = box.right - allowedOverlap;
        const innerT = box.top + allowedOverlap;
        const innerB = box.bottom - allowedOverlap;

        if (a.x > innerL && a.x < innerR && a.y > innerT && a.y < innerB) {
          const dLeft = a.x - innerL;
          const dRight = innerR - a.x;
          const dTop = a.y - innerT;
          const dBot = innerB - a.y;
          const minPen = Math.min(dLeft, dRight, dTop, dBot);

          if (minPen === dLeft) a.vx -= 0.025;
          else if (minPen === dRight) a.vx += 0.025;
          else if (minPen === dTop) a.vy -= 0.025;
          else a.vy += 0.025;
        }
      }

      // Keep droplets below the navbar
      const minTopY = navFloor + a.r;
      if (a.y < minTopY) {
        a.vy += Math.min((minTopY - a.y) * 0.006, 0.12);
      }

      // Keep droplets above the footer
      const maxBotY = footerCeil - a.r;
      if (a.y > maxBotY) {
        a.vy -= Math.min((a.y - maxBotY) * 0.007, 0.14);
      }

      // Keep within left & right viewport borders
      const minLeftX = a.r + 8;
      const maxRightX = w - a.r - 8;
      if (a.x < minLeftX) a.vx += Math.min((minLeftX - a.x) * 0.007, 0.12);
      else if (a.x > maxRightX)
        a.vx -= Math.min((a.x - maxRightX) * 0.007, 0.12);

      // Fast mouse cursor repulsion
      if (mouse.active) {
        const mdx = a.x - mouse.x;
        const mdy = a.y - mouse.y;
        const mDist = Math.hypot(mdx, mdy) || 1;
        const cursorRadius = a.r + 165;

        if (mDist < cursorRadius) {
          const ratio = (cursorRadius - mDist) / cursorRadius;
          const push = ratio * ratio * 0.28;
          a.vx += (mdx / mDist) * push;
          a.vy += (mdy / mDist) * push;
        }
      }

      // Droplet-to-droplet spacing repulsion
      for (let j = i + 1; j < drops.length; j++) {
        const b = drops[j];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const dist = Math.hypot(dx, dy) || 1;
        const minGap = a.r + b.r + 44;

        if (dist < minGap) {
          const force = ((minGap - dist) / minGap) * 0.036;
          const nx = dx / dist;
          const ny = dy / dist;
          a.vx += nx * force;
          a.vy += ny * force;
          b.vx -= nx * force;
          b.vy -= ny * force;
        }
      }

      // Speed cap & fluid drag
      const maxSpeed = 1.8;
      const spd = Math.hypot(a.vx, a.vy);
      if (spd > maxSpeed) {
        a.vx = (a.vx / spd) * maxSpeed;
        a.vy = (a.vy / spd) * maxSpeed;
      }
      a.vx *= 0.978;
      a.vy *= 0.978;

      a.x += a.vx;
      a.y += a.vy;

      const stretch = 1 + Math.min(spd * 0.06, 0.09);
      const squash = 1 / stretch;
      a.el.style.transform =
        "translate3d(" +
        (a.x - a.r).toFixed(1) +
        "px," +
        (a.y - a.r).toFixed(1) +
        "px,0) " +
        "scale(" +
        stretch.toFixed(3) +
        "," +
        squash.toFixed(3) +
        ")";
    }

    requestAnimationFrame(animate);
  }

  requestAnimationFrame(animate);
})();
