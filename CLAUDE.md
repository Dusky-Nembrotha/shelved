# Shelved

A log of everything Charlie watches, reads and listens to. Node, SQLite, no
framework. Public repo: `Dusky-Nembrotha/shelved`.

## This folder IS the deployment

`shelved.service` runs `node server/index.js` straight out of here — there is
no separate live copy, unlike Adder ID or Trail Cameras. Port **4123**, with
`SHELVED_BASE_PATH=/media`, so the app is at
**http://localhost:4123/media/** — plain `/` returns an error, which is
correct and not a fault.

A front-end change is live as soon as `dist/` is rebuilt; the server only
serves the static bundle. **Restart only for `server/` changes.**

Reached from outside at `…ts.net:10000/media/`. That moved from `:443` on
14 Nov 2026 when Immich took the bare hostname.

## The database is the valuable part

`data/shelved.db` is real, personal, and not in git. Backups are its own:
`data/backups/shelved-YYYY-MM-DD.db`, **a fortnight of dailies plus one per
month**, thinned automatically by `server/lib/backup.js` (`KEEP_DAILY = 14`).

If a backup looks "missing", check that rule before assuming loss — on 13 Nov
a restore reported `shelved-2026-10-29.db` as not restored and it turned out
the app had thinned it on schedule, exactly as designed.

`*.db-wal` and `*.db-shm` are SQLite scratch files. **Never restore them from
a backup**; they are recreated and a stale one corrupts the database.

## npx and npm run work — but only since 16 Nov

`node_modules/.bin/` was completely empty for months, because the drive was
exFAT and npm could not create symlinks, so every tool had to be called by
full path. The drive is ext4 now and `node_modules` was reinstalled with
`npm ci`; `.bin/` has its 18 symlinks. Older notes telling you to call tools
by path are out of date.

## It is a PUBLIC repo

Everything committed is world-readable. The database is gitignored and must
stay that way.
