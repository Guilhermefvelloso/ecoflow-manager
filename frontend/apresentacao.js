(() => {
  const film = document.querySelector(".film");
  const stage = film.querySelector(".stage");
  const layers = [...film.querySelectorAll("[data-layer]")];
  const controls = [...film.querySelectorAll("[data-step]")];
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const names = ["Estrutura do módulo", "Encaixe das camadas", "Incidência solar"];
  const descriptions = ["Seis camadas. Uma transformação: luz em energia.", "Proteção, isolamento e células solares se encontram.", "O módulo está pronto. Acompanhe o potencial da sua instalação."];
  const clamp = n => Math.max(0, Math.min(1, n));
  let frame = 0, current = -1, activeStep = -1, staticStep = 2, lastFrame = 0;
  function draw(now = performance.now()) {
    frame = 0;
    const span = film.offsetHeight - stage.offsetHeight;
    const target = reduce.matches ? [0, .55, 1][staticStep] : span <= 0 ? 1 : clamp(-film.getBoundingClientRect().top / span);
    // Interpolate only while catching up with scroll; no perpetual animation loop.
    const elapsed = Math.min(40, Math.max(1, now - lastFrame));
    lastFrame = now;
    current = current < 0 || reduce.matches || Math.abs(target - current) < .0008
      ? target : current + (target - current) * (1 - Math.exp(-elapsed / 85));
    film.style.setProperty("--p", current.toFixed(4));
    layers.forEach((layer, index) => {
      const t = clamp((current - .08 - index * .055) / .48);
      layer.style.setProperty("--assembly", (t * t * (3 - 2 * t)).toFixed(4));
    });
    const step = current < .18 ? 0 : current < .86 ? 1 : 2;
    if (step !== activeStep) {
      activeStep = step;
      document.getElementById("frame-count").textContent = "0" + (step + 1) + " / 03";
      document.getElementById("frame-name").textContent = names[step];
      document.getElementById("scene-description").textContent = descriptions[step];
      controls.forEach((button, i) => button.setAttribute("aria-pressed", String(i === step)));
    }
    if (current !== target && !document.hidden) frame = requestAnimationFrame(draw);
  }
  function schedule() { if (!frame) frame = requestAnimationFrame(draw); }
  controls.forEach(button => button.addEventListener("click", () => {
    staticStep = Number(button.dataset.step);
    if (reduce.matches) { schedule(); return; }
    const start = scrollY + film.getBoundingClientRect().top;
    const span = film.offsetHeight - stage.offsetHeight;
    window.scrollTo({top:start + [0,.55,1][staticStep] * span, behavior:"smooth"});
  }));
  addEventListener("scroll", schedule, {passive:true});
  addEventListener("resize", schedule);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { cancelAnimationFrame(frame); frame = 0; }
    else schedule();
  });
  reduce.addEventListener("change", () => { current = -1; schedule(); });
  draw();
})();
