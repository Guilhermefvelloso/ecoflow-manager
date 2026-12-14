// Mesmo modelo instantâneo para a prévia da aba e para a simulação global.
// Não acessa o monitor, o banco, o relógio nem o provedor meteorológico.
function simulationReading(installedPowerW, scenario, time) {
  const hour = Number(time.slice(0, 2)) + Number(time.slice(3)) / 60;
  const curve = hour > 6 && hour < 18 ? Math.sin(((hour - 6) / 12) * Math.PI) : 0;
  const factor = scenario === "nublado" ? 0.25 : scenario === "falha_painel" ? 0.1 : 1;
  const powerW = Math.round(Math.min(150000, installedPowerW * curve * factor));
  return { voltageV: 220, currentA: Math.min(100, powerW / 220), powerW, temperatureC: 30 + curve * 20 * factor };
}

module.exports = { simulationReading };
