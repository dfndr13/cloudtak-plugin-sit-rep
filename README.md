# Sit Rep for CloudTAK

A read-only situation report for any area in the United States, from public agency data, inside CloudTAK.

This is an independent CloudTAK plugin inspired by takwerx's Sit Rep for ATAK. It is not made or supported by takwerx.

**In development.** The server part works. There is no CloudTAK panel or installer yet.

## What a report covers

| Section | Source |
|---|---|
| Jurisdiction | US Census Bureau |
| Weather alerts, weather and daylight | National Weather Service |
| Flight restrictions | FAA |
| Wildfires, current and past | National Interagency Fire Center |
| People | CDC and US Census Bureau |
| Hospitals, stations and schools | USGS National Map |
| Flood zones | FEMA, through Esri |
| Dams | US Army Corps of Engineers |
| Power plants | US Energy Information Administration |
| Airports and heliports | FAA, through US DOT |
| Military sites | US DOT |
| Terrain | USGS |
| Hazard ratings, disaster declarations | FEMA |
| Recent earthquakes | USGS |

Each section is fetched on its own. If a source does not answer, that section says so and the rest of the report still works.

## Files

- `server/area-report.ts`: builds the report. Goes in CloudTAK's `api/stateless/lib/`.
- `server/plugin-area-report.ts`: the CloudTAK routes. Goes in `api/stateless/routes/`.
- `scripts/try.mjs`: prints a report without CloudTAK: `node scripts/try.mjs Salina KS city` (Node 24 or later).
- `scripts/check.mjs`: checks the report engine against the live sources.

## License

AGPL-3.0
