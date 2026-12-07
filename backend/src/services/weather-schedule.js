const { bounds, HOUR } = require("./solar");

const MINUTE = 60000;
const calendars = new Map();

function calendar(zone, now) {
  const { today, first } = bounds(zone, now);
  const key = zone + "/" + today;
  if (calendars.has(key)) return calendars.get(key);
  const datePlus = offset => new Date(Date.parse(today + "T00:00:00Z") + offset * 24 * HOUR).toISOString().slice(0, 10);
  const midnight = first(today);
  const firstTomorrow = first(datePlus(1));
  const clock = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hourCycle: "h23", hour: "2-digit", minute: "2-digit" });
  const slots = { climate: [], forecast: [], history: [] };
  const hours = new Set();
  // Inclui o dia anterior e o próximo. Horários civis repetidos de seis
  // horas rodam uma vez; as observações seguem a cada quarto de hora real.
  for (let t = first(datePlus(-1)), end = first(datePlus(2)); t < end; t += MINUTE) {
    const time = clock.format(t);
    if (time.slice(3) % 15 === 0) slots.climate.push(t);
    const date = t < midnight ? -1 : t < firstTomorrow ? 0 : 1;
    const name = date + "/" + time;
    if (/^(00|06|12|18):00$/.test(time) && !hours.has(name)) {
      hours.add(name);
      slots.forecast.push(t);
    }
  }
  slots.history = [first(datePlus(-1)), midnight, firstTomorrow];
  // Em fusos que pulam a meia-noite, a primeira hora civil disponível
  // também dispara a previsão e o cálculo solar daquele novo dia.
  slots.forecast = [...new Set([...slots.forecast, ...slots.history])].sort((a, b) => a - b);
  slots.solar = slots.forecast;
  if (calendars.size >= 16) calendars.delete(calendars.keys().next().value);
  const result = { today, midnight, slots };
  calendars.set(key, result);
  return result;
}

function weatherSchedule(zone, now) {
  const { today, midnight, slots } = calendar(zone, now);
  return { today, midnight, jobs: Object.fromEntries(Object.entries(slots).map(([job, times]) => {
    const index = times.findIndex(time => time > now);
    return [job, { slot: times[index - 1], next: times[index] }];
  })) };
}

module.exports = { weatherSchedule };
