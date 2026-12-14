# TIME TABLE — Automated Timetable Conflict Detector

A complete timetable workspace with a burgundy-and-gold ledger design. It manages
teachers, classrooms, courses, the bell schedule and the weekly timetable, then
detects **teacher clashes**, **room clashes** and **class-section clashes** as soon
as they are created.

![Conflict report](preview/api-conflicts.jpg)

| Timetable with clashing cells | Mobile clash report |
| --- | --- |
| ![Timetable clashes](preview/api-timetable-clashes.jpg) | ![Mobile conflicts](preview/api-conflicts-mobile.jpg) |

The screenshots above are the real app running against MySQL (`preview/`).

Two ways to run it:

| Mode | Storage | How |
| --- | --- | --- |
| **Full stack** (recommended) | MySQL 8 via JDBC | `backend/start.ps1` — accounts and timetables survive restarts and work across browsers |
| Static preview | Browser `localStorage` | Open `index.html` directly (`file://`) — no server needed |

---

## Quick start (full stack)

Requirements: Windows, MySQL Server 8.x installed, JDK 21+ on `PATH`.

```powershell
cd backend
powershell -ExecutionPolicy Bypass -File start.ps1
```

<<<<<<< HEAD
The script:
=======
Run the model regression checks (no test framework required):

```sh
javac *.java
java TimetableManagerTest
```

For the browser interface:
>>>>>>> a83964218ddece369f8d9381bd0fc8bdd6157c57

1. Starts a **portable MySQL instance** on `127.0.0.1:3307` using the data
   directory in `backend/mysql/data` (created on first run, separate from your
   normal MySQL service and port).
2. Creates the `timetable` database and the `timetable` app account, then applies
   `schema.sql`.
3. Compiles the Java sources when they are newer than the classes.
4. Starts the HTTP server on **http://127.0.0.1:8090/** and opens it.

Stop everything with:

```powershell
cd backend
powershell -ExecutionPolicy Bypass -File stop.ps1
```

The Java server prints its URL, static directory and database target on start.
Logs are written next to the scripts (`server.out.log`, `server.err.log`,
`mysql/server.err.log`).

### Ports and credentials

| Setting | Default | Environment override |
| --- | --- | --- |
| Web port | `8090` | `TT_PORT` |
| MySQL port | `3307` | `TT_DB_PORT` |
| Database | `timetable` | `TT_DB_NAME` |
| App user | `timetable` | `TT_DB_USER` |
| App password | `timetable_dev_pw` | `TT_DB_PASSWORD` |

`backend/mysql/data` is a **local development database**. Its `root` account has
no password and it only listens on `127.0.0.1`. Do not expose it to a network.
The app account is recreated/aligned every time `start.ps1` runs.

### Using an existing MySQL server instead

If you already have MySQL running (for example the MySQL80 service on port 3306),
create the database + user once, then start the Java server with matching env
vars. Change the password in both places.

```sql
CREATE DATABASE timetable CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'timetable'@'%' IDENTIFIED BY 'timetable_dev_pw';
GRANT ALL PRIVILEGES ON timetable.* TO 'timetable'@'%';
FLUSH PRIVILEGES;
```

```powershell
cd backend
$env:TT_DB_PORT = '3306'
# optional: $env:TT_DB_PASSWORD = 'your-password'
java -cp "build\classes;lib\*" timetable.Server
```

The server runs `schema.sql` automatically on startup, so the tables are created
for you.

---

## What the workspace does

- **Overview** — live counts for teachers, rooms, courses, classes and clashes,
  plus a conflict summary and setup checklist.
- **Teachers / Classrooms / Courses** — add, edit and delete entities. Deleting a
  teacher, room or course cascades to the affected timetable entries.
- **Time Slots** — start time, period length, number of periods and active days.
  Shrinking the day removes timetable entries outside the new range and reports
  how many were removed.
- **Timetable** — a clickable week grid. A cell can hold several classes. Every
  clashing cell is tinted red, flagged with `!`, and announced in its accessible
  label.
- **Conflicts** — the same engine, presented as a report:
  - summary of teacher / room / class counts,
  - one card per day + period + resource,
  - every card leads with the clash (“Room 101 is double-booked”),
  - **Open slot** jumps straight to that timetable cell and opens the entry
    manager so the clash can be fixed immediately.

The sample week deliberately contains one teacher clash and two room clashes so
the detector can be seen working, and a second user's workspace stays completely
separate.

### Conflict rules

An entry clashes when the same **teacher**, **room** or **class section** appears
more than once in the same **day + period**. The browser engine
(`js/store.js`) and the Java engine (`ConflictDetector.java`) implement identical
rules, so the report matches whichever layer computes it.

---

## Architecture

```
index.html / login.html / signup.html / dashboard.html
css/     landing.css, auth.css, dashboard.css
js/      api-config.js, auth.js, store.js, dashboard.js, landing.js, login.js, signup.js
backend/
  src/timetable/
    Server.java           Java 21 HttpServer: static files + JSON API
    Db.java               JDBC persistence, validation, sample seeding
    Models.java           JSON/JDBC data objects
    ConflictDetector.java authoritative clash engine
    Passwords.java        PBKDF2-HMAC-SHA256 password hashing
  schema.sql              MySQL 8 schema
  lib/                    MySQL Connector/J + Gson
  start.ps1 / stop.ps1    one-command stack
```

The front end normally runs against `localStorage`. When the Java server serves
it, `/js/api-config.js` sets `TT_API_MODE = true` and the exact same pages call
the JSON API with an HttpOnly session cookie. No page-specific backend code is
needed. The top bar shows **MySQL synced** / **Saving…** / **Saved locally** so
the storage state is visible.

### HTTP API

All workspace routes require the session cookie created by signup/login.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Service + database connectivity |
| `POST` | `/api/auth/signup` | `{name, email, password}` → user + cookie |
| `POST` | `/api/auth/login` | `{email, password}` → user + cookie |
| `POST` | `/api/auth/logout` | Destroy session |
| `GET` | `/api/auth/me` | Current user |
| `GET` | `/api/workspace` | Full workspace |
| `PUT` | `/api/workspace` | Validate + replace workspace in one transaction |
| `POST` | `/api/workspace/sample` | Seed the sample week (empty workspace only) |
| `GET` | `/api/conflicts` | Server-computed conflict groups |

Passwords are stored as PBKDF2-HMAC-SHA256 hashes with per-user salts. Sessions
are 30 days, stored in MySQL and sent as `HttpOnly; SameSite=Lax` cookies.
Workspace payloads are validated and clamped server-side, and saves are
transactional.

---

## Manual development

```powershell
cd backend
javac -encoding UTF-8 -cp "lib\*" -d build\classes src\timetable\*.java
java -cp "build\classes;lib\*" timetable.Server
```

Set `TT_STATIC_DIR` if the server is not started from the `backend` folder (or a
child/parent of the site root). Optional system properties: `-Dtt.static=...`,
`-Dtt.schema=...`.

## Static preview

Opening `index.html` directly works without Java or MySQL. Accounts and the
workspace live in `localStorage` for that browser. This is the fastest way to
look at the design, but the data is not shared between browsers or machines.
