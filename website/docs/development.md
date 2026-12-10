---
id: development
title: Development and Contributing
sidebar_label: Development and Contributing
---

## Requirements

- **Elixir** >= 1.17.3-otp-26
- **Postgres** >= 17.3
- An **MQTT broker** e.g. mosquitto (_optional_)
- **NodeJS** >= 20.15.0

or [Nix](https://nixos.org/download/). You can then use the nix devenv (via direnv) setup.

## Initial Setup

To run the TeslaMate test suite you need a database named `teslamate_test`:

```bash
# download dependencies, create the dev database and run migrations
mix setup

# create the test database
MIX_ENV=test mix ecto.setup
```

## Running locally

Start an iex session in another terminal window:

```elixir
iex -S mix phx.server
```

Then sign in with a Tesla account.

## Hot reloading

To immediately apply your local changes open or reload [http://localhost:4000](http://localhost:4000). You can also reload specific modules via `iex`, for example:

```elixir
iex> r TeslaMate.Vehicles.Vehicle
```

To only compile the changes:

```bash
mix compile
```

## Code formatting

### Format all files

Install [Treefmt](https://github.com/numtide/treefmt/releases) or use nix develop or the nix devenv (via direnv) setup.

```bash
treefmt
```

or with nix, when not using direnv:

```bash
nix develop --override-input devenv-root "file+file://"<(printf %s "$PWD") . --command treefmt
```

You can even use a VS Code extension like [treefmt](https://marketplace.visualstudio.com/items?itemName=ibecker.treefmt-vscode) to format the files on save.

### Only format elixir files

```bash
mix format
```

## Update pot files (extract messages for translation)

```bash
mix gettext.extract --merge
```

## Testing

To ensure a commit passes CI you should run `mix ci` locally, which executes the following commands:

- Check formatting (`mix format --check-formatted`)
- Run all tests (`mix test`)

### Testing with our CI which builds the Docker images automatically per PR

Our CI automatically builds the Docker images for each PR (only for repo own PRs, not for external PRs). To test the changes introduce by a PR you can edit your docker-compose.yml file as follows (replace `pr-3836` with the PR number):

For TeslaMate:

```yml
teslamate:
  # image: teslamate/teslamate:latest
  image: ghcr.io/teslamate-org/teslamate:pr-3836
```

For Grafana:

```yml
grafana:
  # image: teslamate/grafana:latest
  image: ghcr.io/teslamate-org/teslamate/grafana:pr-3836
```

## Making Changes to Grafana Dashboards

To update dashboards you need Grafana running locally. The following _docker-compose.yml_ can be used for this purpose:

```yml
services:
  grafana:
    image: teslamate/grafana:latest
    environment:
      - DATABASE_USER=postgres
      - DATABASE_PASS=postgres
      - DATABASE_NAME=teslamate_dev
      - DATABASE_HOST=host.docker.internal
    ports:
      - 3000:3000
    volumes:
      - grafana-data:/var/lib/grafana

volumes:
  grafana-data:
```

_(on Linux use the actual IP address of the host as `DATABASE_HOST`instead of `host.docker.internal`)_

Then build the image with `make grafana` and run the container via `docker compose up grafana`.

Access the Grafana at [http://localhost:3000](http://localhost:3000) and sign in with the default user `admin` and password `admin`.

Then edit the respective dashboard(s) locally. To export a dashboard hit the 'Save' button and select `Save JSON to file`. The final JSON file belongs in the directory `./grafana/dashboards/`. To apply the changes rebuild the image and start the container.

When making larger changes to Grafana Dashboards please include updated screenshots (1920x1080 @ x2, Grafana running in Kiosk mode) in `./website/static/screenshots`. Ensure to blur sensitive information.

### Compact owned-car view

`grafana/dashboards/my-cars-48h.json` is an additive dashboard named **My cars — last 48 hours** (UID `my-cars-48h`). It compares **Aurora** on the left with **🍒💣** on the right, with matching metrics aligned row by row. Each column resolves its fixed car ID from its exact name, rather than guessing an installation-specific ID or using repeated rows. URL variables cannot select Darkstar. It does not delete Darkstar's history, change other dashboards, or set a global home dashboard. If either owned car is renamed in TeslaMate, update its exact-name selectors in the panel queries.

To install only this dashboard, sign in to your existing Grafana as an editor/admin and choose **Dashboards → New → Import**. Upload this JSON, keep UID `my-cars-48h`, select the existing TeslaMate folder, and import. The dashboard uses the existing PostgreSQL datasource UID `TeslaMate`, matching the other repository dashboards. If your installation uses a different UID, replace the datasource references in this JSON with that existing datasource UID before importing; do not create or change database users. If Grafana offers to overwrite an existing UID, cancel and inspect it first. Do not run a bulk dashboard restore or replace the Grafana image just to add this view.

The initial view shows both owned cars and **Last 48 hours**, with five-minute refresh and **America/Phoenix** (MST, UTC−7 year-round). Battery gauges use red below 20%, amber from 20%, and green from 40%. Blue/orange accents distinguish the cars; matching range, status/freshness, drive totals, charging totals, battery history, and recent-trip panels remain aligned. Range and freshness panels reuse their column's battery query via Grafana's built-in Dashboard datasource, avoiding extra latest-telemetry queries. Grafana stacks half-width panels on narrow screens; recent-trip tables can scroll horizontally.

Use the dashboard's **Light view** link (or append `?theme=light` to its URL) for a brighter view without changing global or account preferences. Verify both columns, freshness text, MST, the time range, and absence of query errors after importing. To update an existing copy, overwrite only UID `my-cars-48h` after confirming its title and folder.

- **Latest known battery:** battery percentage, rated-range estimate in miles, sample timestamp, and recorded state. This is intentionally independent of the history range. Reports over one hour old say **stale**; a sleeping car is not polled or woken. State is the last logged state/open event, not a live-connectivity guarantee. Percentage and range come from one sample; a missing range is not filled from older telemetry.
- **History and totals:** the time picker may shorten history, but SQL caps it at 48 hours and never includes future data. The battery plot keeps only the last sample per five-minute bucket; unreported buckets stay gaps. The positions query uses the existing non-streaming partial-index predicate, and charging is joined by session ID.
- **Drives and charging:** totals count completed events fully contained in the selected window, once per trip/session. **Not included (ongoing / boundary)** makes omitted open or boundary-crossing events visible; their full distance, energy, duration, or cost is not misattributed to this window. These are not prorated wall-clock totals. Missing measurements show **Unknown**. Cost is USD and says **Not fully priced** unless every included charge has a cost; recorded free sessions remain $0. No completed sessions gives zero completed-session totals.
- **Recent trips:** at most five completed trips, with MST start times, named route, miles, and minutes. No street coordinates, VINs, or full addresses are displayed.

Run the focused checks from the repository root with `node --test grafana/test/my-cars-48h.test.mjs` after installing the existing locked mobile development dependencies (`npm ci --prefix mobile --ignore-scripts`, if not already present). They execute the actual dashboard SQL on embedded PostgreSQL with synthetic data, including stale/missing telemetry, ownership filtering, window boundaries, duplicate samples, and incomplete prices. This is not a substitute for checking query plans and rendering on the live database. No migration or additional production index is installed by this dashboard.

### Grafana VS Code Extension

The Grafana VS Code extension allows you to open Grafana dashboards as JSON files in VS Code, and preview them live with data from a Grafana instance of your choice.

- Open a Grafana dashboard JSON file
- Start a live preview of that dashboard inside VS Code, connected to live data from a Grafana instance of your choice
- Edit the dashboard in the preview, using the normal Grafana dashboard editor UI
- From the editor UI, save the updated dashboard back to the original JSON file

see: [grafana-vs-code-extension](https://github.com/grafana/grafana-vs-code-extension)

## Best Practices

### Queries involving timestamp columns

Datetime values are currently stored in columns of type `timestamp`. [This is NOT recommended](https://wiki.postgresql.org/wiki/Don't_Do_This#Don.27t_use_timestamp_.28without_time_zone.29_to_store_UTC_times).

While [Grafana macros](https://grafana.com/docs/grafana/latest/datasources/postgres/#macros) like `$__timeFilter` & `$__timeGroup` are working PostgreSQL functions like `DATE_TRUNC()` require additional treatment.

Grafana is not setting the PostgreSQL session timezone. To ensure truncation is done with respect to the Grafana timezone setting set the [optional time_zone argument](https://www.postgresql.org/docs/current/functions-datetime.html#FUNCTIONS-DATETIME-TRUNC) for `DATE_TRUNC()`.

```sql
DATE_TRUNC('day', TIMEZONE('UTC', date), '$__timezone')
```

In addition ensure to compare either values with or without time zone.

### Streaming API data / positions table usage in dashboard queries

When Streaming API is enabled roughly 1 GB of data is gathered per car and 30.000km. Most of that data (95+ percent) is stored in positions table. For optimal dashboard performance these recommendations should be followed:

- only query positions table when really needed
- if data in 15 second intervals is sufficient consider excluding streaming data by adding `ideal_battery_range_km IS NOT NULL and car_id = $car_id` as WHERE conditions

Before opening pull requests please diagnose index usage & query performance by making use of `EXPLAIN ANALYZE`.

### Enable _pg_stat_statements_ to collect query statistics

To quickly identify performance bottlenecks we encourage all contributors to enable the pg_stat_statements extension in their instance. For docker based installs you can follow these steps:

- Enable the pg_stat_statements module

  ```yml
  services:
    database:
      image: postgres:17
      ...
      command: postgres -c shared_preload_libraries=pg_stat_statements
      ...
  ```

- Create Extension to enable `pg_stat_statements` view

  ```sql
  CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
  ```

- Identify potentially slow queries (mean_exec_time)

  ```sql
  SELECT query, calls, mean_exec_time, total_exec_time FROM pg_stat_statements ORDER BY mean_exec_time DESC LIMIT 10;
  ```

- Identify frequently executed queries (calls)

  ```sql
  SELECT query, calls, mean_exec_time, total_exec_time FROM pg_stat_statements ORDER BY calls DESC LIMIT 10;
  ```

Additional details about pg_stat_statements can be found [here](https://www.postgresql.org/docs/current/pgstatstatements.html)

## Entity Relationship Model (ERM)

import useBaseUrl from '@docusaurus/useBaseUrl';

<img alt="Entity Relationship Model" src={useBaseUrl('img/entity_relationship_model.png')} />
