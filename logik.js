// Astrokoll: gemensam logik för appen (index.html) och notiserna (koll.js).
// Väderdata: Open-Meteo.com (CC BY 4.0)

// ---------------- Inställningar ----------------
// Flikarna i appen. Notiserna gäller den första platsen.
// Hemma är bara ungefärlig här, eftersom repot är publikt. Den exakta platsen ligger i
// hemligheten HEM_POS (notiserna) och sparad i webbläsaren (appen, via länken #hem=lat,lon).
export const PLATSER = [
  { id: "hemma", namn: "Hemma", lat: 58.26, lon: 12.95 },
  { id: "lindvallen", namn: "Lindvallen", lat: 61.16, lon: 13.19 },
];
export const INST = {
  start: 17, slut: 1,       // vilka timmar du kan tänka dig att vara ute
  solMax: -12,              // solens höjd i grader när det räknas som mörkt (-18 = helt mörkt)
  molnMax: 40,              // högsta molnighet i % för en klar timme
  byMax: 10,                // högsta vindby i m/s
  minTimmar: 2,             // minst så många klara timmar i rad
  dagar: 7,
  chansLangt: 40,           // minsta chans i % (ECMWF:s 51 körningar) 4-6 dagar innan
  chansNara: 50,            // samma sak 2-3 dagar innan
};
// Tolkar "58.26, 12.95". Returnerar null om texten inte är en giltig position.
export function tolkaPos(s) {
  const d = (s ?? "").split(",").map(x => x.trim() ? Number(x) : NaN);
  return d.length === 2 && Math.abs(d[0]) <= 90 && Math.abs(d[1]) <= 180 ? { lat: d[0], lon: d[1] } : null;
}
const MODELLER = {
  ECMWF: "ecmwf_ifs025",
  ICON: "icon_seamless",
  GFS: "gfs_seamless",
  MEPS: "metno_nordic",     // Yrs modellfamilj, räcker cirka 2,5 dygn
};
// -----------------------------------------------

export const NIVA = ["Nej", "Kanske", "Håll kvällen fri", "Ser klart ut"];
const TIMME = 3600;
const FALT = "cloud_cover,precipitation,wind_gusts_10m,wind_speed_10m,temperature_2m,dew_point_2m";

const fmt = {};
export function lokal(ts, tz = "Europe/Stockholm") {
  fmt[tz] ??= new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit",
  });
  const p = Object.fromEntries(fmt[tz].formatToParts(ts * 1000).map(x => [x.type, x.value]));
  return { datum: `${p.year}-${p.month}-${p.day}`, timme: Number(p.hour) };
}
const dagnr = iso => Date.parse(iso + "T00:00Z") / 864e5;
const isoDag = nr => new Date(nr * 864e5).toISOString().slice(0, 10);
export const dagtext = (iso, langd = "short") => new Intl.DateTimeFormat("sv-SE",
  { weekday: langd, day: "numeric", month: langd, timeZone: "UTC" }).format(Date.parse(iso + "T12:00Z"));

const rad = g => g * Math.PI / 180;
const j2000 = ts => (ts - 946728000) / 86400;
function solLangd(d) {
  const g = rad(357.529 + 0.98560028 * d);
  return rad(280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g));
}
export function solhojd(ts, plats = PLATSER[0]) {
  const d = j2000(ts), l = solLangd(d), e = rad(23.439), lat = rad(plats.lat);
  const ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l));
  const dek = Math.asin(Math.sin(e) * Math.sin(l));
  const v = rad(280.46062 + 360.98564737 * d + plats.lon) - ra;
  return Math.asin(Math.sin(lat) * Math.sin(dek) + Math.cos(lat) * Math.cos(dek) * Math.cos(v)) * 180 / Math.PI;
}
export function manljus(ts) {   // belyst del i %, ungefärligt
  const d = j2000(ts), m = rad(134.963 + 13.064993 * d), e = rad(297.850 + 12.190749 * d);
  const l = rad(218.316 + 13.176396 * d + 6.289 * Math.sin(m) + 1.274 * Math.sin(2 * e - m) + 0.658 * Math.sin(2 * e));
  return Math.round(50 * (1 - Math.cos(l - solLangd(d))));
}

