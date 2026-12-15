/**
 * Sit Rep for CloudTAK - report engine
 *
 * An independent CloudTAK plugin inspired by takwerx's Sit Rep for ATAK.
 * Not made or supported by takwerx. Every source here is a public service.
 *
 * Takes an area (polygon) and returns a read-only report. Each section is
 * fetched on its own: one that fails says so and the others still work.
 * No CloudTAK imports, so it can be run and tested by itself.
 */

type Pt = [number, number]; // lon, lat
type Ring = Pt[];
export type Area = { type: 'Polygon' | 'MultiPolygon'; coordinates: unknown };
export type Line = { label: string; value: string };
export type Place = { kind: string; name: string; detail: string; lat: number; lon: number; inside: boolean };
export type Section = {
    id: string;
    title: string;
    /** ok = has content, none = source answered with nothing here, error = source not available */
    status: 'ok' | 'none' | 'error';
    note: string;
    source: string;
    lines: Line[];
    places: Place[];
};
export type Report = {
    generated: string;
    area: { sqmi: number; center: { lat: number; lon: number }; counties: string[]; states: string[] };
    sections: Section[];
};
/** A problem with what the user asked for; the message is safe to show */
export class AreaError extends Error {}

export type AreaMatch = { id: string; name: string; state: string; kind: 'county' | 'city' };

type Attrs = Record<string, string | number | null | undefined>;
type Feature = { attributes: Attrs; geometry?: { rings?: Ring[]; x?: number; y?: number } };
type County = { name: string; geoid: string; state: string };
type Ctx = {
    rings: Ring[];
    bbox: [number, number, number, number];
    center: Pt;
    sqmi: number;
    counties: County[];
};

const USER_AGENT = 'SitRep-for-CloudTAK';
const TIMEOUT_MS = 12 * 1000;
/** A slow section is reported as not available instead of holding up the report */
const SECTION_MS = 30 * 1000;
const MAX_BYTES = 25 * 1024 * 1024;
const MAX_VERTICES = 5000;
export const MAX_SQMI = 10000;

const TIGER = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb';
const COUNTIES = `${TIGER}/State_County/MapServer/1`;
const CITIES = `${TIGER}/Places_CouSub_ConCity_SubMCD/MapServer/4`;
const STRUCTURES = 'https://carto.nationalmap.gov/arcgis/rest/services/structures/MapServer';
const BLOCKS = `${TIGER}/Tracts_Blocks/MapServer/2`;
const SVI_TRACTS = 'https://onemap.cdc.gov/OneMapServices/rest/services/SVI/CDC_ATSDR_Social_Vulnerability_Index_2022_USA/FeatureServer/2';
const NRI_COUNTIES = 'https://services.arcgis.com/XG15cJAlne2vxtgt/arcgis/rest/services/National_Risk_Index_Counties/FeatureServer/0';
const FLOOD = 'https://services.arcgis.com/P3ePLMYs2RVChkJx/arcgis/rest/services/USA_Flood_Hazard_Reduced_Set_gdb/FeatureServer/0';
const DAMS = 'https://geospatial.sec.usace.army.mil/dls/rest/services/NID/National_Inventory_of_Dams_Public_Service/FeatureServer/0';
const NTAD = 'https://services.arcgis.com/xOi1kZaI0eWDREZv/arcgis/rest/services';
const POWER = 'https://services2.arcgis.com/FiaPA4ga0iQKduv3/arcgis/rest/services/Power_Plants_in_the_US/FeatureServer/0';
const NIFC = 'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services';
const ELEVATION = 'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer';
const TFRS = 'https://tfr.faa.gov/geoserver/TFR/ows?service=WFS&version=1.1.0&request=GetFeature&typeName=TFR:V_TFR_LOC&outputFormat=application/json&srsname=EPSG:4326';

const STATES: Record<string, string> = {
    '01': 'AL', '02': 'AK', '04': 'AZ', '05': 'AR', '06': 'CA', '08': 'CO', '09': 'CT', '10': 'DE', '11': 'DC',
    '12': 'FL', '13': 'GA', '15': 'HI', '16': 'ID', '17': 'IL', '18': 'IN', '19': 'IA', '20': 'KS', '21': 'KY',
    '22': 'LA', '23': 'ME', '24': 'MD', '25': 'MA', '26': 'MI', '27': 'MN', '28': 'MS', '29': 'MO', '30': 'MT',
    '31': 'NE', '32': 'NV', '33': 'NH', '34': 'NJ', '35': 'NM', '36': 'NY', '37': 'NC', '38': 'ND', '39': 'OH',
    '40': 'OK', '41': 'OR', '42': 'PA', '44': 'RI', '45': 'SC', '46': 'SD', '47': 'TN', '48': 'TX', '49': 'UT',
    '50': 'VT', '51': 'VA', '53': 'WA', '54': 'WV', '55': 'WI', '56': 'WY', '60': 'AS', '66': 'GU', '69': 'MP',
    '72': 'PR', '78': 'VI',
};

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

function inRings(pt: Pt, rings: Ring[]): boolean {
    let inside = false;
    for (const ring of rings) {
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const [xi, yi] = ring[i];
            const [xj, yj] = ring[j];
            if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
        }
    }
    return inside;
}

function bounds(rings: Ring[]): [number, number, number, number] {
    const b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of rings.flat()) {
        b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y);
        b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y);
    }
    return b;
}

/** Evenly spaced points that fall inside the rings */
function samplePoints(rings: Ring[], n: number): Pt[] {
    const [w, s, e, t] = bounds(rings);
    const out: Pt[] = [];
    for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
            const p: Pt = [w + ((i + 0.5) / n) * (e - w), s + ((j + 0.5) / n) * (t - s)];
            if (inRings(p, rings)) out.push(p);
        }
    }
    return out;
}

