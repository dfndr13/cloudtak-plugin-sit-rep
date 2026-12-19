// Offline and live checks of the report engine:  node scripts/check.mjs
import assert from 'node:assert/strict';
import { areaRings, areaOutline, buildReport, forgetKept, searchAreas, sunTimes } from '../server/area-report.ts';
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
// The USGS elevation service is often slow, so it may be missing too
assert.deepEqual(failed.filter((id) => id !== 'terrain'), ['alerts', 'weather']);
assert.equal(cross.area.counties.length, 2);

// --- Sit Rep catalogs (TAKWERX): their rules -------------------------------
const asked = [];
const watch = (fake) => (u, o) => { asked.push(String(u)); return fake ? fake(String(u), o) : real(u, o); };
const json = (body) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));

// A catalog in a layout this version doesn't know: those sections say "Not available", hospitals fall back to USGS
forgetKept();
globalThis.fetch = watch((u, o) => (u.startsWith('https://mapdepot.takwerx.org/') ? json({ format: 2, v: 2, version: 3 }) : real(u, o)));
const changed = await buildReport(sq(-97.65, 38.8, -97.58, 38.86));
globalThis.fetch = real;
const st = Object.fromEntries(changed.sections.map((s) => [s.id, s.status]));
console.log('\nCatalog layout changed:', JSON.stringify(st));
for (const id of ['care', 'supplies', 'powerlines', 'calls', 'centers']) assert.equal(st[id], 'error', id);
// Saline County has its own evacuation list, so that section goes on without the catalog and says what is missing
assert.ok(changed.sections.find((s) => s.id === 'evac').lines.some((l) => l.label === 'Incomplete'));
assert.equal(st.hospitals, 'ok');
assert.match(changed.sections.find((s) => s.id === 'hospitals').source, /USGS/);
assert.equal(st.people, 'ok');

// Real catalogs: two reports in a row fetch each catalog once; the Genasys relay is asked by state only
forgetKept();
asked.length = 0;
globalThis.fetch = watch();
const a1 = await buildReport(sq(-97.65, 38.8, -97.58, 38.86));
const a2 = await buildReport(sq(-97.66, 38.8, -97.58, 38.86));
globalThis.fetch = real;
const cat = (s) => asked.filter((u) => u.includes(s)).length;
console.log('Catalog fetches over two reports:', ['hospitals.json.gz', 'places/places.json', 'care/care.json', 'power/power.json', 'evaczone/catalog.json', 'calls/catalog.json', 'centers/catalog.json'].map((s) => `${s}=${cat(s)}`).join(' '));
for (const s of ['hospitals.json.gz', 'places/places.json', 'care/care.json', 'power/power.json', 'evaczone/catalog.json', 'calls/catalog.json', 'centers/catalog.json']) assert.equal(cat(s), 1, s);
const relay = asked.filter((u) => u.startsWith('https://cams.takwerx.org/evaczone/'));
console.log('Relay asks:', relay.map((u) => decodeURIComponent(new URL(u).searchParams.get('where'))));
assert.ok(relay.length >= 1);
for (const u of relay) { const q = new URL(u).searchParams; assert.equal(q.get('geometry'), null); assert.match(q.get('where'), /^state_abbr = '[A-Z]{2}'$/); }
assert.ok(a1.sections.find((s) => s.id === 'hospitals').source.includes('TAKWERX') && a2.sections.length === a1.sections.length);

// A city's call feed is read from the agency at most once in 5 minutes, however many reports ask
asked.length = 0;
globalThis.fetch = watch();
const c1 = await buildReport(sq(-122.36, 47.6, -122.3, 47.63));
await buildReport(sq(-122.36, 47.6, -122.3, 47.63 + 0.001));
globalThis.fetch = real;
const feed = asked.filter((u) => u.startsWith('https://data.seattle.gov/')).length;
console.log('Seattle call feed reads over two reports:', feed, '|', c1.sections.find((s) => s.id === 'calls').lines.map((l) => `${l.label}: ${l.value}`).join(' | ').slice(0, 160));
assert.equal(feed, 1);

// The same when the feed is down: it is not asked again at once
forgetKept();
asked.length = 0;
globalThis.fetch = watch((u, o) => (u.startsWith('https://data.seattle.gov/') ? Promise.resolve(new Response('', { status: 500 })) : real(u, o)));
const d1 = await buildReport(sq(-122.36, 47.6, -122.3, 47.63));
await buildReport(sq(-122.36, 47.6, -122.3, 47.63));
globalThis.fetch = real;
assert.equal(asked.filter((u) => u.startsWith('https://data.seattle.gov/')).length, 1, 'failed feed asked again');
assert.ok(d1.sections.find((s) => s.id === 'calls').lines.some((l) => l.value.includes('not available')));

