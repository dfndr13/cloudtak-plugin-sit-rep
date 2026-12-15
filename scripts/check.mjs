// Offline and live checks of the report engine:  node scripts/check.mjs
import assert from 'node:assert/strict';
import { areaRings, areaOutline, buildReport, searchAreas, sunTimes } from '../server/area-report.ts';
const sq = (w, s, e, n) => ({ type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] });
for (const bad of [null, {}, { type: 'Point', coordinates: [0, 0] }, { type: 'Polygon', coordinates: [[[0, 0], [1, 1]]] }, sq(-200, 0, 1, 1), { type: 'Polygon', coordinates: [[['a', 0], [1, 1], [1, 0], ['a', 0]]] }]) assert.throws(() => areaRings(bad));
const sun = sunTimes(new Date('2026-06-21T18:00:00Z'), [-97.6, 38.8]);
console.log('June 21 sun (UTC):', sun.rise.toISOString(), sun.set.toISOString());
await assert.rejects(buildReport(sq(-105, 35, -95, 42)), /too large/);
await assert.rejects(buildReport(sq(-40, 30, -39.9, 30.1)), /outside/);
assert.deepEqual(await searchAreas("x'; --"), []);
console.log("O'Brien:", (await searchAreas("O'Brien")).map((m) => `${m.name} ${m.state}`));
for (const [q, st, kind, lo, hi] of [['Salina', 'KS', 'city', 24, 30], ['Saline', 'KS', 'county', 700, 740], ['Wichita', 'KS', 'city', 155, 180], ['Butte', 'CA', 'county', 1600, 1700]]) {
    const m = (await searchAreas(q)).find((x) => x.state === st && x.kind === kind && x.name.startsWith(q));
    const t = Date.now();
    const slow = [];
    const r = await buildReport(await areaOutline(m.id), (id, ms) => ms > 3000 && slow.push(`${id} ${(ms / 1000).toFixed(1)}s`));
    const bad = r.sections.filter((s) => s.status === 'error').map((s) => s.id);
    console.log(`\n${m.name} ${st}: ${r.area.sqmi} sq mi, ${((Date.now() - t) / 1000).toFixed(1)} s, counties ${r.area.counties}, failed: ${bad.join(',') || 'none'}, ${(JSON.stringify(r).length / 1024).toFixed(0)} KB, slow: ${slow.join(', ') || 'none'}`);
    for (const s of r.sections) if (['people', 'facilities', 'flood', 'dams', 'power', 'aviation', 'military', 'wildfires', 'terrain'].includes(s.id)) console.log(`  ${s.id}: ${s.lines.map((l) => `${l.label}=${l.value}`).join(' | ').slice(0, 330)}${s.note.includes('missing') ? ' !!MISSING' : ''}`);
    assert.ok(r.area.sqmi > lo && r.area.sqmi < hi, 'size');
}
// One source down must not break the rest; drawn area across a county line
const real = globalThis.fetch;
globalThis.fetch = (u, o) => (String(u).includes('weather.gov') ? Promise.reject(new Error('down (test)')) : real(u, o));
const cross = await buildReport(sq(-97.5, 38.7, -97.3, 38.8));
globalThis.fetch = real;
const failed = cross.sections.filter((s) => s.status === 'error').map((s) => s.id);
console.log('\nWeather service down, across a county line:', cross.area.counties, 'failed:', failed);
assert.deepEqual(failed, ['alerts', 'weather']);
assert.equal(cross.area.counties.length, 2);
console.log('\nALL CHECKS PASSED');
