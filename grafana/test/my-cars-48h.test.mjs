import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

// Reuse the repository's existing embedded PostgreSQL test dependency.
const require = createRequire(
  new URL("../../mobile/package.json", import.meta.url),
);
const { PGlite } = require("@electric-sql/pglite");
const dashboard = JSON.parse(
  await readFile(
    new URL("../dashboards/my-cars-48h.json", import.meta.url),
    "utf8",
  ),
);
const now = "2026-12-10T18:00:00Z";
const from = "2026-12-08T18:00:00Z";
const queries = new Map(
  dashboard.panels
    .filter((panel) => panel.targets?.[0]?.rawSql)
    .map((panel) => [panel.id, panel.targets[0].rawSql]),
);

function sql(id, car = 1, start = from, end = now) {
  return queries
    .get(id)
    .replaceAll("(SELECT id FROM cars WHERE name = 'Aurora')", String(car))
    .replaceAll("$__timeFrom()", `'${start}'`)
    .replaceAll("$__timeTo()", `'${end}'`)
    .replaceAll("now()", `timestamptz '${now}'`);
}

async function fixture(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    SET TIME ZONE 'Pacific/Auckland';
    CREATE TABLE cars (id int PRIMARY KEY, name text);
    CREATE TABLE positions (id int PRIMARY KEY, car_id int, date timestamp,
      battery_level int, ideal_battery_range_km numeric, rated_battery_range_km numeric);
    CREATE INDEX ON positions (car_id, date, (ideal_battery_range_km IS NOT NULL))
      WHERE ideal_battery_range_km IS NOT NULL;
    CREATE TABLE states (id int PRIMARY KEY, car_id int, state text, start_date timestamp);
    CREATE TABLE charges (id int PRIMARY KEY, charging_process_id int, date timestamp,
      battery_level int, rated_battery_range_km numeric);
    CREATE INDEX ON charges (charging_process_id);
    CREATE INDEX ON charges (date);
    CREATE TABLE charging_processes (id int PRIMARY KEY, car_id int, start_date timestamp,
      end_date timestamp, charge_energy_added numeric, duration_min int, cost numeric);
    CREATE INDEX ON charging_processes (car_id);
    CREATE TABLE drives (id int PRIMARY KEY, car_id int, start_date timestamp, end_date timestamp,
      distance double precision, duration_min int, start_geofence_id int, end_geofence_id int,
      start_address_id int, end_address_id int);
    CREATE TABLE geofences (id int PRIMARY KEY, name text);
    CREATE TABLE addresses (id int PRIMARY KEY, name text, city text);
    INSERT INTO cars VALUES (1,'Aurora'), (2,'🍒💣'), (3,'Darkstar'), (4,'Other car');
    INSERT INTO geofences VALUES (1,'Home'), (2,'Work');
    INSERT INTO states VALUES
      (1,1,'online','2026-12-10 13:00'), (2,2,'asleep','2026-12-01 10:00');
    INSERT INTO positions VALUES
      (1,1,'2026-12-10 14:01',55,200,160.9344),
      (2,1,'2026-12-10 15:00',30,NULL,100),
      (3,1,'2026-12-10 20:00',99,300,300),
      (4,2,'2026-12-01 10:00',60,200,200),
      (5,3,'2026-12-10 17:00',80,300,300);
    INSERT INTO charging_processes VALUES
      (10,1,'2026-12-10 14:30','2026-12-10 15:10',10,40,2),
      (11,1,'2026-12-09 09:00','2026-12-09 10:00',20,60,NULL),
      (12,1,'2026-12-08 17:00','2026-12-08 19:00',100,120,50),
      (20,1,'2026-12-10 16:00',NULL,99,120,50),
      (30,2,'2026-12-01 11:00','2026-12-01 12:00',5,60,0),
      (40,3,'2026-12-10 09:00','2026-12-10 10:00',1000,60,1000);
    INSERT INTO charges VALUES
      (1,10,'2026-12-10 15:02',65,193.12128),
      (2,10,'2026-12-10 15:03',66,194.730624),
      (3,11,'2026-12-09 09:30',45,150),
      (4,30,'2026-12-01 12:00',70,NULL),
      (5,40,'2026-12-10 09:30',90,300);
    INSERT INTO drives (id,car_id,start_date,end_date,distance,duration_min,start_geofence_id,end_geofence_id) VALUES
      (1,1,'2026-12-09 02:00','2026-12-09 03:00',16.09344,60,1,2),
      (2,1,'2026-12-10 02:00','2026-12-10 02:30',32.18688,30,2,1),
      (3,1,'2026-12-08 17:00','2026-12-08 19:00',999,120,1,2),
      (4,1,'2026-12-10 17:00',NULL,999,60,1,2),
      (5,1,'2026-12-01 17:00','2026-12-01 18:00',999,60,1,2),
      (6,3,'2026-12-10 09:00','2026-12-10 10:00',999,60,1,2),
      (7,1,'2026-12-10 12:00','2026-12-10 11:00',999,60,1,2);
  `);
  return db;
}

test("dashboard pairs fixed car columns without overlaps and defaults to 48 hours in MST", () => {
  assert.equal(dashboard.uid, "my-cars-48h");
  assert.deepEqual(dashboard.time, { from: "now-48h", to: "now" });
  assert.equal(dashboard.timezone, "America/Phoenix");
  assert.equal(dashboard.refresh, "5m");
  assert.deepEqual(dashboard.templating.list, []);
  const battery = dashboard.panels.find((panel) => panel.id === 2);
  assert.equal(battery.type, "gauge");
  assert.equal(battery.options.reduceOptions.fields, "/^Battery$/");
  assert.equal(new Set(dashboard.panels.map((panel) => panel.id)).size, 14);
  assert.ok(dashboard.links[0].url.endsWith("?theme=light"));
  const panels = dashboard.panels;
  for (const panel of panels) {
    if (panel.targets[0].rawSql) {
      assert.equal(panel.datasource.uid, "TeslaMate");
      assert.match(queries.get(panel.id), /name IN \('Aurora', '🍒💣'\)/);
      assert.match(queries.get(panel.id), /id = \(SELECT id FROM cars WHERE name = '(Aurora|🍒💣)'\)/);
      assert.doesNotMatch(
        queries.get(panel.id),
        /\b(?:INSERT|UPDATE|DELETE|ALTER|DROP|CREATE)\b/i,
      );
    } else {
      assert.equal(panel.datasource.uid, "-- Dashboard --");
      assert.equal(panel.targets[0].panelId, panel.id < 100 ? 2 : 102);
      assert.equal(panel.type, "stat");
    }
    assert.ok(panel.gridPos.x + panel.gridPos.w <= 24);
    assert.ok(panel.gridPos.h >= 3);
    for (const other of panels.filter((candidate) => candidate.id > panel.id)) {
      const a = panel.gridPos;
      const b = other.gridPos;
      assert.ok(
        a.x + a.w <= b.x ||
          b.x + b.w <= a.x ||
          a.y + a.h <= b.y ||
          b.y + b.h <= a.y,
      );
    }
    for (const id of [2, 3, 4, 5, 6, 7, 8]) {
      const left = panels.find((panel) => panel.id === id);
      const right = panels.find((panel) => panel.id === id + 100);
      assert.deepEqual(left.gridPos, { ...right.gridPos, x: 0 });
      assert.equal(right.gridPos.x, 12);
      assert.equal(left.gridPos.w, 12);
      assert.match(left.title, /^Aurora · /);
      assert.match(right.title, /^🍒💣 · /);
    }
    assert.equal(panels.find((panel) => panel.id === 8).options.reduceOptions.fields,
      "/^(Last battery report|Recorded state)$/");
  }
  assert.match(queries.get(2), /ideal_battery_range_km IS NOT NULL/);
  assert.match(queries.get(3), /ideal_battery_range_km IS NOT NULL/);
  assert.match(queries.get(3), /p\.date >= b\.lo AND p\.date <= b\.hi/);
  assert.equal(
    dashboard.panels.find((panel) => panel.id === 3).fieldConfig.defaults.custom
      .spanNulls,
    false,
  );
});

test("fixed columns resolve owned car IDs and queries exclude traded/other cars", async (t) => {
  const db = await fixture(t);
  const fixedNow = (id) => queries.get(id).replaceAll("now()", `timestamptz '${now}'`);
  assert.equal((await db.query(fixedNow(2))).rows[0].Battery, 66);
  assert.equal((await db.query(fixedNow(102))).rows[0].Battery, 70);
  for (const car of [3, 4]) {
    assert.equal((await db.query(sql(2, car))).rows.length, 0);
    assert.ok(
      (await db.query(sql(3, car))).rows.every((row) => row.Charge === null),
    );
    assert.equal((await db.query(sql(4, car))).rows[0].Trips, 0);
    assert.equal((await db.query(sql(5, car))).rows[0].Sessions, 0);
    assert.equal((await db.query(sql(6, car))).rows.length, 0);
  }
});

test("right-hand metrics execute the same bounded reports for Cherry only", async (t) => {
  const db = await fixture(t);
  for (const id of [2, 3, 4, 5, 6]) {
    assert.deepEqual(
      (await db.query(sql(id + 100, 2))).rows,
      (await db.query(sql(id, 2))).rows,
    );
  }
});

test("latest battery uses coherent charging sample, ignores future/streaming rows and survives an empty new session", async (t) => {
  const db = await fixture(t);
  const row = (await db.query(sql(2))).rows[0];
  assert.equal(row.Battery, 66);
  assert.ok(Math.abs(row["Rated range"] - 121) < 1e-8);
  assert.equal(row["Last battery report"], "12/10/2026 08:03 MST (stale)");
  assert.equal(row["Recorded state"], "Driving");
  const plan = (await db.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql(2)}`))
    .rows[0]["QUERY PLAN"][0].Plan;
  const chargeScans = [];
  function collect(node) {
    if (node["Relation Name"] === "charges") chargeScans.push(node);
    for (const child of node.Plans ?? []) collect(child);
  }
  collect(plan);
  assert.ok(chargeScans.length > 0);
  assert.ok(
    chargeScans.every((scan) => scan["Actual Loops"] <= 2),
    "probe only the empty newest session and the first session with telemetry",
  );
  await db.exec(
    "INSERT INTO positions VALUES (6,1,'2026-12-10 17:59',50,200,NULL)",
  );
  const next = (await db.query(sql(2))).rows[0];
  assert.equal(next.Battery, 50);
  assert.equal(next["Rated range"], null);
  assert.equal(next["Last battery report"], "12/10/2026 10:59 MST");
});