// Evacuation feeds: every feed is read, each zone is listed once with its publisher, a missing feed is said
const zone = (attributes) => ({ attributes, geometry: { rings: [[[-118, 33], [-118, 34], [-117, 34], [-117, 33], [-118, 33]]] } });
const also = (publisher, name, status_field = 'zone_status', name_field = 'zone_id') => ({ url: `https://feeds.example.com/${name}/FeatureServer`, layer: 0, publisher, where: '1=1', status_field, name_field });
const evacFake = (down) => watch((u, o) => {
    if (u.endsWith('/evaczone/catalog.json')) return json({ format: 1, sources: [{ ...also('Genasys', 'x'), url: 'https://cams.takwerx.org/evaczone/genasys/FeatureServer', where: "state_abbr = 'CA'", title: 'California', st: 'CA', kind: 'live', also: [also('Cal OES', 'caloes', 'STATUS', 'ZONE_ID'), also('CAL FIRE', 'calfire'), also('County A', 'county')] }] });
    if (u.startsWith('https://cams.takwerx.org/evaczone/')) return json({ features: [zone({ zone_id: 'US-CA-XTU-PVL-E030', zone_status: 'Evacuation Order' }), zone({ zone_id: 'US-CA-XTU-PVL-E031', zone_status: 'Lifted' }), zone({ zone_id: 'US-CA-XTU-PVL-E032', zone_status: 'Normal' })] });
    if (u.includes('/caloes/')) return json({ features: [zone({ ZONE_ID: 'US-CA-XTU-PVL-E030', STATUS: 'Evacuation Order' }), zone({ ZONE_ID: 'US-CA-XTU-PVL-E032', STATUS: 'Evacuation Warning' })] });
    if (u.includes('/calfire/')) return json({ features: [zone({ zone_id: 'PVL-E030', zone_status: 'Evacuation Order' }), zone({ zone_id: 'Test Fire', zone_status: 'Evacuation Order', last_updated: '2026-01-05 10:00:00' })] });
    if (u.includes('/county/')) return down ? Promise.resolve(new Response('', { status: 500 })) : json({ features: [] });
    return real(u, o);
});
for (const down of [false, true]) {
    forgetKept();
    globalThis.fetch = evacFake(down);
    const evac = (await buildReport(sq(-117.7, 33.45, -117.63, 33.5))).sections.find((s) => s.id === 'evac');
    globalThis.fetch = real;
    const text = evac.lines.map((l) => `${l.label}: ${l.value}`);
    console.log(`\nEvacuation feeds${down ? ', one down' : ''}:`, text, evac.source);
    assert.equal(text.filter((l) => l.includes('E030')).length, 1);
    assert.equal(text[0], 'Evacuation Order, Genasys Protect: US-CA-XTU-PVL-E030');
    assert.equal(text[1], 'Evacuation Warning, Cal OES: US-CA-XTU-PVL-E032');
    assert.match(text[2], /^Evacuation Order, CAL FIRE: Test Fire\. Last changed /);
    assert.match(text[3], /^No order, Genasys Protect: 2 zones/);
    assert.equal(evac.shapes.length, 3);
    assert.equal(text.some((l) => /County A did not answer/.test(l)), down);
}

