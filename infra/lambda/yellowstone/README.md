# Yellowstone trip planner

[Production](https://www.henryszhang.dev/yellowstone) uses the portfolio's CloudFront distribution and Lambda API. Google sign-in admits Portfolio Studio editors and the separate `yellowstoneAllowedEmails` list in the existing AWS auth secret. A Yellowstone session can read and edit the trip but cannot edit the portfolio.

## Preview locally

Run this from the repository root, passing your private trip JSON file or the safe example:

```sh
node infra/lambda/yellowstone/dev.js infra/lambda/yellowstone/plan.example.json 3117
```

Open [the local preview](http://127.0.0.1:3117/yellowstone). The preview binds only to loopback, skips Google sign-in and persists edits in a `.local-state` file next to the seed. Keep the real seed and its local state outside this public repository. The plan found in the user-facing preview was seeded from the supplied itinerary.

## Shared edits

The hosted version stores one versioned, private DynamoDB item. The page checks for updates every three seconds while visible and on returning to the tab. Changes to different fields merge automatically. When both travelers change the same field, the editor asks before replacing the latest value. A conditional DynamoDB write protects against saves arriving at the same time. If your network drops, the planner reports that the edit has not saved.

The map uses Leaflet and OpenStreetMap tiles. The stored route lines come from OSRM over OpenStreetMap data, with the Old Faithful segment marked separately as an approximate guided oversnow route. Driving estimates are planning figures and do not reflect live closures, weather or holiday hours. Airbnb pins use the downtown area. The exact address is in the private booking record.

## Release and removal

The portfolio's production workflow packages the Lambda handler and uploads only the files in `public/` for Yellowstone. It does not read, replace or export the live itinerary. The private trip is initialized once with:

```sh
bash infra/lambda/yellowstone/site.sh seed /path/to/private-trip.json
```

If the trip already exists, seeding leaves its contents and revision intact. To take the planner offline, export the trip first if you want to keep a copy. Run `bash infra/lambda/yellowstone/site.sh remove` to delete the Yellowstone records and public files. Remove this folder before the next portfolio release so that CI does not republish the sign-in page.
