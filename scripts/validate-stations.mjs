// Перевірка даних: public/stations.json тією самою функцією, що й у застосунку,
// плюс суворіші правила для CI (scripts/lib/lintData.mjs) і public/ground-stops.json.
// Запуск: npm run validate:data
import { readFileSync } from 'node:fs';
import { validateStationsData } from '../src/data/validateStations.js';
import { lintStationsData, lintGroundStops, closedExitLinks, alertBusDrift } from './lib/lintData.mjs';

/** Попередження; у GitHub Actions — ще й помітка в підсумку запуску, інакше його в журналі не видно. */
const warn = msg => console.log(process.env.GITHUB_ACTIONS ? `::warning::${msg}` : `Увага: ${msg}`);

function readJson(name) {
  try {
    return JSON.parse(readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8').replace(/^\uFEFF/, ''));
  } catch (err) {
    console.error(`${name} не читається як JSON: ${err.message}`);
    process.exit(1);
  }
}

const data = readJson('stations.json');
const errors = [...validateStationsData(data)];
if (!errors.length) errors.push(...lintStationsData(data));
if (errors.length) {
  console.error('stations.json має помилки:');
  errors.forEach(e => console.error(`  - ${e}`));
  process.exit(1);
}
console.log(`stations.json гаразд: версія ${data.version}, схема ${data.schema ?? 1}, станцій ${data.stations.length}`);

const gs = readJson('ground-stops.json');
const gsErrors = lintGroundStops(gs, data);
if (gsErrors.length) {
  console.error('ground-stops.json має помилки:');
  gsErrors.forEach(e => console.error(`  - ${e}`));
  process.exit(1);
}
console.log(`ground-stops.json гаразд: версія ${gs.version}, зупинок ${gs.stops.length}, маршрутів ${gs.routes.length}`);

const drift = alertBusDrift(data, gs);
if (drift.length) warn(`розклад автобуса на час тривоги змінився, виправте alert_closures → bus_hours (${drift.join('; ')})`);

const closed = closedExitLinks(gs, data);
if (closed.length) {
  warn(`ground-stops.json веде до закритих виходів, застосунок замінить їх відкритими (${closed.join('; ')}). `
    + 'Щоб перерахувати, запустіть workflow «Ground transport data»');
}