async function json(plats, bas, param) {
  const r = await fetch(bas + "?" + new URLSearchParams({
    latitude: plats.lat, longitude: plats.lon, forecast_days: INST.dagar + 1,
    timeformat: "unixtime", timezone: "GMT", ...param,
  }), { signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  return (await r.json()).hourly;
}

// Söker orter på namn. Returnerar platser i samma form som PLATSER, plus tidszon.
export async function sokOrt(namn) {
  const r = await fetch("https://geocoding-api.open-meteo.com/v1/search?" +
    new URLSearchParams({ name: namn, count: 8, language: "sv" }), { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return ((await r.json()).results ?? []).map(o => ({
    namn: [...new Set([o.name, o.admin1, o.country].filter(Boolean))].join(", "),
    lat: o.latitude, lon: o.longitude, tz: o.timezone,
  }));
}

// MEPS täcker bara Norden med omnejd
const iNorden = p => p.lat > 52 && p.lat < 73 && p.lon > -1 && p.lon < 33;

// Returnerar { modeller: {namn: {ts: rad}}, ens: {ts: [moln per körning]}, fel: [texter] }
export async function hamta(plats = PLATSER[0]) {
  const ut = { modeller: {}, ens: {}, fel: [] };
  await Promise.all([
    ...Object.entries(MODELLER).filter(([n]) => n !== "MEPS" || iNorden(plats)).map(async ([namn, id]) => {
      try {
        const h = await json(plats, "https://api.open-meteo.com/v1/forecast",
          { hourly: FALT, models: id, wind_speed_unit: "ms" });
        const m = {};
        h.time.forEach((t, i) => {
          if (h.cloud_cover[i] != null) m[t] = Object.fromEntries(FALT.split(",").map(k => [k, h[k]?.[i] ?? null]));
        });
        if (!Object.keys(m).length) throw new Error("tomt svar");
        ut.modeller[namn] = m;
      } catch (e) { ut.fel.push(`${namn}: ${e.message}`); }
    }),
    (async () => {
      try {
        const ens = models => json(plats, "https://ensemble-api.open-meteo.com/v1/ensemble", { hourly: "cloud_cover", models });
        const h = await ens("ecmwf_ifs025").catch(() => ens("ecmwf_ifs025_ensemble"));
        const k = Object.keys(h).filter(x => x.startsWith("cloud_cover"));
        h.time.forEach((t, i) => {
          const v = k.map(x => h[x][i]);
          if (v.every(x => x != null)) ut.ens[t] = v;
        });
        if (k.length < 10) { ut.ens = {}; throw new Error("för få körningar"); }
      } catch (e) { ut.fel.push(`Chans: ${e.message}`); }
    })(),
  ]);
  // Fast ordning, oavsett vilket svar som kom först
  ut.modeller = Object.fromEntries(Object.keys(MODELLER).filter(n => ut.modeller[n]).map(n => [n, ut.modeller[n]]));
  return ut;
}

export const klar = r => r.cloud_cover <= INST.molnMax && !(r.precipitation > 0) && !(r.wind_gusts_10m > INST.byMax);

function langsta(timmar, ok) {
  let bast = [], nu = [];
  for (const t of timmar) {
    if (!ok(t)) { nu = []; continue; }
    nu = nu.length && t - nu.at(-1) === TIMME ? [...nu, t] : [t];
    if (nu.length > bast.length) bast = nu;
  }
  return bast;
}

export function bedom({ modeller, ens }, nu, plats = PLATSER[0]) {
  const idag = dagnr(lokal(nu, plats.tz).datum), kvallar = {};
  const start = Math.floor(nu / TIMME) * TIMME;
  for (let t = start; t < start + (INST.dagar + 1) * 86400; t += TIMME) {
    const l = lokal(t, plats.tz);
    const inne = INST.start > INST.slut ? l.timme >= INST.start || l.timme < INST.slut
      : l.timme >= INST.start && l.timme < INST.slut;
    if (!inne || solhojd(t, plats) > INST.solMax) continue;
    (kvallar[dagnr(l.datum) - (l.timme < 12 ? 1 : 0)] ??= []).push(t);
  }
  const ut = [];
  for (const [nr, timmar] of Object.entries(kvallar)) {
    const om = nr - idag;
    if (om >= INST.dagar) continue;
    // Bara modeller som täcker hela kvällen får rösta
    const med = Object.fromEntries(Object.entries(modeller).filter(([, m]) => timmar.every(t => m[t])));
    const namn = Object.keys(med), saknas = namn.length < 2;
    const overens = t => {
      if (om <= 1 && med.MEPS && !klar(med.MEPS[t])) return false;  // nära inpå har MEPS veto
      return namn.filter(n => klar(med[n][t])).length / namn.length >= (om >= 4 ? 2 / 3 : 0.75) - 1e-9;
    };
    const fonster = saknas ? [] : langsta(timmar, overens);
    let chans = null;
    if (timmar.every(t => ens[t])) {
      const n = ens[timmar[0]].length;
      let ja = 0;
      for (let i = 0; i < n; i++)
        if (langsta(timmar, t => ens[t][i] <= INST.molnMax).length >= INST.minTimmar) ja++;
      chans = Math.round(100 * ja / n);
    }
    const krav = om <= 1 ? 0 : om <= 3 ? INST.chansNara : INST.chansLangt;
    const bra = fonster.length >= INST.minTimmar && (chans ?? 100) >= krav;
    const visa = bra ? fonster : timmar;
    const rader = namn.flatMap(n => visa.map(t => med[n][t]));
    const dimma = rader.filter(r => r.temperature_2m != null && r.dew_point_2m != null && r.wind_speed_10m != null
      && r.temperature_2m - r.dew_point_2m <= 1.5 && r.wind_speed_10m <= 2.5).length;
    const temp = rader.map(r => r.temperature_2m).filter(x => x != null);
    const hh = t => String(lokal(t, plats.tz).timme).padStart(2, "0");
    ut.push({
      datum: isoDag(Number(nr)), om, saknas, chans, timmar,
      niva: bra ? (om <= 1 ? 3 : om <= 3 ? 2 : 1) : 0,
      fonster: bra ? fonster : [],
      tid: `${hh(visa[0])}–${hh(visa.at(-1) + TIMME)}`,
      moln: Object.fromEntries(namn.map(n => [n, Math.round(visa.reduce((s, t) => s + med[n][t].cloud_cover, 0) / visa.length)])),
      dimma: rader.length > 0 && dimma / rader.length >= 0.3,
      temp: temp.length ? Math.round(Math.min(...temp)) : null,
      mane: manljus(visa[visa.length >> 1]),
    });
  }
  return ut.sort((a, b) => a.om - b.om);
}

export function beskriv(k) {
  let s = `Kl. ${k.tid}. Moln: ` + Object.entries(k.moln).map(([n, v]) => `${n} ${v} %`).join(", ");
  if (k.chans != null) s += `\nChans: ${k.chans} %`;
  s += `\nMåne ${k.mane} % belyst`;
  if (k.temp != null) s += `, ner mot ${k.temp} °C`;
  return s + (k.dimma ? "\nObs: risk för dimma eller låga moln" : "");
}

// Vilka notiser ska skickas? Returnerar { notiser, state }.
export function jamfor(kvallar, state, nu) {
  const notiser = [], nytt = {};
  for (const k of kvallar) {
    const f = state[k.datum] ?? { notis: 0, forst: null };
    if (k.saknas) { nytt[k.datum] = f; continue; }
    if (k.niva === 0) {
      if (f.notis) notiser.push({ titel: `Inställt: ${dagtext(k.datum)}`, text: "Prognosen har försämrats. " + beskriv(k), tagg: "cloud", prio: 3 });
      nytt[k.datum] = { notis: 0, forst: null };
      continue;
    }
    const forst = f.forst ?? nu;
    // Långt fram måste prognosen ha hållit i sig mellan två körningar
    const stabil = k.niva === 3 || nu - forst >= 6 * TIMME;
    let notis = f.notis;
    if (stabil && k.niva > notis) {
      notiser.push({ titel: `${NIVA[k.niva]}: ${dagtext(k.datum)}`, text: beskriv(k), tagg: "telescope", prio: k.niva === 3 ? 4 : 3 });
      notis = k.niva;
    }
    nytt[k.datum] = { notis, forst };
  }
  return { notiser, state: nytt };
}
