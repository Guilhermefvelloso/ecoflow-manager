/* Progressive enhancement: content stays readable without JavaScript or motion. */
(() => {
  "use strict";
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let observer;
  function setup() {
    observer?.disconnect();
    const targets = document.querySelectorAll(".dash-grid > section, .op-bento > section, .report-layout > section, .array-details, .story > *, .architecture-layout > *, .insights > *");
    targets.forEach(el => el.classList.remove("reveal-pending", "reveal-in"));
    if (reduced.matches || !("IntersectionObserver" in window)) return;
    observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        entry.target.classList.remove("reveal-pending");
        entry.target.classList.add("reveal-in");
        observer.unobserve(entry.target);
      });
    }, { threshold: 0.06, rootMargin: "0px 0px -24px 0px" });
    targets.forEach((el, i) => {
      // Only conceal below-fold content. No flash or blocked initial interaction.
      if (el.getBoundingClientRect().top < innerHeight) return;
      el.style.setProperty("--reveal-delay", `${(i % 3) * 65}ms`);
      el.classList.add("reveal-pending");
      observer.observe(el);
    });
  }
  document.addEventListener("DOMContentLoaded", setup);
  reduced.addEventListener("change", setup);
  document.addEventListener("focusin", event => {
    const section = event.target.closest(".reveal-pending");
    if (section) { section.classList.remove("reveal-pending"); observer?.unobserve(section); }
  });
})();
