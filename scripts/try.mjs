// Run a report from the command line, without CloudTAK:  node scripts/try.mjs "Salina" KS city
import { searchAreas, areaOutline, buildReport } from '../server/area-report.ts';
const [text, state, kind] = process.argv.slice(2);
const match = (await searchAreas(text)).find((m) => (!state || m.state === state) && (!kind || m.kind === kind));
if (!match) throw new Error('No match');
console.log(match);
const t = Date.now();
const r = await buildReport(await areaOutline(match.id));
console.log(`built in ${((Date.now() - t) / 1000).toFixed(1)} s`, JSON.stringify(r.area), `${(JSON.stringify(r).length / 1024).toFixed(0)} KB`);
for (const s of r.sections) {
    console.log(`\n## ${s.title} [${s.status}] (${s.source}) places=${s.places.length}`);
    for (const l of s.lines) console.log(`  ${l.label}: ${l.value}`);
    if (s.note) console.log(`  - ${s.note}`);
}
