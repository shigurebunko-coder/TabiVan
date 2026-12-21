# 泊野 TabiVan

[简体中文](README.md) · English · [日本語](README.ja.md)

![A camper van parked by a mountain lake at sunset](assets/covers/lake.svg)

Plan a weekend of car camping in Japan. Pick a place to spend the night, then build a two-day itinerary around it with sightseeing, meals, a coffee stop and an evening bath. The app runs in your browser, saves changes locally and works offline after the first download.

**The interface is in Simplified Chinese.** All 8 overnight sites and 72 nearby places in the [demo](data/demo.json) are fictional. Use them to try the planner. For a real trip, import your own places and check overnight parking rules, opening hours and driving times before you leave.

## Run locally

Use Node.js 24 and pnpm 11.25.0. From the repository root, run

```sh
npm install --global pnpm@11.25.0
pnpm install --frozen-lockfile
pnpm dev
```

Open [http://127.0.0.1:4173/](http://127.0.0.1:4173/). Run `pnpm run check` to build the app, run the tests and check the output.

**Docker Compose** also serves the demo at the same address. Stop any other server using port 4173 first.

```sh
docker compose up --build
```

## Plan your first trip

1. In **探索** (Explore), filter by amenities or use the map to pick an overnight site.
2. Choose a date and select **安排两天一夜** (Plan two days and one night). The planner looks for dinner at the overnight site first.
3. Adjust departure times, reorder stops or use **添加停留点** (Add a stop). Reopen your saved plan in **我的行程** (My trips).

To bring your own places, open **地点库** (Place library) in Explore, choose a JSON file, review the preview and select **添加到地点库**. See the [catalog format and import guide](docs/data.md) for examples.

## Offline access and backups

For phone use, serve the app over HTTPS. On iPhone, open it in Safari and choose **Share → Add to Home Screen**. Launch it from the Home Screen while online. Open the profile menu and wait for **可离线使用** (Ready offline).

Trips, favorites and the overview map are available offline. Detailed map tiles load from OpenFreeMap when connected. External navigation also requires a connection.

Before switching browsers or clearing site data, open the profile menu and choose **行程与备份 → 导出行程和收藏**. The backup includes trips and favorites. Keep your original catalog files and private site notes separately. Import the same place IDs on the new device before restoring trips.

## Deploy

- **GitHub Pages** — Choose GitHub Actions as the Pages source in the repository settings. Under **Actions → GitHub Pages**, manually run the [workflow](.github/workflows/pages.yml). It publishes the static build from `dist/`. Visitors keep their trips in their own browsers. Any catalog bundled at build time is visible to site visitors.
- **Cross-device sync** — Sync is available only through a [self-hosted Cloudflare Worker and D1 database](cloudflare/README.md). Each deployment has one shared collection. Anyone with its sync key can read, change or delete trips and favorites. Keep the key private. The static builds work without an account or a sync server.

## License

TabiVan is released under the [MIT License](LICENSE). See [NOTICE.txt](NOTICE.txt) for third-party licenses and map credits.
