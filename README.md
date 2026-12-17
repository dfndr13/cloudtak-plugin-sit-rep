# Sit Rep for CloudTAK

A read-only situation report for any area in the United States, from public agency data, inside CloudTAK.

This is an independent CloudTAK plugin inspired by takwerx's Sit Rep for ATAK. It is not made or supported by takwerx.

**In development.** The report, the CloudTAK panel and the installer are built.

## Using it

Open **Sit Rep** in the CloudTAK menu and pick an area: search for a county or city, draw an area by tapping its corners, use what the map shows, or use a shape already on your map. Sections with places have a **Show on map** switch. **Copy** copies the whole report as text.

The outline, the drawing and the places show only in your own browser. They are not saved as map items or sent to TAK Server. An area can be up to 10,000 square miles.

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

## Install

Needs CloudTAK v14.17.0 or later.

```bash
bash install.sh /path/to/CloudTAK
cd /path/to/CloudTAK && docker compose up -d --build api
```

Before updating CloudTAK with `git pull`, run `bash install.sh --revert /path/to/CloudTAK`, then install again afterwards. To uninstall, run `bash install.sh --remove /path/to/CloudTAK` and rebuild.

The CloudTAK server needs outbound HTTPS to the sources above. No API keys are needed.

## Files

- `plugin/`: the CloudTAK panel. Goes in `app/plugins/area-report/`.
- `server/area-report.ts`: builds the report. Goes in CloudTAK's `api/stateless/lib/`.
- `server/plugin-area-report.ts`: the CloudTAK routes. Goes in `api/stateless/routes/`.
- `scripts/try.mjs`: prints a report without CloudTAK: `node scripts/try.mjs Salina KS city` (Node 24 or later).
- `scripts/check.mjs`: checks the report engine against the live sources.

## License

AGPL-3.0
