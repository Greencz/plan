# Plan

A phone-first planner for a few days of errands. It puts the stops on a map, finds the public transport between them,
watches for delays, and changes the plan when something no longer fits.

It is one small Node server without dependencies and a web app that installs from the browser. Everything you enter
stays in `data/` on your own machine.

## What it does

- **Route**: one card per stop with the time to leave, the line to take and the minutes to spare before the door closes.
- **Papers**: documents that need several stamps in a fixed order, drawn as coloured lines through the offices.
- **Stay**: compares areas by total travel time to your stops, opens an Airbnb search with your filters, and keeps the
  flats you paste.
- **Delays**: live times on the day, what changed and why, *Undo*, and sliders to try a delay before it happens.
- *Still waiting* moves the rest of the day while you stand in a queue.
- Notifications, a read-only link, light and dark, and the last known plan without signal.

## Run it

Needs Node 22 or newer.

```sh
mkdir -p data/plans && cp plans/example.json data/plans/
PLAN_PASSWORD='at least ten characters' DATA_DIR=./data npm start
```

With Docker, copy `.env.example` to `.env`, set `PLAN_PASSWORD`, then:

```sh
mkdir -p data && docker compose up -d --build
```

The container listens on `127.0.0.1:8100` only. Put a tunnel or proxy that speaks https in front of it: phones allow
installing, notifications and offline use on https only.

| Setting | Meaning |
|---|---|
| `PLAN_PASSWORD` | The one password, 10 characters or more. Changing it signs everyone out. |
| `PLAN_PORT` | Port on the host for Docker, 8100 if unset |
| `TRANSIT_AGENT` | How the app introduces itself to Transitous: name, version and a way to reach you |
| `TRANSIT_CAP` | Most journey requests a day, 600 if unset |
| `PUSH_CONTACT` | `mailto:` or `https:` address handed to the push services |

## Plans

Make one in the app with *More → New plan*, or write JSON and paste it there. `plans/example.json` shows the format:
places with opening hours, visits with the days they may happen on, trips by train, papers and their steps, and the
words to say at the counter.

Opening hours are written `"08:00-11:45-12:00"`: opens, last entry, closes. `hours.dates` replaces a weekday's hours on
one date, and an empty list means closed. `hours.notes` adds a remark to a date, `hours.margin: true` says the last
entry is your own caution and not the office's rule, and `web` links to the page the hours came from.

A paper's step with `"maybe": true` is one the office may refuse. The app says so, leaves it unticked when you finish
there, and takes the paper out of the plan if they do refuse. A to-do line with `{maybe}` in it names such papers.

A plan can hold several versions of itself until you decide. `options` lists the questions, each with its `choices`.
A stop, journey, day or paper with `"opt": { "trip": "wed" }` appears only with that choice, and
`{ "trip": ["visit", "call"] }` with either of them. `alt` changes the words for some choices without a second copy:
`"alt": [{ "opt": { "trip": "wed" }, "title": "All in one day" }]`. On a question, `dates` says on which days the
switch shows, and `compare` adds a small table: `["Nights", "3", "3", "none"]`, one value per choice. Reminders follow the
first choice until you decide.

A stop with `"call": true` is a phone call: it has a time and a Call button, and no journey.
With `"call": "mail"` it is an email instead, with a `subject`, the text in `say`, and a button that opens it in your mail
app. Both stay on today's list until you tap Done.

*Show the way on the map* walks through a journey one step at a time: the map zooms to the step, and a tap on a line or
a pin opens the step it belongs to. The steps come from the timetable. A stop can bring its own with `guide`, a list of
`{ "t": title, "x": details, "ll": [lon, lat] }`. A step along a line has `"p"` (an encoded polyline, precision 6) in
place of `ll`, and a ride has `"m": "metro", "n": "C"`, so that it can show live times. A written guide is used only when
the journey starts within 500 m of its first point.

## Where the data comes from

- Journeys and live times: [Transitous](https://transitous.org/), from [these sources](https://transitous.org/sources/).
  It is run by volunteers. Read their [usage rules](https://transitous.org/api/) and set `TRANSIT_AGENT` before you
  run a copy.
- Map: [OpenFreeMap](https://openfreemap.org/), © OpenMapTiles, data from
  [OpenStreetMap](https://www.openstreetmap.org/copyright), drawn with MapLibre GL JS (BSD-3-Clause).
- Typeface: Figtree (SIL Open Font License, `web/fonts/OFL.txt`).

The app does not read IDOS or Airbnb. It opens them with the search filled in.

## Tests

```sh
npm test
```

They use a pretend journey service, so they run without internet. `node test/mock-transit.mjs 4291` starts that
service on its own. Point `TRANSIT_URL` at it and set `PLAN_NOW` to act out a day with delays.

## Licence

MIT