function miles(a: Pt, b: Pt): number {
    const r = Math.PI / 180;
    const h = Math.sin(((b[1] - a[1]) * r) / 2) ** 2
        + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(((b[0] - a[0]) * r) / 2) ** 2;
    return 3958.8 * 2 * Math.asin(Math.sqrt(h));
}

/** Positive for a clockwise ring, negative for a counter-clockwise one */
function squareMiles(ring: Ring): number {
    const r = Math.PI / 180;
    let sum = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        sum += (ring[i][0] - ring[j][0]) * r * (2 + Math.sin(ring[j][1] * r) + Math.sin(ring[i][1] * r));
    }
    return (sum * 3958.8 ** 2) / 2;
}

function segmentsCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
    const o = (p: Pt, q: Pt, s: Pt) => Math.sign((q[0] - p[0]) * (s[1] - p[1]) - (q[1] - p[1]) * (s[0] - p[0]));
    return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b);
}

function ringsTouch(a: Ring[], b: Ring[]): boolean {
    const [aw, as, ae, an] = bounds(a);
    const [bw, bs, be, bn] = bounds(b);
    if (aw > be || bw > ae || as > bn || bs > an) return false;
    if (a.some((r) => r.some((p) => inRings(p, b))) || b.some((r) => r.some((p) => inRings(p, a)))) return true;
    for (const r of a) for (let i = 1; i < r.length; i++) {
        for (const q of b) for (let j = 1; j < q.length; j++) {
            if (segmentsCross(r[i - 1], r[i], q[j - 1], q[j])) return true;
        }
    }
    return false;
}

/** All rings of a GeoJSON polygon, checked. Throws a plain message the user can read. */
export function areaRings(area: Area): Ring[] {
    const polys = area && area.type === 'Polygon' ? [area.coordinates] : area && area.type === 'MultiPolygon' ? area.coordinates : null;
    if (!Array.isArray(polys) || !polys.length) throw new AreaError('The area must be a polygon');
    const rings: Ring[] = [];
    let count = 0;
    for (const poly of polys) {
        if (!Array.isArray(poly)) throw new AreaError('The area is not a valid polygon');
        for (const ring of poly) {
            if (!Array.isArray(ring) || ring.length < 4) throw new AreaError('The area needs at least 3 corners');
            count += ring.length;
            if (count > MAX_VERTICES) throw new AreaError('The area has too many points');
            rings.push(ring.map((p) => {
                const [x, y] = Array.isArray(p) ? p : [];
                if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 180 || Math.abs(y) > 90) {
                    throw new AreaError('The area has an invalid coordinate');
                }
                return [x, y] as Pt;
            }));
        }
    }
    return rings;
}

function esriGeometry(rings: Ring[]): string {
    return JSON.stringify({ rings, spatialReference: { wkid: 4326 } });
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

async function getJson(url: string, form?: Record<string, string>): Promise<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
    let last: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const res = await fetch(url, {
                method: form ? 'POST' : 'GET',
                body: form ? new URLSearchParams(form) : undefined,
                headers: { 'User-Agent': USER_AGENT, Accept: 'application/geo+json, application/json' },
                redirect: 'error',
                signal: AbortSignal.timeout(TIMEOUT_MS),
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            if (Number(res.headers.get('content-length') || 0) > MAX_BYTES) throw new Error('Answer too large');
            const text = await res.text();
            if (text.length > MAX_BYTES) throw new Error('Answer too large');
            const json = JSON.parse(text);
            if (json && json.error) throw new Error(`Source error ${json.error.code || ''}`.trim());
            return json;
        } catch (err) {
            last = err;
        }
    }
    throw last;
}

async function query(layer: string, params: Record<string, string>): Promise<{ features: Feature[]; more: boolean }> {
    const json = await getJson(`${layer}/query`, { f: 'json', outSR: '4326', returnGeometry: 'false', where: '1=1', ...params });
    if (!Array.isArray(json.features)) throw new Error('Unexpected answer');
    return { features: json.features, more: !!json.exceededTransferLimit };
}

/** Every page of a query, up to a limit of pages */
async function queryAll(layer: string, params: Record<string, string>, pages = 6): Promise<{ features: Feature[]; more: boolean }> {
    const features: Feature[] = [];
    for (let i = 0; i < pages; i++) {
        const page = await query(layer, { ...params, resultOffset: String(features.length) });
        features.push(...page.features);
        if (!page.more || !page.features.length) return { features, more: false };
    }
    return { features, more: true };
}

function within(rings: Ring[]): Record<string, string> {
    return {
        geometry: esriGeometry(rings),
        geometryType: 'esriGeometryPolygon',
        inSR: '4326',
        spatialRel: 'esriSpatialRelIntersects',
    };
}

function around(center: Pt, mi: number): Record<string, string> {
    const dy = mi / 69;
    const dx = dy / Math.cos((center[1] * Math.PI) / 180);
    return {
        geometry: [center[0] - dx, center[1] - dy, center[0] + dx, center[1] + dy].join(','),
        geometryType: 'esriGeometryEnvelope',
        inSR: '4326',
        spatialRel: 'esriSpatialRelIntersects',
    };
}

const num = (n: number, digits = 0) => n.toLocaleString('en-US', { maximumFractionDigits: digits });
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const pos = (v: unknown) => (Number(v) > 0 ? Number(v) : 0);
const day = (v: unknown) => {
    const d = new Date(v as string | number);
    return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
};

type Body = { lines?: Line[]; places?: Place[]; note?: string };

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