test("latest-known battery can predate history; no data and missing range stay explicit", async (t) => {
  const db = await fixture(t);
  const cherry = (await db.query(sql(2, 2))).rows[0];
  assert.equal(cherry.Battery, 70);
  assert.equal(cherry["Rated range"], null);
  assert.equal(cherry["Last battery report"], "12/01/2026 05:00 MST (stale)");
  assert.equal(cherry["Recorded state"], "Asleep");
  await db.exec(
    "DELETE FROM charges; DELETE FROM positions; DELETE FROM states; DELETE FROM drives; DELETE FROM charging_processes;",
  );
  const missing = (await db.query(sql(2, 2))).rows[0];
  assert.equal(missing.Battery, null);
  assert.equal(missing["Last battery report"], "No battery report");
  assert.equal(missing["Recorded state"], "Unknown");
});

test("battery series is bounded, deduplicated and leaves empty buckets as gaps", async (t) => {
  const db = await fixture(t);
  const rows = (await db.query(sql(3))).rows;
  assert.equal(rows.length, 577);
  assert.equal(
    new Set(rows.map((row) => row.time.toISOString())).size,
    rows.length,
  );
  const at = (date) =>
    rows.find((row) => row.time.toISOString() === date)?.Charge;
  assert.equal(at("2026-12-10T15:00:00.000Z"), 66);
  assert.equal(at("2026-12-10T14:00:00.000Z"), 55);
  assert.equal(at("2026-12-10T14:05:00.000Z"), null);
  assert.ok(
    (await db.query(sql(3, 2))).rows.every((row) => row.Charge === null),
  );
  assert.equal(
    (await db.query(sql(3, 1, "2026-01-01T00:00:00Z"))).rows.length,
    577,
  );
  assert.equal(
    (await db.query(sql(3, 1, "2026-12-11T00:00:00Z"))).rows.length,
    0,
  );
});