// Local sources: what a county publishes itself
const H = 3600 * 1000;
const now = Date.now();
const salina = sq(-97.65, 38.8, -97.58, 38.86);
const road = (attributes, path = [[-97.62, 38.82], [-97.61, 38.82]]) => ({ attributes, geometry: { paths: [path] } });
const ring = { rings: [[[-97.63, 38.81], [-97.63, 38.83], [-97.6, 38.83], [-97.6, 38.81], [-97.63, 38.81]]] };
const at = { x: -97.61, y: 38.83 };
const localFake = (down) => watch((u, o) => {
    if (!u.startsWith('https://services2.arcgis.com/cuBVqVP04yYSBGZ9/')) return real(u, o);
    if (down) return Promise.resolve(new Response('', { status: 500 }));
    if (u.includes('/RoadClosures_public') && u.includes('/1/query')) return json({ features: [
        road({ street: 'A St', laneimpact: 'All Lanes', starttime: now - H, endtime: now + 48 * H }),
        road({ street: 'B St', laneimpact: 'Alternating One Way', description: 'Closed to replace a culvert.', starttime: now - H }),
        road({ street: 'C St', laneimpact: 'Some Lanes', starttime: now + 48 * H }),
        road({ street: 'Ended St', laneimpact: 'All Lanes', starttime: now - 48 * H, endtime: now - H }),
        road({ street: 'Later St', laneimpact: 'All Lanes', starttime: now + 30 * 24 * H }),
        road({ street: 'Off St', laneimpact: 'All Lanes', activeincid: 'No' }),
        road({ street: 'Test', laneimpact: 'All Lanes' }),
        road({ street: 'Far St', laneimpact: 'All Lanes' }, [[-97.7, 38.7], [-97.69, 38.7]]),
    ] });
    if (u.includes('/NoticesAndEvacuations_public')) return json({ features: [
        { attributes: { incidentnm: 'test', evactype: 'Level 2', activeincid: 'Yes' }, geometry: ring },
        { attributes: { incidentnm: 'River flood', zonename: 'East', evactype: 'Level 3', startdate: now - H, activeincid: 'Yes', EditDate: now - H }, geometry: ring },
        { attributes: { incidentnm: 'Old flood', evactype: 'Level 3', enddate: now - H, activeincid: 'Yes' }, geometry: ring },
    ] });
    if (u.includes('/Resources_public') && u.includes('/1/query')) return json({ features: [
        { attributes: { facname: 'Shelter 1', status: 'Open', publicview: 'Yes', numbeds: 40, allowpets: 'Yes' }, geometry: at },
        { attributes: { facname: 'Shelter 2', status: 'Closed', publicview: 'Yes' }, geometry: at },
    ] });
    if (u.includes('/Resources_public') && u.includes('/0/query')) return json({ features: [{ attributes: { name: 'Point 1', status: 'Open', publicview: 'Yes', water: 'Yes', ice: 'Yes' }, geometry: at }] });
    if (u.includes('/RoadClosures_public')) return json({ features: [] });
    return real(u, o);
});
const part = (r, id) => r.sections.find((s) => s.id === id);
const say = (s) => s.lines.map((l) => `${l.label}: ${l.value}`);
forgetKept();
asked.length = 0;
globalThis.fetch = localFake(false);
const l1 = await buildReport(salina);
globalThis.fetch = real;
const own = say(part(l1, 'roads')).filter((l) => l.includes('Saline County'));
console.log('\nLocal sources:', own, say(part(l1, 'evac')), say(part(l1, 'shelters')), say(part(l1, 'local')));
assert.deepEqual(own.map((l) => l.split(' (')[0]).sort(), ['Lane closure: C St', 'Road closure: A St', 'Road closure: B St']);
assert.ok(own.find((l) => l.includes('C St')).includes('starts '));
assert.equal(part(l1, 'roads').shapes.length, 3);
assert.equal(say(part(l1, 'evac'))[0], 'Mandatory evacuation order, Saline County, KS: River flood East');
assert.ok(!say(part(l1, 'evac')).some((l) => /test|Old flood/.test(l)));
assert.deepEqual(part(l1, 'shelters').places.map((p) => p.name).sort(), ['Point 1', 'Shelter 1']);
assert.ok(part(l1, 'local').places.some((p) => p.kind === 'Outdoor siren') && part(l1, 'local').shapes.some((s) => s.kind === 'Levee'));
// Contact names, phones and emails in those layers are never asked for
for (const u of asked.filter((x) => x.includes('cuBVqVP04yYSBGZ9'))) assert.doesNotMatch(decodeURIComponent(u), /poc(name|phone|email)|outFields=\*/);
// The county down: said so, and the state's part still works
forgetKept();
globalThis.fetch = localFake(true);
const l2 = await buildReport(salina);
globalThis.fetch = real;
console.log('County down:', say(part(l2, 'roads')), say(part(l2, 'evac')), say(part(l2, 'shelters')), say(part(l2, 'local')));
for (const id of ['roads', 'evac', 'shelters']) assert.ok(say(part(l2, id)).some((l) => l.startsWith('Incomplete: Saline County, KS')), id);
// A county with no local list: no extra sections, and the county is not asked
asked.length = 0;
globalThis.fetch = watch();
const l3 = await buildReport(sq(-97.4, 37.65, -97.3, 37.72));
globalThis.fetch = real;
assert.ok(!part(l3, 'shelters') && !part(l3, 'local'));
assert.ok(!asked.some((u) => u.includes('cuBVqVP04yYSBGZ9') || u.includes('salina.org')));

console.log('\nALL CHECKS PASSED');
