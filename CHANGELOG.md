# Changelog

## 0.3.1

- Fix: CloudTAK v14.21.1 and newer did not start with Sit Rep installed. CloudTAK now needs every route to say who may use it, and stops if one does not. Every Sit Rep route now says so. Install this version before you rebuild on CloudTAK v14.21.1 or newer.
- The daily build check also loads the routes the way newer CloudTAK does and calls each one without a login (`scripts/routes.mjs`).

## 0.3.0

- Local sources: where a county or city publishes its own closures, notices or maps, a report for that area now includes them. This works for any county that is added to the list. The list has one so far: Saline County, Kansas.
- Road incidents include the county's own closures and detours, drawn as lines on the map. Closures past their end date are left out.
- Evacuation zones include the county's own notices.
- New section: Shelters and supply points that the county lists as open.
- New section: Local resources (fire districts, outdoor warning sirens, levees, storm water pumps).
- Local data shows only in reports that cover that county. Reports for every other area are unchanged: no extra sections, and the county's site is not asked.
- README: how to add a county.

## 0.2.4

- The repository is now called `cloudtak-plugin-sit-rep`. Old links still work, and nothing changes for an installed copy: inside CloudTAK the plugin keeps the name `area-report`.

## 0.2.3

- The panel and the README say that Sit Rep for CloudTAK is made in collaboration with TAKWERX.

## 0.2.2

- Fix: evacuation orders in California and Oregon could be missing. Sit Rep read only Genasys Protect there; it now also reads the other feeds in the Sit Rep catalog (Cal OES, CAL FIRE, Oregon OEM and county feeds) and lists each zone once.
- Every evacuation line names who published it, such as Genasys Protect. An order that has not changed for a week shows its date.
- If an evacuation feed does not answer, the report says orders may be missing.
- A 911 call feed is read at most every 5 minutes, also when it failed.

## 0.2.1

- The installer refuses a CloudTAK older than v14.17.0 and changes nothing. Before, it installed anyway and the CloudTAK build could fail.
- Fix: if CloudTAK turned the plugin on twice in a row, an extra map watcher kept running.
- README: minimum CloudTAK version, full install steps and a TAK Portal section.
- A build check runs on every change and once a day against the oldest supported and the newest CloudTAK.

## 0.2.0

- New sections from the Sit Rep catalogs (TAKWERX), used with their permission: evacuation zones, road incidents, calls for service, airspace, hospitals (ER, trauma level, burn and pediatric care, helipad), nursing homes and dialysis, supplies and services, cooling and warming centers, power lines.
- Hospitals moved out of "Hospitals, stations and schools" into their own section. If the hospital catalog is not available, the shorter USGS list is used.
- Power lines, airspace and evacuation zones can be shown on the map as lines and outlines.
- Fix: the flood section took over 30 seconds for large counties and was reported as not available. It now checks about 100 evenly spaced points, in about 10 seconds for any size of area.
- Fix: a big city's outline (for example Houston) had too many points to make a report. It is now drawn more coarsely when needed.
- The map shows up to 300 dots of each kind, so a report for a large county stays small enough for a phone.

## 0.1.0

- Report engine with 16 sections, and the CloudTAK server routes.
- CloudTAK panel: find a county or city, draw an area, use the map view or an existing shape; places on the map; copy as text.
- Installer, with undo for CloudTAK updates and uninstall.