async function jurisdiction(ctx: Ctx): Promise<Body> {
    const cities = await query(CITIES, { ...within(ctx.rings), outFields: 'NAME,BASENAME,GEOID' });
    const names = cities.features.map((f) => str(f.attributes.BASENAME)).sort();
    const lines = [
        { label: 'Area', value: `${num(ctx.sqmi, ctx.sqmi < 10 ? 1 : 0)} sq mi` },
        { label: ctx.counties.length === 1 ? 'County' : 'Counties', value: ctx.counties.map((c) => `${c.name}, ${c.state}`).join('; ') },
    ];
    if (names.length) lines.push({ label: 'Cities', value: names.slice(0, 40).join(', ') + (names.length > 40 ? ` and ${names.length - 40} more` : '') });
    return { lines };
}

function clock(iso: unknown, zone: string): string {
    const d = new Date(str(iso));
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('en-US', { timeZone: zone, weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
}

/** Sunrise and sunset (NOAA's published solar equations) for the local day at a place */
export function sunTimes(now: Date, [lon, lat]: Pt): { rise: Date; set: Date } | null {
    const r = Math.PI / 180;
    // The local solar day, so an evening report still shows today
    const days = Math.floor((now.getTime() + lon * 240000) / 86400000);
    const noonGuess = days * 86400000 + 43200000 - lon * 240000;
    const t = (noonGuess / 86400000 + 2440587.5 - 2451545) / 36525;
    const l0 = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360;
    const m = 357.52911 + t * (35999.05029 - 0.0001537 * t);
    const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
    const c = Math.sin(m * r) * (1.914602 - t * 0.004817) + Math.sin(2 * m * r) * 0.019993 + Math.sin(3 * m * r) * 0.000289;
    const lambda = l0 + c - 0.00569 - 0.00478 * Math.sin((125.04 - 1934.136 * t) * r);
    const eps = 23.43929 - 0.0130042 * t + 0.00256 * Math.cos((125.04 - 1934.136 * t) * r);
    const decl = Math.asin(Math.sin(eps * r) * Math.sin(lambda * r));
    const y = Math.tan((eps * r) / 2) ** 2;
    const eot = (4 / r) * (y * Math.sin(2 * l0 * r) - 2 * e * Math.sin(m * r) + 4 * e * y * Math.sin(m * r) * Math.cos(2 * l0 * r)
        - 0.5 * y * y * Math.sin(4 * l0 * r) - 1.25 * e * e * Math.sin(2 * m * r));
    const cosH = Math.cos(90.833 * r) / (Math.cos(lat * r) * Math.cos(decl)) - Math.tan(lat * r) * Math.tan(decl);
    if (Math.abs(cosH) > 1) return null;
    const noon = noonGuess - eot * 60000;
    const half = (Math.acos(cosH) / r) * 240000;
    return { rise: new Date(noon - half), set: new Date(noon + half) };
}

async function weather(ctx: Ctx): Promise<Body> {
    const point = (await getJson(`https://api.weather.gov/points/${ctx.center[1].toFixed(4)},${ctx.center[0].toFixed(4)}`)).properties;
    const zone = str(point.timeZone) || 'UTC';
    const safe = (u: unknown) => {
        const url = new URL(str(u));
        if (url.protocol !== 'https:' || url.hostname !== 'api.weather.gov') throw new Error('Unexpected address');
        return url.toString();
    };
    const [hourly, daily] = await Promise.all([getJson(safe(point.forecastHourly)), getJson(safe(point.forecast))]);
    const lines: Line[] = [];
    const now = hourly.properties.periods[0];
    if (now) {
        const rh = now.relativeHumidity?.value;
        lines.push({
            label: 'This hour (forecast)',
            value: `${now.temperature}°${now.temperatureUnit}, ${now.shortForecast}, wind ${now.windDirection} ${now.windSpeed}`
                + (rh === null || rh === undefined ? '' : `, humidity ${Math.round(rh)}%`),
        });
    }
    for (const p of daily.properties.periods.slice(0, 4)) lines.push({ label: str(p.name), value: str(p.detailedForecast) });
    const sun = sunTimes(new Date(), ctx.center);
    if (sun) {
        lines.push({ label: 'Sunrise', value: clock(sun.rise.toISOString(), zone) });
        lines.push({ label: 'Sunset', value: clock(sun.set.toISOString(), zone) });
    }
    return { lines, note: 'Weather is for the center of the area.' };
}

async function alerts(ctx: Ctx): Promise<Body> {
    const states = [...new Set(ctx.counties.map((c) => c.state))];
    const same = new Set(ctx.counties.map((c) => `0${c.geoid}`));
    const json = await getJson(`https://api.weather.gov/alerts/active?area=${states.join(',')}`);
    const lines: Line[] = [];
    for (const f of json.features) {
        const p = f.properties;
        if (p.status !== 'Actual') continue;
        // An alert with its own outline counts only if the outline touches the area
        const hit = f.geometry
            ? ringsTouch(areaRings(f.geometry), ctx.rings)
            : (p.geocode?.SAME || []).some((code: string) => same.has(code));
        if (!hit) continue;
        const end = p.ends || p.expires;
        lines.push({ label: str(p.event), value: [str(p.headline) || str(p.areaDesc), end ? `until ${clock(end, 'UTC')}` : ''].filter(Boolean).join(', ') });
    }
    return { lines };
}

async function tfrs(ctx: Ctx): Promise<Body> {
    const json = await getJson(TFRS);
    const lines: Line[] = [];
    const seen = new Set<string>();
    for (const f of json.features) {
        if (!f.geometry || !ringsTouch(areaRings(f.geometry), ctx.rings)) continue;
        const id = str(f.properties.NOTAM_KEY).split('-')[0];
        if (seen.has(id)) continue;
        seen.add(id);
        lines.push({ label: `NOTAM ${id}`, value: [str(f.properties.LEGAL), str(f.properties.TITLE)].filter(Boolean).join(': ') });
    }
    return { lines, note: 'Check tfr.faa.gov for times and altitudes before flying.' };
}

async function wildfires(ctx: Ctx): Promise<Body> {
    const [now, past] = await Promise.all([
        query(`${NIFC}/WFIGS_Incident_Locations_Current/FeatureServer/0`, {
            ...within(ctx.rings), returnGeometry: 'true',
            outFields: 'IncidentName,IncidentTypeCategory,IncidentSize,PercentContained,FireDiscoveryDateTime',
        }),
        query(`${NIFC}/InterAgencyFirePerimeterHistory_All_Years_View/FeatureServer/0`, {
            ...within(ctx.rings), outFields: 'INCIDENT,FIRE_YEAR,GIS_ACRES', orderByFields: 'GIS_ACRES DESC',
        }),
    ]);
    const places: Place[] = [];
    const lines: Line[] = now.features.map(({ attributes: a, geometry: g }) => {
        const rx = str(a.IncidentTypeCategory) === 'RX';
        const detail = [
            rx ? 'prescribed burn' : 'wildfire',
            pos(a.IncidentSize) ? `${num(pos(a.IncidentSize))} acres` : 'size not reported',
            a.PercentContained === null || a.PercentContained === undefined ? '' : `${a.PercentContained}% contained`,
            a.FireDiscoveryDateTime ? `found ${day(a.FireDiscoveryDateTime)}` : '',
        ].filter(Boolean).join(', ');
        if (g && g.x !== undefined && g.y !== undefined) {
            places.push({ kind: rx ? 'Prescribed burn' : 'Wildfire', name: str(a.IncidentName), detail, lat: g.y, lon: g.x, inside: true });
        }
        return { label: str(a.IncidentName) || 'Unnamed fire', value: detail };
    });
    // The history has the same fire from more than one agency: keep the largest of each name and year
    const fires = new Map<string, Attrs>();
    past.features.forEach(({ attributes: a }, i) => {
        const name = str(a.INCIDENT).toUpperCase();
        const key = name ? `${name}|${str(a.FIRE_YEAR)}` : `unnamed ${i}`;
        if (!fires.has(key)) fires.set(key, a);
    });
    if (fires.size) {
        lines.push({ label: 'Past fires on record', value: `${num(fires.size)}${past.more ? ' or more' : ''}` });
        for (const a of [...fires.values()].slice(0, 3)) {
            lines.push({ label: `Largest: ${str(a.INCIDENT) || 'unnamed'}`, value: `${str(a.FIRE_YEAR)}, ${num(pos(a.GIS_ACRES))} acres` });
        }
    }
    return { lines, places };
}

async function disasters(ctx: Ctx): Promise<Body> {
    const byId = new Map<number, { title: string; type: string; date: string; counties: Set<string> }>();
    await Promise.all(ctx.counties.map(async (c) => {
        const filter = `fipsStateCode eq '${c.geoid.slice(0, 2)}' and fipsCountyCode eq '${c.geoid.slice(2)}'`;
        const json = await getJson('https://www.fema.gov/api/open/v2/DisasterDeclarationsSummaries?$orderby=declarationDate%20desc&$top=10&$filter=' + encodeURIComponent(filter));
        for (const d of json.DisasterDeclarationsSummaries) {
            const item = byId.get(d.disasterNumber) || { title: str(d.declarationTitle), type: str(d.declarationType), date: day(d.declarationDate), counties: new Set<string>() };
            item.counties.add(c.name);
            byId.set(d.disasterNumber, item);
        }
    }));
    const items = [...byId.entries()].sort((a, b) => b[1].date.localeCompare(a[1].date)).slice(0, 8);
    return { lines: items.map(([id, d]) => ({ label: `${d.date} ${d.type}-${id}`, value: d.title + (ctx.counties.length > 1 ? ` (${[...d.counties].join(', ')})` : '') })), note: 'Most recent declarations that include these counties.' };
}

/**
 * Share of each census tract's residents living inside the area. People are not
 * spread evenly: along a city limit most of a tract's residents are on the city
 * side, so tracts partly inside are split by their 2020 census blocks.
 */
async function tractShares(tracts: Feature[], rings: Ring[]): Promise<Map<string, number>> {
    const shares = new Map<string, number>();
    const split = new Map<string, string[]>();
    for (const { attributes: a, geometry: g } of tracts) {
        const id = str(a.FIPS);
        const pts = g?.rings ? samplePoints(g.rings, 24) : [];
        const share = pts.length ? pts.filter((p) => inRings(p, rings)).length / pts.length : 0;
        shares.set(id, share);
        // The outlines are simplified, so a sliver either way is not a real split
        if (share < 0.995 && /^\d{11}$/.test(id)) split.set(id.slice(0, 5), [...(split.get(id.slice(0, 5)) || []), id.slice(5)]);
    }
    await Promise.all([...split].map(async ([county, ids]) => {
        const blocks = await query(BLOCKS, {
            where: `STATE = '${county.slice(0, 2)}' AND COUNTY = '${county.slice(2)}' AND TRACT IN (${ids.map((i) => `'${i}'`).join(',')}) AND POP100 > 0`,
            outFields: 'TRACT,POP100,INTPTLAT,INTPTLON',
        });
        const count = new Map<string, [number, number]>();
        for (const { attributes: b } of blocks.features) {
            const c = count.get(str(b.TRACT)) || [0, 0];
            c[1] += pos(b.POP100);
            if (inRings([Number(b.INTPTLON), Number(b.INTPTLAT)], rings)) c[0] += pos(b.POP100);
            count.set(str(b.TRACT), c);
        }
        for (const [tract, [inside, all]] of count) if (all) shares.set(county + tract, inside / all);
    }));
    return shares;
}

async function people(ctx: Ctx): Promise<Body> {
    const fields = ['E_TOTPOP', 'E_DAYPOP', 'E_HU', 'E_HH', 'E_AGE65', 'E_AGE17', 'E_DISABL', 'E_NOVEH', 'E_LIMENG', 'E_MOBILE', 'E_POV150', 'E_NOINT'];
    const found = await queryAll(SVI_TRACTS, { ...within(ctx.rings), outFields: ['FIPS', ...fields, 'RPL_THEMES'].join(','), returnGeometry: 'true', maxAllowableOffset: '0.0005' });
    const shares = await tractShares(found.features, ctx.rings);
    const sum: Record<string, number> = {};
    let svi = 0;
    let sviPop = 0;
    for (const { attributes: a } of found.features) {
        const share = shares.get(str(a.FIPS)) || 0;
        for (const f of fields) sum[f] = (sum[f] || 0) + pos(a[f]) * share;
        if (Number(a.RPL_THEMES) >= 0) {
            svi += Number(a.RPL_THEMES) * pos(a.E_TOTPOP) * share;
            sviPop += pos(a.E_TOTPOP) * share;
        }
    }
    if (!sum.E_TOTPOP) return {};
    const about = (n: number) => (n >= 1000 ? num(Math.round(n / 100) * 100) : n >= 100 ? num(Math.round(n / 10) * 10) : num(Math.round(n)));
    const of = (f: string, base: string) => `${about(sum[f])} (${Math.round((100 * sum[f]) / (sum[base] || 1))}%)`;
    const lines = [
        { label: 'Residents', value: `about ${about(sum.E_TOTPOP)}` },
        { label: 'Daytime population', value: `about ${about(sum.E_DAYPOP)}` },
        { label: 'Homes', value: `about ${about(sum.E_HU)}` },
        { label: 'Age 65 and over', value: of('E_AGE65', 'E_TOTPOP') },
        { label: 'Age 17 and under', value: of('E_AGE17', 'E_TOTPOP') },
        { label: 'With a disability', value: of('E_DISABL', 'E_TOTPOP') },
        { label: 'Limited English', value: of('E_LIMENG', 'E_TOTPOP') },
        { label: 'Households with no vehicle', value: of('E_NOVEH', 'E_HH') },
        { label: 'Mobile homes', value: of('E_MOBILE', 'E_HU') },
    ];
    if (sviPop) lines.push({ label: 'CDC social vulnerability', value: `${Math.round((100 * svi) / sviPop)} out of 100 (higher = more vulnerable)` });
    return { lines, note: `Estimates from 2022 census data. Tracts partly inside the area are split by where people lived in the 2020 census.${found.more ? ' The area is too large: some tracts are missing, so the true numbers are higher.' : ''}` };
}

const HAZARDS: Record<string, string> = {
    TRND: 'Tornado', HAIL: 'Hail', SWND: 'Strong wind', LTNG: 'Lightning', ISTM: 'Ice storm', WNTW: 'Winter weather',
    CWAV: 'Cold wave', HWAV: 'Heat wave', IFLD: 'Inland flooding', CFLD: 'Coastal flooding', DRGT: 'Drought', WFIR: 'Wildfire',
    ERQK: 'Earthquake', HRCN: 'Hurricane', LNDS: 'Landslide', TSUN: 'Tsunami', VLCN: 'Volcano', AVLN: 'Avalanche',
};
const RATINGS = ['Very High', 'Relatively High', 'Relatively Moderate', 'Relatively Low', 'Very Low'];

async function risk(ctx: Ctx): Promise<Body> {
    const ids = ctx.counties.map((c) => `'${c.geoid}'`).join(',');
    const found = await query(NRI_COUNTIES, { where: `STCOFIPS IN (${ids})`, outFields: ['STCOFIPS', 'RISK_RATNG', ...Object.keys(HAZARDS).map((h) => `${h}_RISKR`)].join(',') });
    const lines: Line[] = [];
    for (const { attributes: a } of found.features) {
        const county = ctx.counties.find((c) => c.geoid === str(a.STCOFIPS));
        const prefix = ctx.counties.length > 1 && county ? `${county.name}: ` : '';
        lines.push({ label: `${prefix}Overall`, value: str(a.RISK_RATNG) });
        for (const rating of RATINGS.slice(0, 3)) {
            const list = Object.keys(HAZARDS).filter((h) => str(a[`${h}_RISKR`]) === rating).map((h) => HAZARDS[h]);
            if (list.length) lines.push({ label: `${prefix}${rating}`, value: list.join(', ') });
        }
    }
    return { lines, note: 'FEMA rating for the whole county.' };
}

async function flood(ctx: Ctx): Promise<Body> {
    const pts = samplePoints(ctx.rings, 40);
    const found = await queryAll(FLOOD, { ...within(ctx.rings), where: "SFHA_TF = 'T'", outFields: 'FLD_ZONE', returnGeometry: 'true', maxAllowableOffset: '0.0005', geometryPrecision: '5', orderByFields: 'OBJECTID' });
    const any = found.features.length ? null : await query(FLOOD, { ...within(ctx.rings), outFields: 'FLD_ZONE', resultRecordCount: '1' });
    if (any && !any.features.length) return {};
    const shapes = found.features.filter((f) => f.geometry?.rings).map((f) => ({ rings: f.geometry!.rings!, box: bounds(f.geometry!.rings!) }));
    const wet = pts.filter((p) => shapes.some((s) => p[0] >= s.box[0] && p[0] <= s.box[2] && p[1] >= s.box[1] && p[1] <= s.box[3] && inRings(p, s.rings))).length;
    const pct = pts.length ? (100 * wet) / pts.length : 0;
    const zones = [...new Set(found.features.map((f) => str(f.attributes.FLD_ZONE)))].sort();
    return {
        lines: [
            { label: 'High-risk flood zone', value: !found.features.length ? 'None mapped' : found.more ? `At least ${Math.round(pct)}% of the area` : pct < 1 ? 'Under 1% of the area' : `About ${Math.round(pct)}% of the area` },
            ...(zones.length ? [{ label: 'Zones', value: zones.join(', ') }] : []),
        ],
        note: 'High risk = at least a 1% chance of flooding in any year.',
    };
}

const STRUCTURE_KINDS: { layer: number; kind: string; plural: string }[] = [
    { layer: 49, kind: 'Hospital', plural: 'Hospitals' },
    { layer: 50, kind: 'Ambulance', plural: 'Ambulance services' },
    { layer: 51, kind: 'Fire/EMS station', plural: 'Fire and EMS stations' },
    { layer: 53, kind: 'Police station', plural: 'Police stations' },
    { layer: 54, kind: 'Prison or jail', plural: 'Prisons and jails' },
    { layer: 58, kind: 'School', plural: 'Schools' },
    { layer: 56, kind: 'College', plural: 'Colleges' },
];

function structurePlace(f: Feature, kind: string, inside: boolean): Place | null {
    if (f.geometry?.x === undefined || f.geometry.y === undefined) return null;
    const a = f.attributes;
    return { kind, name: str(a.name) || kind, detail: [str(a.address), str(a.city)].filter(Boolean).join(', '), lat: f.geometry.y, lon: f.geometry.x, inside };
}

async function facilities(ctx: Ctx): Promise<Body> {
    const lines: Line[] = [];
    const places: Place[] = [];
    const missing: string[] = [];
    const results = await Promise.allSettled(STRUCTURE_KINDS.map((k) => query(`${STRUCTURES}/${k.layer}`, { ...within(ctx.rings), outFields: 'name,address,city', returnGeometry: 'true' })));
    if (results.every((r) => r.status === 'rejected')) throw new Error('Source not available');
    let hospitals: number | null = null;
    results.forEach((r, i) => {
        const k = STRUCTURE_KINDS[i];
        if (r.status === 'rejected') { missing.push(k.plural.toLowerCase()); return; }
        const found = r.value.features.map((f) => structurePlace(f, k.kind, true)).filter((p): p is Place => !!p);
        if (k.kind === 'Hospital') hospitals = found.length;
        places.push(...found);
        if (found.length) lines.push({ label: k.plural, value: `${num(found.length)}${r.value.more ? ' or more' : ''}${found.length <= 6 ? `: ${found.map((p) => p.name).join('; ')}` : ''}` });
    });
    if (hospitals === 0) {
        const near = await query(`${STRUCTURES}/49`, { ...around(ctx.center, 75), outFields: 'name,address,city', returnGeometry: 'true' }).catch(() => null);
        const list = (near?.features || []).map((f) => structurePlace(f, 'Hospital', false)).filter((p): p is Place => !!p)
            .map((p) => ({ p, d: miles(ctx.center, [p.lon, p.lat]) })).sort((a, b) => a.d - b.d).slice(0, 3);
        places.push(...list.map((x) => x.p));
        lines.unshift({ label: 'Hospitals', value: near ? `None in the area.${list.length ? ` Nearest: ${list.map((x) => `${x.p.name}, ${x.p.detail.split(', ').pop()} (${num(x.d)} mi)`).join('; ')}` : ''}` : 'None in the area.' });
    }
    return { lines, places, note: ['Straight-line distances from the center of the area. Call ahead to confirm services.', missing.length ? `Not available: ${missing.join(', ')}.` : ''].filter(Boolean).join(' ') };
}

async function dams(ctx: Ctx): Promise<Body> {
    const found = await query(DAMS, { ...within(ctx.rings), outFields: 'NAME,OTHER_NAMES,NIDID,HAZARD_POTENTIAL,RIVER_OR_STREAM,NID_HEIGHT,NID_STORAGE', returnGeometry: 'true' });
    if (!found.features.length) return {};
    const count: Record<string, number> = {};
    const places: Place[] = [];
    for (const { attributes: a, geometry: g } of found.features) {
        const hazard = str(a.HAZARD_POTENTIAL) || 'Undetermined';
        count[hazard] = (count[hazard] || 0) + 1;
        if (g?.x === undefined || g.y === undefined) continue;
        places.push({
            kind: 'Dam', name: str(a.NAME) || str(a.OTHER_NAMES) || str(a.NIDID),
            detail: [`${hazard} hazard`, str(a.RIVER_OR_STREAM), pos(a.NID_HEIGHT) ? `${a.NID_HEIGHT} ft high` : '', pos(a.NID_STORAGE) ? `${num(pos(a.NID_STORAGE))} acre-ft` : ''].filter(Boolean).join(', '),
            lat: g.y, lon: g.x, inside: true,
        });
    }
    const high = places.filter((p) => p.detail.startsWith('High hazard'));
    return {
        lines: [
            { label: 'Dams', value: `${num(found.features.length)}${found.more ? ' or more' : ''} (${Object.entries(count).map(([k, v]) => `${v} ${k.toLowerCase()}`).join(', ')})` },
            ...high.slice(0, 10).map((p) => ({ label: p.name, value: p.detail })),
        ],
        places,
        note: 'Hazard is what a failure could cause downstream, not the condition of the dam.',
    };
}

const SITE_TYPES: Record<string, string> = { A: 'Airport', H: 'Heliport', C: 'Seaplane base', G: 'Gliderport', U: 'Ultralight field', B: 'Balloonport' };

async function aviation(ctx: Ctx): Promise<Body> {
    const found = await query(`${NTAD}/NTAD_Aviation_Facilities/FeatureServer/0`, { ...within(ctx.rings), outFields: 'ARPT_ID,ARPT_NAME,SITE_TYPE_CODE,FACILITY_USE_CODE,CITY,ELEV,LAT_DECIMAL,LONG_DECIMAL,ARPT_STATUS' });
    const open = found.features.filter((f) => !str(f.attributes.ARPT_STATUS).startsWith('C'));
    const places = open.map(({ attributes: a }) => ({
        kind: SITE_TYPES[str(a.SITE_TYPE_CODE)] || 'Airfield', name: `${str(a.ARPT_NAME)} (${str(a.ARPT_ID)})`,
        detail: [a.FACILITY_USE_CODE === 'PU' ? 'public use' : 'private use', str(a.CITY), `${num(Number(a.ELEV))} ft`].filter(Boolean).join(', '),
        lat: Number(a.LAT_DECIMAL), lon: Number(a.LONG_DECIMAL), inside: true,
    }));
    const pub = places.filter((p) => p.detail.startsWith('public'));
    const priv = places.filter((p) => !p.detail.startsWith('public'));
    const lines = pub.slice(0, 15).map((p) => ({ label: p.kind, value: `${p.name}, ${p.detail}` }));
    if (priv.length) {
        const heli = priv.filter((p) => p.kind === 'Heliport').length;
        lines.push({ label: 'Private', value: [heli ? `${heli} heliport${heli > 1 ? 's' : ''}` : '', priv.length - heli ? `${priv.length - heli} airfield${priv.length - heli > 1 ? 's' : ''}` : ''].filter(Boolean).join(', ') });
    }
    return { lines, places };
}

async function military(ctx: Ctx): Promise<Body> {
    const found = await query(`${NTAD}/NTAD_Military_Bases/FeatureServer/0`, { ...within(ctx.rings), outFields: 'siteName,siteReportingComponent,siteOperationalStatus' });
    return { lines: found.features.map(({ attributes: a }) => ({ label: str(a.siteName), value: str(a.siteReportingComponent).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase() })) };
}

async function power(ctx: Ctx): Promise<Body> {
    const found = await query(POWER, { ...within(ctx.rings), outFields: '*', returnGeometry: 'true' });
    const places: Place[] = found.features.filter((f) => f.geometry?.x !== undefined).map(({ attributes: a, geometry: g }) => ({
        kind: 'Power plant', name: str(a.Plant_Name),
        detail: [str(a.PrimSource), pos(a.Total_MW) ? `${num(pos(a.Total_MW), 1)} MW` : '', str(a.Utility_Na)].filter(Boolean).join(', '),
        lat: g!.y!, lon: g!.x!, inside: true,
    }));
    return { lines: places.slice(0, 20).map((p) => ({ label: p.name, value: p.detail })), places };
}

/** About 300 m: plenty for a range, and answers in under a second instead of 20 */
const ELEVATION_PIXEL = JSON.stringify({ x: 0.003, y: 0.003, spatialReference: { wkid: 4326 } });

async function terrain(ctx: Ctx): Promise<Body> {
    const pts = samplePoints(ctx.rings, 22);
    if (!pts.length) pts.push(ctx.center);
    const json = await getJson(`${ELEVATION}/getSamples`, { f: 'json', geometryType: 'esriGeometryMultipoint', geometry: JSON.stringify({ points: pts, spatialReference: { wkid: 4326 } }), returnFirstValueOnly: 'true', pixelSize: ELEVATION_PIXEL });
    const ft = (json.samples || []).map((s: { value: string }) => parseFloat(s.value) * 3.28084).filter((v: number) => Number.isFinite(v) && v > -2000);
    if (!ft.length) return {};
    ft.sort((a: number, b: number) => a - b);
    return {
        lines: [
            { label: 'Elevation', value: `${num(Math.round(ft[0]))} to ${num(Math.round(ft[ft.length - 1]))} ft` },
            { label: 'Typical', value: `${num(Math.round(ft[Math.floor(ft.length / 2)]))} ft` },
        ],
        note: `From ${ft.length} sample points, so a sharp peak or gully can be missed.`,
    };
}

async function earthquakes(ctx: Ctx): Promise<Body> {
    const start = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    const json = await getJson(`https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&latitude=${ctx.center[1].toFixed(4)}&longitude=${ctx.center[0].toFixed(4)}&maxradiuskm=100&starttime=${start}&minmagnitude=2&orderby=magnitude&limit=5`);
    return { lines: json.features.map((f: any) => ({ label: `Magnitude ${f.properties.mag.toFixed(1)}`, value: `${f.properties.place}, ${day(f.properties.time)}` })), note: 'Last 30 days, magnitude 2 and up, within 60 miles.' }; // eslint-disable-line @typescript-eslint/no-explicit-any
}

type Def = { id: string; title: string; source: string; none: string; run: (ctx: Ctx) => Promise<Body> };

const SECTIONS: Def[] = [
    { id: 'jurisdiction', title: 'Jurisdiction', source: 'US Census Bureau', none: 'No county found here', run: jurisdiction },
    { id: 'alerts', title: 'Weather alerts', source: 'National Weather Service', none: 'No active alerts', run: alerts },
    { id: 'weather', title: 'Weather and daylight', source: 'National Weather Service', none: 'No forecast here', run: weather },
    { id: 'tfrs', title: 'Flight restrictions', source: 'FAA', none: 'No temporary flight restrictions here', run: tfrs },
    { id: 'wildfires', title: 'Wildfires', source: 'National Interagency Fire Center', none: 'No current or past wildfires on record here', run: wildfires },
    { id: 'people', title: 'People', source: 'CDC and US Census Bureau', none: 'No residents on record here', run: people },
    { id: 'facilities', title: 'Hospitals, stations and schools', source: 'USGS National Map', none: 'None on record here', run: facilities },
    { id: 'flood', title: 'Flood zones', source: 'FEMA, through Esri', none: 'Not mapped here', run: flood },
    { id: 'dams', title: 'Dams', source: 'US Army Corps of Engineers', none: 'No dams on record here', run: dams },
    { id: 'power', title: 'Power plants', source: 'US Energy Information Administration', none: 'No power plants on record here', run: power },
    { id: 'aviation', title: 'Airports and heliports', source: 'FAA, through US DOT', none: 'None on record here', run: aviation },
    { id: 'military', title: 'Military sites', source: 'US DOT', none: 'None on record here', run: military },
    { id: 'terrain', title: 'Terrain', source: 'USGS', none: 'No elevation data here', run: terrain },
    { id: 'risk', title: 'Hazard ratings', source: 'FEMA National Risk Index', none: 'Not rated', run: risk },
    { id: 'disasters', title: 'Disaster declarations', source: 'FEMA', none: 'None on record', run: disasters },
    { id: 'earthquakes', title: 'Recent earthquakes', source: 'USGS', none: 'None in the last 30 days', run: earthquakes },
];

// ---------------------------------------------------------------------------
// Public functions
// ---------------------------------------------------------------------------

/** Counties and cities whose name starts with the text */
export async function searchAreas(text: string): Promise<AreaMatch[]> {
    // Letters, digits, spaces, dots, hyphens and apostrophes only: this goes into a where clause
    const clean = text.normalize('NFC').replace(/[^\p{L}\p{N} .'-]/gu, '').replace(/\s+county$/i, '').trim().toUpperCase().replace(/'/g, "''");
    if (clean.length < 2) return [];
    const ask = async (layer: string, kind: 'county' | 'city') => (await query(layer, { where: `UPPER(BASENAME) LIKE '${clean}%'`, outFields: 'NAME,BASENAME,GEOID,STATE' })).features.map(({ attributes: a }) => ({
        id: `${kind}-${str(a.GEOID)}`,
        name: kind === 'county' ? str(a.NAME) : str(a.BASENAME),
        state: STATES[str(a.STATE)] || '',
        kind,
    }));
    const all = (await Promise.all([ask(COUNTIES, 'county'), ask(CITIES, 'city')])).flat();
    return all.sort((a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name) || a.state.localeCompare(b.state)).slice(0, 100);
}

/** Outline of a county or city from searchAreas */
export async function areaOutline(id: string): Promise<Area> {
    const m = /^(county|city)-(\d{5}|\d{7})$/.exec(id);
    if (!m) throw new AreaError('Unknown area');
    const found = await query(m[1] === 'county' ? COUNTIES : CITIES, { where: `GEOID = '${m[2]}'`, outFields: 'GEOID', returnGeometry: 'true', maxAllowableOffset: '0.0005', geometryPrecision: '5' });
    const rings = found.features[0]?.geometry?.rings;
    if (!rings) throw new AreaError('No outline found for this area');
    // Esri outer rings run clockwise (positive area); holes go with the outer ring that contains them
    const outer = rings.filter((r) => squareMiles(r) > 0).map((r) => [r]);
    const polys = outer.length ? outer : rings.map((r) => [r]);
    if (outer.length) for (const hole of rings.filter((r) => squareMiles(r) <= 0)) polys.find((p) => inRings(hole[0], [p[0]]))?.push(hole);
    return polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys };
}

export async function buildReport(area: Area, onTiming?: (id: string, ms: number) => void): Promise<Report> {
    const rings = areaRings(area);
    const pts = samplePoints(rings, 60);
    const bbox = bounds(rings);
    // Share of the bounding box covered, so holes and separate parts are counted right
    const box: Ring = [[bbox[0], bbox[1]], [bbox[2], bbox[1]], [bbox[2], bbox[3]], [bbox[0], bbox[3]], [bbox[0], bbox[1]]];
    const sqmi = rings.length === 1 ? Math.abs(squareMiles(rings[0])) : (Math.abs(squareMiles(box)) * pts.length) / 3600;
    if (sqmi > MAX_SQMI) throw new AreaError(`The area is too large (${num(sqmi)} sq mi). The limit is ${num(MAX_SQMI)} sq mi.`);

    const mid: Pt = [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2];
    // The middle, or the nearest point that is really inside an odd shape
    const center = inRings(mid, rings) || !pts.length ? mid : pts.reduce((a, b) => (miles(b, mid) < miles(a, mid) ? b : a));
    const found = await query(COUNTIES, { ...within(rings), outFields: 'NAME,GEOID,STATE', returnGeometry: 'true', maxAllowableOffset: '0.0005' });
    const counties = found.features
        // Neighbors that only share a border do not count
        .filter((f) => !f.geometry?.rings || (pts.length ? pts : [center]).some((p) => inRings(p, f.geometry!.rings!)))
        .map((f) => ({ name: str(f.attributes.NAME), geoid: str(f.attributes.GEOID), state: STATES[str(f.attributes.STATE)] || '' }))
        .sort((a, b) => a.name.localeCompare(b.name));
    if (!counties.length) throw new AreaError('This area is outside the United States');

    const ctx: Ctx = { rings, bbox, center, sqmi, counties };
    const sections = await Promise.all(SECTIONS.map(async (def): Promise<Section> => {
        const base = { id: def.id, title: def.title, source: def.source, lines: [], places: [] };
        try {
            const start = Date.now();
            let timer: NodeJS.Timeout | undefined;
            const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Took too long')), SECTION_MS); });
            const body = await Promise.race([def.run(ctx), late]).finally(() => clearTimeout(timer));
            onTiming?.(def.id, Date.now() - start);
            const lines = body.lines || [];
            return { ...base, status: lines.length ? 'ok' : 'none', note: lines.length ? body.note || '' : def.none, lines, places: body.places || [] };
        } catch (err) {
            console.error(`area-report: ${def.id}:`, err instanceof Error ? err.message : err, err instanceof Error && err.cause instanceof Error ? err.cause.message : '');
            return { ...base, status: 'error', note: 'Not available right now' };
        }
    }));
    return {
        generated: new Date().toISOString(),
        area: { sqmi: Math.round(sqmi * 10) / 10, center: { lat: center[1], lon: center[0] }, counties: counties.map((c) => c.name), states: [...new Set(counties.map((c) => c.state))] },
        sections,
    };
}
