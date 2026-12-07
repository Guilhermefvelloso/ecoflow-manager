(() => {
  const film = document.querySelector(".film");
  const controls = [...film.querySelectorAll("[data-step]")];
  const descriptions = [
    "As células de silício convertem parte da luz recebida em corrente elétrica contínua.",
    "O vidro, o encapsulante e o isolamento protegem as células, e a moldura sustenta o conjunto.",
    "Os módulos produzem corrente contínua. O inversor converte essa corrente para uso em equipamentos e na rede.",
  ];
  const stages = [0, .6, 1];
  function select(step) {
    film.style.setProperty("--p", String(stages[step]));
    document.getElementById("scene-description").textContent = descriptions[step];
    controls.forEach((button, index) => button.setAttribute("aria-pressed", String(index === step)));
  }
  controls.forEach((button, index) => button.addEventListener("click", () => select(index)));
})();
