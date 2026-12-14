/* =========================================================
   TIME TABLE — workspace data layer (frontend prototype)
   ---------------------------------------------------------
   Holds teachers, classrooms, courses, time-slot settings and
   timetable entries in localStorage, and computes timetable
   conflicts (teacher / room / class double-booking).

   All page code talks to window.TTStore only. When the Java
   backend exists, these method bodies become fetch() calls —
   the UI does not need to change.
   ========================================================= */
(function (global) {
  'use strict';

  var KEY = 'tt_workspace_v1';
  var PENDING_KEY = 'tt_workspace_pending_v1';
  var DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  var DAYS_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  var API = !!(global.TT_API_MODE && typeof global.fetch === 'function');
  var API_BASE = global.TT_API_BASE || '/api';
  var memoryRaw = null;
  var syncTimer = null;
  var syncInFlight = null;
  var syncAgain = false;
  var syncRevision = 0;
  var retryTimer = null;
  var retryDelay = 4000;

  function storageGet(key) {
    try { return global.localStorage.getItem(key); } catch (e) { return null; }
  }

  function storageSet(key, value) {
    try { global.localStorage.setItem(key, value); } catch (e) { /* memory fallback below */ }
  }

  function storageRemove(key) {
    try { global.localStorage.removeItem(key); } catch (e) { /* ignore */ }
  }

  function api(method, path, body) {
    var init = {
      method: method,
      credentials: 'same-origin',
      headers: { 'Accept': 'application/json' }
    };
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    return global.fetch(API_BASE + path, init).then(function (response) {
      return response.text().then(function (text) {
        var data = {};
        try { data = text ? JSON.parse(text) : {}; } catch (e) { data = {}; }
        data.status = response.status;
        return data;
      });
    });
  }

  function announce(state, detail) {
    try {
      global.document.dispatchEvent(new global.CustomEvent('tt-sync', {
        detail: { state: state, detail: detail || null }
      }));
    } catch (e) { /* no DOM (unit-style use) */ }
  }

  function markDirty() {
    storageSet(PENDING_KEY, '1');
  }

  function scheduleRetry() {
    if (!API || retryTimer) return;
    retryTimer = global.setTimeout(function () {
      retryTimer = null;
      if (storageGet(PENDING_KEY) === '1') pushNow();
    }, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 30000);
  }

  function pushNow() {
    if (!API) return Promise.resolve();
    if (syncInFlight) {
      syncAgain = true;
      return syncInFlight;
    }

    announce('saving');
    var revision = syncRevision;
    var snapshot = clone(read());
    syncInFlight = api('PUT', '/workspace', { workspace: snapshot }).then(function (res) {
      if (res && res.ok && res.workspace) {
        retryDelay = 4000;
        if (revision === syncRevision) {
          writeRaw(JSON.stringify(res.workspace));
          storageRemove(PENDING_KEY);
        }
        announce(revision === syncRevision ? 'saved' : 'saving');
      } else {
        announce('error', res && res.code ? res.code : 'save');
        /* A 401 means the session ended; the dashboard handles that itself. */
        if (!res || res.status !== 401) scheduleRetry();
      }
    }).catch(function () {
      announce('error', 'network');
      scheduleRetry();
    }).then(function () {
      syncInFlight = null;
      if (syncAgain) {
        syncAgain = false;
        return pushNow();
      }
    });

    return syncInFlight;
  }

  function scheduleSync() {
    if (!API) return;
    syncRevision++;
    markDirty();
    if (syncTimer) return;
    syncTimer = global.setTimeout(function () {
      syncTimer = null;
      pushNow();
    }, 80);
  }

  /* Called by the dashboard before it renders: pull the MySQL copy once. */
  function ready() {
    if (!API) return Promise.resolve(read());

    var pending = storageGet(PENDING_KEY) === '1';
    var local = read();
    var hasLocal = local.teachers.length || local.rooms.length ||
      local.courses.length || local.entries.length;

    if (pending && hasLocal) {
      /* A mutation was made offline or right before a reload; keep it and push. */
      pushNow();
      return Promise.resolve(local);
    }

    return api('GET', '/workspace').then(function (res) {
      if (res && res.ok && res.workspace) {
        writeRaw(JSON.stringify(res.workspace));
        announce('saved');
        return read();
      }
      if (res && res.status === 401) {
        var error = new Error('Not signed in');
        error.code = 'auth';
        throw error;
      }
      return local;
    }).catch(function (error) {
      if (error && error.code === 'auth') throw error;
      return local;
    });
  }

  function syncState() {
    if (!API) return 'local';
    if (storageGet(PENDING_KEY) === '1') return 'pending';
    return 'saved';
  }

  function uid(prefix) {
    return prefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function readRaw() {
    try { return global.localStorage.getItem(KEY); } catch (e) { return memoryRaw; }
  }

  function writeRaw(value) {
    try { global.localStorage.setItem(KEY, value); } catch (e) { memoryRaw = value; }
  }

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function clampInt(value, min, max, fallback) {
    var n = parseInt(value, 10);
    if (isNaN(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }

  function defaultSettings() {
    return {
      startTime: '08:00',
      periodMinutes: 60,
      periodCount: 6,
      days: [0, 1, 2, 3, 4]
    };
  }

  function blank() {
    return {
      version: 1,
      settings: defaultSettings(),
      teachers: [],
      rooms: [],
      courses: [],
      entries: []
    };
  }

  function normalizeSettings(raw) {
    var base = defaultSettings();
    if (!raw || typeof raw !== 'object') return base;
    var start = /^\d{2}:\d{2}$/.test(raw.startTime) ? raw.startTime : base.startTime;
    var days = Array.isArray(raw.days) && raw.days.length
      ? raw.days.filter(function (d) { return d >= 0 && d <= 6; })
      : base.days;
    return {
      startTime: start,
      periodMinutes: clampInt(raw.periodMinutes, 20, 180, base.periodMinutes),
      periodCount: clampInt(raw.periodCount, 1, 12, base.periodCount),
      days: days.length ? days : base.days
    };
  }

  function normalize(data) {
    var base = blank();
    if (!data || typeof data !== 'object') return base;
    base.settings = normalizeSettings(data.settings);

    if (Array.isArray(data.teachers)) {
      base.teachers = data.teachers.filter(function (t) {
        return t && t.id && typeof t.name === 'string' && t.name.trim();
      }).map(function (t) {
        return {
          id: String(t.id),
          name: String(t.name).trim(),
          department: String(t.department || '').trim(),
          email: String(t.email || '').trim()
        };
      });
    }

    if (Array.isArray(data.rooms)) {
      base.rooms = data.rooms.filter(function (r) {
        return r && r.id && typeof r.name === 'string' && r.name.trim();
      }).map(function (r) {
        return {
          id: String(r.id),
          name: String(r.name).trim(),
          capacity: clampInt(r.capacity, 0, 9999, 0),
          kind: String(r.kind || '').trim()
        };
      });
    }

    if (Array.isArray(data.courses)) {
      base.courses = data.courses.filter(function (c) {
        return c && c.id && typeof c.code === 'string' && c.code.trim();
      }).map(function (c) {
        return {
          id: String(c.id),
          code: String(c.code).trim().toUpperCase(),
          title: String(c.title || '').trim(),
          teacherId: c.teacherId ? String(c.teacherId) : '',
          weeklyPeriods: clampInt(c.weeklyPeriods, 1, 40, 3)
        };
      });
    }

    if (Array.isArray(data.entries)) {
      base.entries = data.entries.filter(function (e) {
        return e && e.id &&
          base.settings.days.indexOf(e.day) !== -1 &&
          e.period >= 0 && e.period < base.settings.periodCount;
      }).map(function (e) {
        return {
          id: String(e.id),
          day: e.day,
          period: e.period,
          section: String(e.section || '').trim(),
          courseId: String(e.courseId || ''),
          teacherId: String(e.teacherId || ''),
          roomId: String(e.roomId || '')
        };
      });
    }

    return base;
  }

  function read() {
    var raw = readRaw();
    if (!raw) return blank();
    try {
      return normalize(JSON.parse(raw));
    } catch (e) {
      return blank();
    }
  }

  function write(data) {
    writeRaw(JSON.stringify(data));
    scheduleSync();
  }

  /* ---------- lookups ---------- */
  function find(list, id) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i];
    }
    return null;
  }

  function teacherName(data, id) {
    var t = find(data.teachers, id);
    return t ? t.name : '';
  }

  function courseLabel(data, id) {
    var c = find(data.courses, id);
    return c ? c.code : '';
  }

  function validEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value || '').trim());
  }

  /* ---------- settings ---------- */
  function getSettings() {
    return read().settings;
  }

  function updateSettings(patch) {
    var data = read();
    var start = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(patch.startTime || ''))
      ? patch.startTime
      : data.settings.startTime;

    data.settings = {
      startTime: start,
      periodMinutes: clampInt(patch.periodMinutes, 20, 180, data.settings.periodMinutes),
      periodCount: clampInt(patch.periodCount, 1, 12, data.settings.periodCount),
      days: data.settings.days
    };

    var kept = [];
    var removed = 0;
    data.entries.forEach(function (entry) {
      if (entry.period < data.settings.periodCount) kept.push(entry);
      else removed++;
    });
    data.entries = kept;

    write(data);
    return { ok: true, removed: removed, settings: data.settings };
  }

  /* Build the week's period list: [{label, start, end, startMin, endMin}] */
  function slots(settings) {
    var s = settings || getSettings();
    var parts = s.startTime.split(':');
    var cursor = parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10);
    var list = [];
    for (var i = 0; i < s.periodCount; i++) {
      var end = cursor + s.periodMinutes;
      list.push({
        label: 'Period ' + (i + 1),
        start: pad(Math.floor(cursor / 60) % 24) + ':' + pad(cursor % 60),
        end: pad(Math.floor(end / 60) % 24) + ':' + pad(end % 60),
        startMin: cursor,
        endMin: end
      });
      cursor = end;
    }
    return list;
  }

  /* ---------- teachers ---------- */
  function addTeacher(input) {
    var name = String(input.name || '').trim().replace(/\s+/g, ' ');
    var email = String(input.email || '').trim();
    if (name.length < 2) return { ok: false, code: 'name' };
    if (email && !validEmail(email)) return { ok: false, code: 'email' };

    var data = read();
    var teacher = {
      id: uid('t'),
      name: name,
      department: String(input.department || '').trim(),
      email: email
    };
    data.teachers.push(teacher);
    write(data);
    return { ok: true, item: teacher };
  }

  function updateTeacher(id, patch) {
    var name = String(patch.name || '').trim().replace(/\s+/g, ' ');
    var email = String(patch.email || '').trim();
    if (name.length < 2) return { ok: false, code: 'name' };
    if (email && !validEmail(email)) return { ok: false, code: 'email' };

    var data = read();
    var teacher = find(data.teachers, id);
    if (!teacher) return { ok: false, code: 'missing' };

    teacher.name = name;
    teacher.department = String(patch.department || '').trim();
    teacher.email = email;
    write(data);
    return { ok: true, item: teacher };
  }

  function removeTeacher(id) {
    var data = read();
    var name = teacherName(data, id);
    data.teachers = data.teachers.filter(function (t) { return t.id !== id; });
    data.courses.forEach(function (c) { if (c.teacherId === id) c.teacherId = ''; });
    var before = data.entries.length;
    data.entries = data.entries.filter(function (e) { return e.teacherId !== id; });
    write(data);
    return { ok: true, name: name, removedEntries: before - data.entries.length };
  }

  /* ---------- rooms ---------- */
  function addRoom(input) {
    var name = String(input.name || '').trim().replace(/\s+/g, ' ');
    if (name.length < 1) return { ok: false, code: 'name' };

    var data = read();
    var room = {
      id: uid('r'),
      name: name,
      capacity: clampInt(input.capacity, 0, 9999, 0),
      kind: String(input.kind || '').trim()
    };
    data.rooms.push(room);
    write(data);
    return { ok: true, item: room };
  }

  function updateRoom(id, patch) {
    var name = String(patch.name || '').trim().replace(/\s+/g, ' ');
    if (name.length < 1) return { ok: false, code: 'name' };

    var data = read();
    var room = find(data.rooms, id);
    if (!room) return { ok: false, code: 'missing' };

    room.name = name;
    room.capacity = clampInt(patch.capacity, 0, 9999, 0);
    room.kind = String(patch.kind || '').trim();
    write(data);
    return { ok: true, item: room };
  }

  function removeRoom(id) {
    var data = read();
    var room = find(data.rooms, id);
    var before = data.entries.length;
    data.rooms = data.rooms.filter(function (r) { return r.id !== id; });
    data.entries = data.entries.filter(function (e) { return e.roomId !== id; });
    write(data);
    return { ok: true, name: room ? room.name : '', removedEntries: before - data.entries.length };
  }

  /* ---------- courses ---------- */
  function addCourse(input) {
    var code = String(input.code || '').trim().toUpperCase();
    var title = String(input.title || '').trim();
    if (!code) return { ok: false, code: 'code' };
    if (!title) return { ok: false, code: 'title' };

    var data = read();
    var teacherId = String(input.teacherId || '');
    if (teacherId && !find(data.teachers, teacherId)) teacherId = '';

    var course = {
      id: uid('c'),
      code: code,
      title: title,
      teacherId: teacherId,
      weeklyPeriods: clampInt(input.weeklyPeriods, 1, 40, 3)
    };
    data.courses.push(course);
    write(data);
    return { ok: true, item: course };
  }

  function updateCourse(id, patch) {
    var code = String(patch.code || '').trim().toUpperCase();
    var title = String(patch.title || '').trim();
    if (!code) return { ok: false, code: 'code' };
    if (!title) return { ok: false, code: 'title' };

    var data = read();
    var course = find(data.courses, id);
    if (!course) return { ok: false, code: 'missing' };

    var teacherId = String(patch.teacherId || '');
    if (teacherId && !find(data.teachers, teacherId)) teacherId = '';

    course.code = code;
    course.title = title;
    course.teacherId = teacherId;
    course.weeklyPeriods = clampInt(patch.weeklyPeriods, 1, 40, course.weeklyPeriods);
    write(data);
    return { ok: true, item: course };
  }

  function removeCourse(id) {
    var data = read();
    var course = find(data.courses, id);
    var before = data.entries.length;
    data.courses = data.courses.filter(function (c) { return c.id !== id; });
    data.entries = data.entries.filter(function (e) { return e.courseId !== id; });
    write(data);
    return { ok: true, code: course ? course.code : '', removedEntries: before - data.entries.length };
  }

  /* ---------- timetable entries ---------- */
  function addEntry(input) {
    var data = read();
    var section = String(input.section || '').trim().replace(/\s+/g, ' ');
    var courseId = String(input.courseId || '');
    var teacherId = String(input.teacherId || '');
    var roomId = String(input.roomId || '');
    var day = parseInt(input.day, 10);
    var period = parseInt(input.period, 10);

    if (!section) return { ok: false, code: 'section' };
    if (!find(data.courses, courseId)) return { ok: false, code: 'course' };
    if (!find(data.teachers, teacherId)) return { ok: false, code: 'teacher' };
    if (!find(data.rooms, roomId)) return { ok: false, code: 'room' };
    if (data.settings.days.indexOf(day) === -1) return { ok: false, code: 'day' };
    if (!(period >= 0 && period < data.settings.periodCount)) return { ok: false, code: 'period' };

    var duplicate = data.entries.some(function (e) {
      return e.day === day && e.period === period && e.section.toLowerCase() === section.toLowerCase() &&
        e.courseId === courseId && e.teacherId === teacherId && e.roomId === roomId;
    });
    if (duplicate) return { ok: false, code: 'duplicate' };

    var entry = {
      id: uid('e'),
      day: day,
      period: period,
      section: section,
      courseId: courseId,
      teacherId: teacherId,
      roomId: roomId
    };
    data.entries.push(entry);
    write(data);
    return { ok: true, item: entry };
  }

  function removeEntry(id) {
    var data = read();
    data.entries = data.entries.filter(function (e) { return e.id !== id; });
    write(data);
    return { ok: true };
  }

  function clearEntries() {
    var data = read();
    data.entries = [];
    write(data);
    return { ok: true };
  }

  /* ---------- conflicts ---------- */
  function computeConflicts(data) {
    data = data || read();
    var groups = {};

    function addKey(type, refId, entry) {
      if (!refId) return;
      var key = type + '|' + refId + '|' + entry.day + '|' + entry.period;
      if (!groups[key]) {
        groups[key] = { type: type, refId: refId, day: entry.day, period: entry.period, entries: [] };
      }
      groups[key].entries.push(entry);
    }

    data.entries.forEach(function (entry) {
      addKey('teacher', entry.teacherId, entry);
      addKey('room', entry.roomId, entry);
      addKey('section', entry.section ? entry.section.toLowerCase() : '', entry);
    });

    var conflicts = [];
    Object.keys(groups).forEach(function (key) {
      var group = groups[key];
      if (group.entries.length > 1) {
        if (group.type === 'section') {
          group.label = group.entries[0].section;
        } else if (group.type === 'teacher') {
          group.label = teacherName(data, group.refId);
        } else {
          var room = find(data.rooms, group.refId);
          group.label = room ? room.name : 'Room';
        }
        conflicts.push(group);
      }
    });

    conflicts.sort(function (a, b) {
      return a.day - b.day || a.period - b.period;
    });

    return conflicts;
  }

  function conflictEntryIds(data) {
    data = data || read();
    var ids = {};
    computeConflicts(data).forEach(function (conflict) {
      conflict.entries.forEach(function (entry) { ids[entry.id] = true; });
    });
    return ids;
  }

  /* ---------- sample data ---------- */
  function loadSample() {
    var current = read();
    if (current.teachers.length || current.rooms.length || current.courses.length || current.entries.length) {
      return { ok: false, code: 'not-empty' };
    }

    var data = blank();
    var t1 = { id: uid('t'), name: 'Ada Lovelace', department: 'Mathematics', email: 'ada@school.edu' };
    var t2 = { id: uid('t'), name: 'Alan Turing', department: 'Computer Science', email: 'alan@school.edu' };
    var t3 = { id: uid('t'), name: 'Grace Hopper', department: 'Physics', email: 'grace@school.edu' };

    var r1 = { id: uid('r'), name: 'Room 101', capacity: 40, kind: 'Lecture hall' };
    var r2 = { id: uid('r'), name: 'Lab A', capacity: 24, kind: 'Computer lab' };
    var r3 = { id: uid('r'), name: 'Room 202', capacity: 32, kind: 'Classroom' };

    var c1 = { id: uid('c'), code: 'MATH101', title: 'Algebra & Geometry', teacherId: t1.id, weeklyPeriods: 4 };
    var c2 = { id: uid('c'), code: 'CS201', title: 'Introduction to Programming', teacherId: t2.id, weeklyPeriods: 3 };
    var c3 = { id: uid('c'), code: 'PHY101', title: 'Mechanics', teacherId: t3.id, weeklyPeriods: 3 };
    var c4 = { id: uid('c'), code: 'CS202', title: 'Data Structures', teacherId: t2.id, weeklyPeriods: 3 };

    data.teachers = [t1, t2, t3];
    data.rooms = [r1, r2, r3];
    data.courses = [c1, c2, c3, c4];

    function entry(day, period, section, course, teacher, room) {
      return {
        id: uid('e'), day: day, period: period, section: section,
        courseId: course.id, teacherId: teacher.id, roomId: room.id
      };
    }

    data.entries = [
      /* Monday */
      entry(0, 0, 'CS-A', c1, t1, r1),
      entry(0, 0, 'CS-B', c2, t2, r1),   // room conflict: Room 101
      entry(0, 1, 'CS-A', c1, t1, r1),
      entry(0, 1, 'CS-C', c3, t3, r3),
      entry(0, 2, 'CS-A', c1, t1, r2),
      entry(0, 2, 'CS-D', c4, t2, r3),
      entry(0, 3, 'CS-B', c1, t1, r3),
      entry(0, 3, 'CS-C', c1, t1, r1),   // teacher conflict: Ada Lovelace
      /* Tuesday */
      entry(1, 0, 'CS-B', c2, t2, r1),
      entry(1, 0, 'CS-C', c3, t3, r1),   // room conflict: Room 101
      entry(1, 1, 'CS-A', c3, t3, r2),
      /* Wednesday */
      entry(2, 0, 'CS-C', c1, t1, r3),
      entry(2, 0, 'CS-D', c4, t2, r2),
      /* Thursday */
      entry(3, 1, 'CS-A', c2, t2, r2),
      entry(3, 2, 'CS-B', c3, t3, r3)
    ];

    write(data);
    return { ok: true, conflicts: computeConflicts(data).length };
  }

  global.TTStore = {
    DAYS: DAYS,
    DAYS_SHORT: DAYS_SHORT,
    getData: function () { return clone(read()); },
    getSettings: getSettings,
    slots: slots,
    updateSettings: updateSettings,

    addTeacher: addTeacher,
    updateTeacher: updateTeacher,
    removeTeacher: removeTeacher,

    addRoom: addRoom,
    updateRoom: updateRoom,
    removeRoom: removeRoom,

    addCourse: addCourse,
    updateCourse: updateCourse,
    removeCourse: removeCourse,

    addEntry: addEntry,
    removeEntry: removeEntry,
    clearEntries: clearEntries,

    getConflicts: function () { return computeConflicts(); },
    conflictEntryIds: function () { return conflictEntryIds(); },
    teacherName: function (id) { return teacherName(read(), id); },

    loadSample: loadSample,

    /* backend bridge */
    apiMode: API,
    ready: ready,
    pushNow: pushNow,
    syncState: syncState
  };
})(window);