test("drive totals exclude crossing, ongoing and invalid events without multiplying joins", async (t) => {
  const db = await fixture(t);
  const row = (await db.query(sql(4))).rows[0];
  assert.equal(row.Trips, 2);
  assert.ok(Math.abs(row.Miles - 30) < 1e-8);
  assert.equal(row["Hours driving"], 1.5);
  assert.equal(row["Not included (ongoing / boundary)"], 2);
  const none = (await db.query(sql(4, 2))).rows[0];
  assert.equal(none.Trips, 0);
  assert.equal(none.Miles, 0);
  assert.equal(none["Hours driving"], 0);
  await db.exec(
    "UPDATE drives SET distance=NULL, duration_min=NULL WHERE id=2",
  );
  const incomplete = (await db.query(sql(4))).rows[0];
  assert.equal(incomplete.Trips, 2);
  assert.equal(incomplete.Miles, null);
  assert.equal(incomplete["Hours driving"], null);
});

test("charging totals use sessions once; partial cost is unknown, free is zero, crossing is excluded", async (t) => {
  const db = await fixture(t);
  const row = (await db.query(sql(5))).rows[0];
  assert.equal(row.Sessions, 2);
  assert.equal(row["Added energy"], 30);
  assert.ok(Math.abs(row["Hours charging"] - 100 / 60) < 1e-8);
  assert.equal(row["Cost (USD)"], null);
  assert.equal(row["Not included (ongoing / boundary)"], 2);
  await db.exec("UPDATE charging_processes SET cost=0 WHERE id=11");
  assert.equal((await db.query(sql(5))).rows[0]["Cost (USD)"], 2);
  await db.exec("UPDATE charging_processes SET cost=0 WHERE id=10");
  assert.equal((await db.query(sql(5))).rows[0]["Cost (USD)"], 0);
  const none = (await db.query(sql(5, 2))).rows[0];
  assert.equal(none.Sessions, 0);
  assert.equal(none["Added energy"], 0);
  await db.exec(
    "UPDATE charging_processes SET charge_energy_added=NULL, duration_min=NULL WHERE id=11",
  );
  assert.equal((await db.query(sql(5))).rows[0]["Added energy"], null);
  assert.equal((await db.query(sql(5))).rows[0]["Hours charging"], null);
});

test("recent trips agree with totals, use MST and remain limited to five", async (t) => {
  const db = await fixture(t);
  const rows = (await db.query(sql(6))).rows;
  assert.equal(rows.length, 2);
  assert.equal(rows[0]["Started (MST)"], "12/09 19:00 MST");
  assert.equal(rows[0].Route, "Work -> Home");
  assert.equal(rows[0].Minutes, 30);
  assert.ok(Math.abs(rows[0].Miles - 20) < 1e-8);
  await db.exec(`
    INSERT INTO drives (id,car_id,start_date,end_date,distance,duration_min)
    SELECT 10+n,1,'2026-12-10 08:00'::timestamp+n*interval '1 minute',
      '2026-12-10 08:01'::timestamp+n*interval '1 minute',1,1 FROM generate_series(1,8) n;
  `);
  assert.equal((await db.query(sql(6))).rows.length, 5);
  assert.equal((await db.query(sql(6))).rows[0].Route, "Unknown -> Unknown");
});
