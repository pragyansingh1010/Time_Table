/* =========================================
   Workspace — sections, forms and the
   timetable / conflict views. All data comes
   from window.TTStore (see js/store.js).
   ========================================= */
(function () {
  'use strict';

  if (!window.TTAuth || !window.TTStore) return;

  var user = TTAuth.currentUser();
  if (!user && !TTAuth.apiMode) {
    window.location.replace('login.html');
    return;
  }

  var TTStore = window.TTStore;
  var esc = TTAuth.escapeHtml;
  var VIEWS = ['overview', 'teachers', 'rooms', 'courses', 'slots', 'timetable', 'conflicts'];

  var els = {};
  [
    'greeting', 'avatar', 'userName', 'userEmail', 'sessionLine', 'logoutBtn', 'syncStatus',
    'statTeachers', 'statRooms', 'statCourses', 'statEntries', 'statConflicts',
    'statConflictCard', 'statConflictNote', 'overviewConflicts', 'overviewChecklist',
    'sampleBtn', 'sampleHint', 'conflictBadge', 'conflictCountPill', 'conflictList',
    'teacherCount', 'teacherForm', 'teacherId', 'teacherName', 'teacherDept',
    'teacherEmail', 'teacherHint', 'teacherSubmit', 'teacherCancel', 'teacherFormTitle',
    'teacherList', 'roomCount', 'roomForm', 'roomId', 'roomName', 'roomCapacity',
    'roomKind', 'roomHint', 'roomSubmit', 'roomCancel', 'roomFormTitle', 'roomList',
    'courseCount', 'courseForm', 'courseId', 'courseCode', 'courseTitle', 'courseWeekly',
    'courseTeacher', 'courseHint', 'courseSubmit', 'courseCancel', 'courseFormTitle',
    'courseList', 'courseTeacherEmpty', 'slotCount', 'slotForm', 'slotStart', 'slotMinutes',
    'slotCountInput', 'slotHint', 'slotPreview', 'ttEntryCount', 'ttGrid', 'setupBanner',
    'setupBannerText', 'clearEntriesBtn', 'entryModal', 'entryModalTitle', 'entryModalSub',
    'entryModalClose', 'entryExisting', 'entryForm', 'entrySection', 'entryCourse',
    'entryTeacher', 'entryRoom', 'entryHint', 'toast'
  ].forEach(function (id) { els[id] = document.getElementById(id); });

  var data = TTStore.getData();
  var conflicts = [];
  var conflictIds = {};
  var currentView = 'overview';
  var editing = { teacher: null, room: null, course: null };
  var entryCell = null;
  var lastFocus = null;
  var toastTimer = null;

  /* ---------- small helpers ---------- */
  function find(list, id) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i];
    }
    return null;
  }

  function initials(name) {
    var parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    var out = '';
    for (var i = 0; i < parts.length && i < 2; i++) out += parts[i].charAt(0).toUpperCase();
    return out || '?';
  }

  function firstName(name) {
    return String(name || '').trim().split(/\s+/)[0] || '';
  }

  function hasData(d) {
    return !!(d.teachers.length || d.rooms.length || d.courses.length || d.entries.length);
  }

  function showHint(el, text, tone) {
    if (!el) return;
    el.textContent = text;
    el.className = 'form-hint' + (tone ? ' is-' + tone : '');
    el.hidden = false;
  }

  function hideHint(el) {
    if (!el) return;
    el.hidden = true;
    el.textContent = '';
    el.className = 'form-hint';
  }

  function toast(message, tone) {
    window.clearTimeout(toastTimer);
    els.toast.textContent = message;
    els.toast.className = 'toast' + (tone ? ' is-' + tone : '');
    els.toast.hidden = false;
    toastTimer = window.setTimeout(function () {
      els.toast.hidden = true;
    }, 3000);
  }

  function emptyState(html) {
    return '<div class="empty-state">' + html + '</div>';
  }

  function entityRow(opts) {
    return '<div class="entity">' +
      '<span class="entity-avatar" aria-hidden="true">' + esc(opts.initial) + '</span>' +
      '<span class="entity-body">' +
        '<span class="entity-name">' + esc(opts.name) + '</span>' +
        '<span class="entity-meta">' + esc(opts.meta) + '</span>' +
      '</span>' +
      '<span class="entity-actions">' +
        '<button type="button" class="icon-btn" data-action="' + opts.editAction + '" data-id="' + esc(opts.id) + '">Edit</button>' +
        '<button type="button" class="icon-btn is-delete" data-action="' + opts.deleteAction + '" data-id="' + esc(opts.id) + '">Delete</button>' +
      '</span>' +
    '</div>';
  }

  function selectedAttr(value, wanted) {
    return String(value) === String(wanted) ? ' selected' : '';
  }

  /* ---------- rendering ---------- */
  function refresh() {
    data = TTStore.getData();
    conflicts = TTStore.getConflicts();
    conflictIds = TTStore.conflictEntryIds();

    renderOverview();
    renderTeachers();
    renderRooms();
    renderCourses();
    renderSlots();
    renderTimetable();
    renderConflicts();
    updateNavCounts();

    if (entryCell && !els.entryModal.hidden) renderEntryModal(false);
  }

  function updateNavCounts() {
    var n = conflicts.length;
    els.conflictBadge.textContent = n;
    els.conflictBadge.hidden = n === 0;
  }

  function renderOverview() {
    els.statTeachers.textContent = data.teachers.length;
    els.statRooms.textContent = data.rooms.length;
    els.statCourses.textContent = data.courses.length;
    els.statEntries.textContent = data.entries.length;

    var n = conflicts.length;
    els.statConflicts.textContent = n;
    els.statConflictCard.classList.toggle('is-alert', n > 0);
    els.statConflictNote.textContent = n === 0 ? 'All clear' : (n === 1 ? '1 clash found' : n + ' clashes found');

    if (!n) {
      els.overviewConflicts.innerHTML =
        '<div class="conflict-ok"><strong>No conflicts</strong>' +
        'Teachers, rooms and classes are each booked once per period.' +
        '</div>';
    } else {
      var rows = conflicts.slice(0, 3).map(function (c) {
        var slot = TTStore.slots(data.settings)[c.period];
        var typeLabel = c.type === 'teacher' ? 'Teacher' : (c.type === 'room' ? 'Room' : 'Class');
        var title = c.type === 'section'
          ? 'Class ' + c.label + ' is double-booked'
          : c.label + ' is double-booked';
        return '<div class="entity">' +
          '<span class="entity-avatar" aria-hidden="true">' + typeLabel.charAt(0) + '</span>' +
          '<span class="entity-body">' +
            '<span class="entity-name">' + esc(title) + '</span>' +
            '<span class="entity-meta">' + esc(TTStore.DAYS_SHORT[c.day]) + ' &middot; ' +
              esc(slot ? slot.label : 'Period ' + (c.period + 1)) + ' &middot; ' +
              esc(slot ? slot.start + '\u2013' + slot.end : '') + '</span>' +
          '</span>' +
        '</div>';
      }).join('');

      els.overviewConflicts.innerHTML = '<div class="entity-list">' + rows + '</div>';

      if (n > 3) {
        els.overviewConflicts.innerHTML +=
          '<p class="form-hint" style="margin-top:8px">+ ' + (n - 3) + ' more in the full report.</p>';
      }
    }

    var steps = [
      { done: data.teachers.length > 0, label: 'Add teaching staff', view: 'teachers' },
      { done: data.rooms.length > 0, label: 'Register your classrooms', view: 'rooms' },
      { done: data.courses.length > 0, label: 'Create your courses', view: 'courses' },
      { done: data.entries.length > 0, label: 'Schedule classes on the timetable', view: 'timetable' },
      { done: conflicts.length === 0 && data.entries.length > 0, label: 'Resolve every clash', view: 'conflicts' }
    ];

    els.overviewChecklist.innerHTML = '<ul class="checklist">' + steps.map(function (step) {
      return '<li class="' + (step.done ? 'is-done' : '') + '">' +
        '<span class="check-dot" aria-hidden="true">&#10003;</span>' +
        '<button type="button" class="linklike" data-go="' + step.view + '">' + esc(step.label) + '</button>' +
      '</li>';
    }).join('') + '</ul>';

    var empty = !hasData(data);
    els.sampleBtn.hidden = !empty;
    els.sampleHint.hidden = !empty;
  }

  function renderTeachers() {
    var n = data.teachers.length;
    els.teacherCount.textContent = n + (n === 1 ? ' teacher' : ' teachers');

    if (!n) {
      els.teacherList.innerHTML = emptyState('No teachers yet. Add the first one with the form beside this list.');
      return;
    }

    els.teacherList.innerHTML = data.teachers.map(function (t) {
      var meta = [t.department || 'No department', t.email].filter(Boolean).join(' \u00b7 ');
      return entityRow({
        id: t.id, initial: initials(t.name), name: t.name, meta: meta,
        editAction: 'edit-teacher', deleteAction: 'delete-teacher'
      });
    }).join('');
  }

  function renderRooms() {
    var n = data.rooms.length;
    els.roomCount.textContent = n + (n === 1 ? ' room' : ' rooms');

    if (!n) {
      els.roomList.innerHTML = emptyState('No classrooms yet. Add rooms, labs or halls with the form beside this list.');
      return;
    }

    els.roomList.innerHTML = data.rooms.map(function (r) {
      var meta = [
        r.capacity ? r.capacity + ' seats' : 'Seats not set',
        r.kind
      ].filter(Boolean).join(' \u00b7 ');
      return entityRow({
        id: r.id, initial: r.name.charAt(0).toUpperCase(), name: r.name, meta: meta,
        editAction: 'edit-room', deleteAction: 'delete-room'
      });
    }).join('');
  }

  function renderCourses() {
    var n = data.courses.length;
    els.courseCount.textContent = n + (n === 1 ? ' course' : ' courses');

    var keep = els.courseTeacher.value;
    var options = '<option value="">No teacher assigned</option>';
    data.teachers.forEach(function (t) {
      options += '<option value="' + esc(t.id) + '">' + esc(t.name) + '</option>';
    });
    els.courseTeacher.innerHTML = options;

    if (editing.course) {
      var editingCourse = find(data.courses, editing.course);
      if (editingCourse) keep = editingCourse.teacherId;
    }
    els.courseTeacher.value = keep;

    els.courseTeacherEmpty.hidden = data.teachers.length > 0;

    if (!n) {
      els.courseList.innerHTML = emptyState('No courses yet. Add a subject with the form beside this list.');
      return;
    }

    els.courseList.innerHTML = data.courses.map(function (c) {
      var teacher = find(data.teachers, c.teacherId);
      var meta = [
        teacher ? teacher.name : 'No teacher assigned',
        c.weeklyPeriods + ' period' + (c.weeklyPeriods === 1 ? '' : 's') + ' / week'
      ].join(' \u00b7 ');
      return entityRow({
        id: c.id, initial: c.code.charAt(0), name: c.code + ' \u00b7 ' + c.title, meta: meta,
        editAction: 'edit-course', deleteAction: 'delete-course'
      });
    }).join('');
  }

  function syncSlotInputs() {
    els.slotStart.value = data.settings.startTime;
    els.slotMinutes.value = data.settings.periodMinutes;
    els.slotCountInput.value = data.settings.periodCount;
  }

  function renderSlots() {
    var list = TTStore.slots(data.settings);
    els.slotCount.textContent = list.length + (list.length === 1 ? ' period' : ' periods');

    els.slotPreview.innerHTML = list.map(function (slot, i) {
      return '<li>' +
        '<span class="slot-num">' + (i + 1) + '</span>' +
        '<span>' + esc(slot.label) + '</span>' +
        '<span class="slot-time">' + esc(slot.start) + ' \u2013 ' + esc(slot.end) + '</span>' +
      '</li>';
    }).join('');
  }

  function entryChip(entry) {
    var course = find(data.courses, entry.courseId);
    var teacher = find(data.teachers, entry.teacherId);
    var room = find(data.rooms, entry.roomId);
    var clashing = !!conflictIds[entry.id];

    return '<span class="tt-chip' + (clashing ? ' is-conflict' : '') + '">' +
      '<span class="tt-section">' + esc(entry.section) + '</span>' +
      '<b>' + esc(course ? course.code : 'Unknown') + '</b>' +
      '<small>' + esc(firstName(teacher ? teacher.name : 'No teacher')) + ' \u00b7 ' +
        esc(room ? room.name : 'No room') + '</small>' +
    '</span>';
  }

  function renderTimetable() {
    var n = data.entries.length;
    els.ttEntryCount.textContent = n + (n === 1 ? ' class' : ' classes');
    els.clearEntriesBtn.disabled = n === 0;

    var missing = [];
    if (!data.teachers.length) missing.push('a teacher');
    if (!data.rooms.length) missing.push('a classroom');
    if (!data.courses.length) missing.push('a course');
    if (missing.length) {
      els.setupBanner.hidden = false;
      els.setupBannerText.textContent =
        'Before you schedule classes, add ' + missing.join(', ').replace(/, ([^,]*)$/, ' and $1') + '.';
    } else {
      els.setupBanner.hidden = true;
    }

    var slots = TTStore.slots(data.settings);
    var html = '<thead><tr><th scope="col">Period</th>';
    data.settings.days.forEach(function (day) {
      html += '<th scope="col">' + esc(TTStore.DAYS[day]) + '</th>';
    });
    html += '</tr></thead><tbody>';

    for (var p = 0; p < data.settings.periodCount; p++) {
      var slot = slots[p];
      html += '<tr>' +
        '<td class="tt-period"><strong>P' + (p + 1) + '</strong><span>' +
          esc(slot.start) + '<br>' + esc(slot.end) + '</span></td>';

      data.settings.days.forEach(function (day) {
        var list = data.entries.filter(function (e) {
          return e.day === day && e.period === p;
        }).sort(function (a, b) {
          return String(a.section).localeCompare(String(b.section));
        });

        var clashCount = list.filter(function (e) { return !!conflictIds[e.id]; }).length;
        var label = TTStore.DAYS[day] + ', ' + slot.label + ', ' +
          (list.length ? list.length + (list.length === 1 ? ' class' : ' classes') : 'empty') +
          (clashCount ? ', conflict in this slot' : '');
        var chips = list.map(entryChip).join('');

        html += '<td><button type="button" class="tt-cell' + (clashCount ? ' is-clash' : '') +
          '" data-day="' + day + '" data-period="' + p +
          '" aria-label="' + esc(label) + '">' +
          (clashCount ? '<span class="tt-clash-flag" aria-hidden="true">!</span>' : '') +
          (chips || '<span class="tt-empty" aria-hidden="true">+</span>') +
          '</button></td>';
      });

      html += '</tr>';
    }

    html += '</tbody>';
    els.ttGrid.innerHTML = html;
  }

  function conflictTypeLabel(type) {
    if (type === 'teacher') return { icon: 'T', text: 'Teacher conflict' };
    if (type === 'room') return { icon: 'R', text: 'Room conflict' };
    return { icon: 'C', text: 'Class conflict' };
  }

  function renderConflicts() {
    var n = conflicts.length;
    els.conflictCountPill.textContent = n + (n === 1 ? ' conflict' : ' conflicts');

    if (!n) {
      var empty = !hasData(data)
        ? '<p class="form-hint" style="margin-top:10px">The workspace is empty. ' +
          '<button type="button" class="linklike" data-sample>Load sample data</button> to see the detector in action.</p>'
        : '';
      els.conflictList.innerHTML =
        '<div class="conflict-ok"><strong>No conflicts detected</strong>' +
        'Every teacher, room and class group is booked only once per period.' +
        empty + '</div>';
      return;
    }

    var slots = TTStore.slots(data.settings);
    var counts = { teacher: 0, room: 0, section: 0 };
    conflicts.forEach(function (c) { counts[c.type] += 1; });

    var summary =
      '<div class="conflict-summary">' +
        '<span class="conflict-summary-item"><b>' + counts.teacher + '</b> teacher</span>' +
        '<span class="conflict-summary-item"><b>' + counts.room + '</b> room</span>' +
        '<span class="conflict-summary-item"><b>' + counts.section + '</b> class</span>' +
        '<span class="conflict-summary-note">Each group is one day and period where the same teacher, room or class is booked twice.</span>' +
      '</div>';

    els.conflictList.innerHTML = summary + conflicts.map(function (c) {
      var type = conflictTypeLabel(c.type);
      var slot = slots[c.period] || { start: '', end: '' };
      var title = c.type === 'section'
        ? 'Class ' + c.label + ' is double-booked'
        : c.label + ' is double-booked';

      var entriesHtml = c.entries.map(function (e) {
        var course = find(data.courses, e.courseId);
        var teacher = find(data.teachers, e.teacherId);
        var room = find(data.rooms, e.roomId);
        return '<li><span><strong>' + esc(e.section) + '</strong> &mdash; ' +
          esc(course ? course.code : 'Unknown course') + ' &middot; ' +
          esc(room ? room.name : 'No room') + ' &middot; ' +
          esc(teacher ? teacher.name : 'No teacher') + '</span>' +
          '<button type="button" class="icon-btn is-delete" data-remove-entry="' + esc(e.id) + '">Remove</button></li>';
      }).join('');

      return '<article class="conflict-card">' +
        '<div class="conflict-head">' +
          '<span class="conflict-type"><span aria-hidden="true">' + type.icon + '</span>' + type.text + '</span>' +
          '<span class="conflict-tools">' +
            '<span class="conflict-slot">' + esc(TTStore.DAYS_SHORT[c.day]) + ' &middot; Period ' + (c.period + 1) +
              ' &middot; ' + esc(slot.start) + '\u2013' + esc(slot.end) + '</span>' +
            '<button type="button" class="icon-btn conflict-review" data-review-day="' + c.day +
              '" data-review-period="' + c.period + '">Open slot</button>' +
          '</span>' +
        '</div>' +
        '<h3 class="conflict-title">' + esc(title) + '</h3>' +
        '<ul class="conflict-entries">' + entriesHtml + '</ul>' +
      '</article>';
    }).join('');
  }

  /* ---------- timetable modal ---------- */
  function entryLabel(entry) {
    var course = find(data.courses, entry.courseId);
    var teacher = find(data.teachers, entry.teacherId);
    var room = find(data.rooms, entry.roomId);
    return '<strong>' + esc(entry.section) + '</strong> \u2014 ' +
      esc(course ? course.code : 'Unknown course') + ' \u00b7 ' +
      esc(room ? room.name : 'No room') + ' \u00b7 ' +
      esc(teacher ? teacher.name : 'No teacher');
  }

  function renderEntryModal(resetHint) {
    if (!entryCell) return;

    var day = entryCell.day;
    var period = entryCell.period;
    var slot = TTStore.slots(data.settings)[period];

    els.entryModalTitle.textContent = TTStore.DAYS[day] + ' \u00b7 Period ' + (period + 1);
    els.entryModalSub.textContent = slot ? slot.start + ' \u2013 ' + slot.end : '';

    var rows = data.entries.filter(function (e) {
      return e.day === day && e.period === period;
    }).sort(function (a, b) {
      return String(a.section).localeCompare(String(b.section));
    });

    if (rows.length) {
      els.entryExisting.innerHTML = '<h3>Already scheduled</h3>' + rows.map(function (e) {
        return '<div class="modal-entry' + (conflictIds[e.id] ? ' is-conflict' : '') + '">' +
          '<span>' + entryLabel(e) + '</span>' +
          '<button type="button" class="icon-btn is-delete" data-remove-entry="' + esc(e.id) + '">Remove</button>' +
        '</div>';
      }).join('');
    } else {
      els.entryExisting.innerHTML = '';
    }

    var courseKeep = els.entryCourse.value;
    var teacherKeep = els.entryTeacher.value;
    var roomKeep = els.entryRoom.value;

    var courseOptions = '<option value="">Choose a course</option>';
    data.courses.forEach(function (c) {
      courseOptions += '<option value="' + esc(c.id) + '">' + esc(c.code + ' \u2013 ' + c.title) + '</option>';
    });
    els.entryCourse.innerHTML = courseOptions;

    if (!find(data.courses, courseKeep)) {
      courseKeep = data.courses.length ? data.courses[0].id : '';
    }
    els.entryCourse.value = courseKeep;

    var teacherOptions = '<option value="">Choose a teacher</option>';
    data.teachers.forEach(function (t) {
      teacherOptions += '<option value="' + esc(t.id) + '">' + esc(t.name) + '</option>';
    });
    els.entryTeacher.innerHTML = teacherOptions;

    var course = find(data.courses, courseKeep);
    var defaultTeacher = course && course.teacherId ? course.teacherId : '';
    if (!find(data.teachers, teacherKeep)) {
      teacherKeep = defaultTeacher || (data.teachers.length ? data.teachers[0].id : '');
    }
    els.entryTeacher.value = teacherKeep;

    var roomOptions = '<option value="">Choose a room</option>';
    data.rooms.forEach(function (r) {
      roomOptions += '<option value="' + esc(r.id) + '">' + esc(r.name) + '</option>';
    });
    els.entryRoom.innerHTML = roomOptions;

    if (!find(data.rooms, roomKeep)) {
      roomKeep = data.rooms.length ? data.rooms[0].id : '';
    }
    els.entryRoom.value = roomKeep;

    if (resetHint) {
      if (!data.courses.length || !data.teachers.length || !data.rooms.length) {
        showHint(els.entryHint, 'Add at least one teacher, one classroom and one course before scheduling a class.', 'error');
      } else {
        hideHint(els.entryHint);
      }
    }
  }

  function openEntryModal(day, period) {
    entryCell = { day: day, period: period };
    lastFocus = document.activeElement;
    renderEntryModal(true);
    els.entryModal.hidden = false;
    document.body.classList.add('no-scroll');
    els.entrySection.value = '';
    els.entrySection.focus();
  }

  function closeEntryModal() {
    if (els.entryModal.hidden) return;
    els.entryModal.hidden = true;
    document.body.classList.remove('no-scroll');
    entryCell = null;
    if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
    lastFocus = null;
  }

  /* ---------- entity actions ---------- */
  function resetTeacherForm() {
    editing.teacher = null;
    els.teacherId.value = '';
    els.teacherName.value = '';
    els.teacherDept.value = '';
    els.teacherEmail.value = '';
    els.teacherFormTitle.textContent = 'Add a teacher';
    els.teacherSubmit.textContent = 'Add teacher';
    els.teacherCancel.hidden = true;
    hideHint(els.teacherHint);
  }

  function resetRoomForm() {
    editing.room = null;
    els.roomId.value = '';
    els.roomName.value = '';
    els.roomCapacity.value = '';
    els.roomKind.value = '';
    els.roomFormTitle.textContent = 'Add a classroom';
    els.roomSubmit.textContent = 'Add classroom';
    els.roomCancel.hidden = true;
    hideHint(els.roomHint);
  }

  function resetCourseForm() {
    editing.course = null;
    els.courseId.value = '';
    els.courseCode.value = '';
    els.courseTitle.value = '';
    els.courseWeekly.value = '3';
    els.courseTeacher.value = '';
    els.courseFormTitle.textContent = 'Add a course';
    els.courseSubmit.textContent = 'Add course';
    els.courseCancel.hidden = true;
    hideHint(els.courseHint);
  }

  function startEditTeacher(id) {
    var t = find(data.teachers, id);
    if (!t) return;
    editing.teacher = id;
    els.teacherId.value = id;
    els.teacherName.value = t.name;
    els.teacherDept.value = t.department;
    els.teacherEmail.value = t.email;
    els.teacherFormTitle.textContent = 'Edit teacher';
    els.teacherSubmit.textContent = 'Save changes';
    els.teacherCancel.hidden = false;
    hideHint(els.teacherHint);
    els.teacherName.focus();
  }

  function startEditRoom(id) {
    var r = find(data.rooms, id);
    if (!r) return;
    editing.room = id;
    els.roomId.value = id;
    els.roomName.value = r.name;
    els.roomCapacity.value = r.capacity || '';
    els.roomKind.value = r.kind;
    els.roomFormTitle.textContent = 'Edit classroom';
    els.roomSubmit.textContent = 'Save changes';
    els.roomCancel.hidden = false;
    hideHint(els.roomHint);
    els.roomName.focus();
  }

  function startEditCourse(id) {
    var c = find(data.courses, id);
    if (!c) return;
    editing.course = id;
    els.courseId.value = id;
    els.courseCode.value = c.code;
    els.courseTitle.value = c.title;
    els.courseWeekly.value = c.weeklyPeriods;
    renderCourses();
    els.courseTeacher.value = c.teacherId;
    els.courseFormTitle.textContent = 'Edit course';
    els.courseSubmit.textContent = 'Save changes';
    els.courseCancel.hidden = false;
    hideHint(els.courseHint);
    els.courseCode.focus();
  }

  function deleteTeacher(id) {
    var t = find(data.teachers, id);
    if (!t) return;
    if (!window.confirm('Delete ' + t.name + '? Their courses will be unassigned and any timetable entries using them will be removed.')) return;
    var res = TTStore.removeTeacher(id);
    if (editing.teacher === id) resetTeacherForm();
    refresh();
    toast(t.name + ' deleted' + (res.removedEntries ? ' \u2014 ' + res.removedEntries + ' timetable entries removed.' : '.'), 'success');
  }

  function deleteRoom(id) {
    var r = find(data.rooms, id);
    if (!r) return;
    if (!window.confirm('Delete ' + r.name + '? Any timetable entries using this room will be removed.')) return;
    var res = TTStore.removeRoom(id);
    if (editing.room === id) resetRoomForm();
    refresh();
    toast(r.name + ' deleted' + (res.removedEntries ? ' \u2014 ' + res.removedEntries + ' timetable entries removed.' : '.'), 'success');
  }

  function deleteCourse(id) {
    var c = find(data.courses, id);
    if (!c) return;
    if (!window.confirm('Delete ' + c.code + '? Any timetable entries for this course will be removed.')) return;
    var res = TTStore.removeCourse(id);
    if (editing.course === id) resetCourseForm();
    refresh();
    toast(c.code + ' deleted' + (res.removedEntries ? ' \u2014 ' + res.removedEntries + ' timetable entries removed.' : '.'), 'success');
  }

  function onEntityAction(event) {
    var btn = event.target.closest('[data-action]');
    if (!btn) return;

    var id = btn.getAttribute('data-id');
    switch (btn.getAttribute('data-action')) {
      case 'edit-teacher': startEditTeacher(id); break;
      case 'delete-teacher': deleteTeacher(id); break;
      case 'edit-room': startEditRoom(id); break;
      case 'delete-room': deleteRoom(id); break;
      case 'edit-course': startEditCourse(id); break;
      case 'delete-course': deleteCourse(id); break;
    }
  }

  function removeEntry(id) {
    TTStore.removeEntry(id);
    refresh();
    toast('Timetable entry removed.', 'success');
  }

  function loadSample() {
    if (hasData(data)) {
      toast('Sample data can only be loaded into an empty workspace.', 'error');
      return;
    }
    var res = TTStore.loadSample();
    if (!res.ok) {
      toast('Sample data could not be loaded.', 'error');
      return;
    }
    refresh();
    toast('Sample week loaded \u2014 ' + res.conflicts + ' conflicts found.', res.conflicts ? 'error' : 'success');
  }

  /* ---------- navigation ---------- */
  function setView(name, updateHash) {
    if (VIEWS.indexOf(name) === -1) name = 'overview';
    currentView = name;

    document.querySelectorAll('.view').forEach(function (view) {
      view.hidden = view.getAttribute('data-view') !== name;
    });

    document.querySelectorAll('.ws-nav-btn').forEach(function (btn) {
      var active = btn.getAttribute('data-view') === name;
      btn.classList.toggle('is-active', active);
      if (active) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });

    if (updateHash !== false && window.location.hash !== '#' + name) {
      window.location.hash = name;
    }
  }

  /* ---------- user chrome ---------- */
  function updateUser() {
    var name = user.name || 'Teacher';
    els.userName.textContent = name;
    els.userEmail.textContent = user.email || '';
    els.avatar.textContent = initials(name).charAt(0);
    els.sessionLine.textContent = 'Signed in as ' + (user.email || name);
  }

  function renderSync(state) {
    if (!els.syncStatus) return;
    if (!TTStore.apiMode) {
      els.syncStatus.hidden = true;
      return;
    }
    els.syncStatus.hidden = false;
    els.syncStatus.classList.remove('is-saving', 'is-saved', 'is-error');
    if (state === 'saving' || state === 'pending') {
      els.syncStatus.classList.add('is-saving');
      els.syncStatus.textContent = 'Saving\u2026';
      els.syncStatus.title = 'Writing to the MySQL database';
    } else if (state === 'error') {
      els.syncStatus.classList.add('is-error');
      els.syncStatus.textContent = 'Saved locally';
      els.syncStatus.title = 'The server could not be reached. Changes are kept in this browser and retried automatically.';
    } else {
      els.syncStatus.classList.add('is-saved');
      els.syncStatus.textContent = 'MySQL synced';
      els.syncStatus.title = 'Every change is stored in the MySQL database';
    }
  }

  /* ---------- events ---------- */
  function bindEvents() {
    document.querySelectorAll('.ws-nav-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        setView(btn.getAttribute('data-view'));
      });
    });

    window.addEventListener('hashchange', function () {
      setView(window.location.hash.replace('#', ''), false);
    });

    document.addEventListener('click', function (event) {
      var go = event.target.closest('[data-go]');
      if (go) {
        event.preventDefault();
        setView(go.getAttribute('data-go'));
        return;
      }

      if (event.target.closest('[data-sample]')) {
        loadSample();
        return;
      }

      var review = event.target.closest('[data-review-day]');
      if (review) {
        var reviewDay = parseInt(review.getAttribute('data-review-day'), 10);
        var reviewPeriod = parseInt(review.getAttribute('data-review-period'), 10);
        setView('timetable');
        openEntryModal(reviewDay, reviewPeriod);
        return;
      }

      var removeBtn = event.target.closest('[data-remove-entry]');
      if (removeBtn) {
        removeEntry(removeBtn.getAttribute('data-remove-entry'));
        return;
      }

      onEntityAction(event);
    });

    /* teacher form */
    els.teacherForm.addEventListener('submit', function (event) {
      event.preventDefault();
      hideHint(els.teacherHint);
      var payload = {
        name: els.teacherName.value,
        department: els.teacherDept.value,
        email: els.teacherEmail.value
      };
      var res = editing.teacher
        ? TTStore.updateTeacher(editing.teacher, payload)
        : TTStore.addTeacher(payload);

      if (!res.ok) {
        showHint(els.teacherHint,
          res.code === 'email' ? 'Please enter a valid email address, or leave it blank.'
            : 'Please enter the teacher\u2019s full name.',
          'error');
        if (res.code === 'email') els.teacherEmail.focus();
        else els.teacherName.focus();
        return;
      }

      var wasEditing = !!editing.teacher;
      resetTeacherForm();
      refresh();
      toast(wasEditing ? 'Teacher updated.' : 'Teacher added.', 'success');
    });

    els.teacherCancel.addEventListener('click', resetTeacherForm);

    /* room form */
    els.roomForm.addEventListener('submit', function (event) {
      event.preventDefault();
      hideHint(els.roomHint);
      var payload = {
        name: els.roomName.value,
        capacity: els.roomCapacity.value,
        kind: els.roomKind.value
      };
      var res = editing.room
        ? TTStore.updateRoom(editing.room, payload)
        : TTStore.addRoom(payload);

      if (!res.ok) {
        showHint(els.roomHint, 'Please enter a room name.', 'error');
        els.roomName.focus();
        return;
      }

      var wasEditing = !!editing.room;
      resetRoomForm();
      refresh();
      toast(wasEditing ? 'Classroom updated.' : 'Classroom added.', 'success');
    });

    els.roomCancel.addEventListener('click', resetRoomForm);

    /* course form */
    els.courseForm.addEventListener('submit', function (event) {
      event.preventDefault();
      hideHint(els.courseHint);
      var payload = {
        code: els.courseCode.value,
        title: els.courseTitle.value,
        teacherId: els.courseTeacher.value,
        weeklyPeriods: els.courseWeekly.value
      };
      var res = editing.course
        ? TTStore.updateCourse(editing.course, payload)
        : TTStore.addCourse(payload);

      if (!res.ok) {
        if (res.code === 'code') {
          showHint(els.courseHint, 'Please enter a course code (e.g. MATH101).', 'error');
          els.courseCode.focus();
        } else {
          showHint(els.courseHint, 'Please enter a course title.', 'error');
          els.courseTitle.focus();
        }
        return;
      }

      var wasEditing = !!editing.course;
      resetCourseForm();
      refresh();
      toast(wasEditing ? 'Course updated.' : 'Course added.', 'success');
    });

    els.courseCancel.addEventListener('click', resetCourseForm);

    /* time slots */
    els.slotForm.addEventListener('submit', function (event) {
      event.preventDefault();
      hideHint(els.slotHint);
      var res = TTStore.updateSettings({
        startTime: els.slotStart.value,
        periodMinutes: els.slotMinutes.value,
        periodCount: els.slotCountInput.value
      });
      refresh();
      syncSlotInputs();
      if (res.removed) {
        showHint(els.slotHint,
          'Schedule updated \u2014 ' + res.removed + ' timetable entr' + (res.removed === 1 ? 'y was' : 'ies were') + ' removed.',
          'error');
        toast('Schedule updated \u2014 ' + res.removed + ' entries removed.', 'error');
      } else {
        showHint(els.slotHint, 'Schedule updated.', 'success');
        toast('Schedule updated.', 'success');
      }
    });

    /* timetable cells */
    els.ttGrid.addEventListener('click', function (event) {
      var cell = event.target.closest('.tt-cell');
      if (!cell) return;
      openEntryModal(
        parseInt(cell.getAttribute('data-day'), 10),
        parseInt(cell.getAttribute('data-period'), 10)
      );
    });

    els.clearEntriesBtn.addEventListener('click', function () {
      if (!data.entries.length) return;
      if (!window.confirm('Remove every class from the timetable? Teachers, rooms and courses are kept.')) return;
      TTStore.clearEntries();
      refresh();
      toast('The week has been cleared.', 'success');
    });

    /* entry modal */
    els.entryModalClose.addEventListener('click', closeEntryModal);

    els.entryModal.addEventListener('click', function (event) {
      if (event.target === els.entryModal) closeEntryModal();
    });

    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && !els.entryModal.hidden) {
        event.preventDefault();
        closeEntryModal();
      }
    });

    els.entryCourse.addEventListener('change', function () {
      var course = find(data.courses, els.entryCourse.value);
      if (course && course.teacherId && find(data.teachers, course.teacherId)) {
        els.entryTeacher.value = course.teacherId;
      }
    });

    els.entryForm.addEventListener('submit', function (event) {
      event.preventDefault();
      if (!entryCell) return;
      hideHint(els.entryHint);

      var res = TTStore.addEntry({
        day: entryCell.day,
        period: entryCell.period,
        section: els.entrySection.value,
        courseId: els.entryCourse.value,
        teacherId: els.entryTeacher.value,
        roomId: els.entryRoom.value
      });

      if (!res.ok) {
        var messages = {
          section: 'Give this class a name, such as CS-A.',
          course: 'Choose a course for this class.',
          teacher: 'Choose a teacher for this class.',
          room: 'Choose a room for this class.',
          duplicate: 'That exact class is already in this slot.'
        };
        showHint(els.entryHint, messages[res.code] || 'This entry could not be added.', 'error');
        if (res.code === 'section') els.entrySection.focus();
        return;
      }

      els.entrySection.value = '';
      refresh();

      var clashing = TTStore.getConflicts().some(function (c) {
        return c.entries.some(function (e) { return e.id === res.item.id; });
      });
      toast(clashing ? 'Class added \u2014 this created a conflict.' : 'Class added to the timetable.',
        clashing ? 'error' : 'success');
      els.entrySection.focus();
    });

    els.logoutBtn.addEventListener('click', function () {
      var done = TTAuth.logout();
      var leave = function () { window.location.href = 'index.html'; };
      if (done && done.then) done.then(leave, leave);
      else leave();
    });

    window.addEventListener('storage', function (event) {
      if (event.key === 'tt_workspace_v1' || event.key === null) refresh();
    });

    document.addEventListener('tt-sync', function (event) {
      var detail = event.detail || {};
      renderSync(detail.state);
      if (detail.state === 'error' && detail.detail === 'auth') {
        toast('Session expired. Please log in again.', 'error');
      }
    });
  }

  /* ---------- boot ---------- */
  function init() {
    updateUser();
    renderSync(TTStore.syncState());

    var isNew = TTAuth.consumeJustRegistered();
    var hour = new Date().getHours();
    var salutation = isNew ? 'Welcome' : (hour < 12 ? 'Good morning' : (hour < 18 ? 'Good afternoon' : 'Good evening'));
    els.greeting.textContent = salutation + ', ' + firstName(user.name) + '.';

    syncSlotInputs();
    bindEvents();
    refresh();
    setView(window.location.hash.replace('#', '') || currentView, false);

    document.body.classList.add('ws-ready');
  }

  function boot() {
    var session = TTAuth.refresh ? TTAuth.refresh() : Promise.resolve(user);

    session.then(function (freshUser) {
      if (!freshUser) {
        window.location.replace('login.html');
        return null;
      }
      user = freshUser;
      var load = TTStore.ready ? TTStore.ready() : Promise.resolve();
      return load.then(function () {
        init();
      });
    }).catch(function (error) {
      if (error && error.code === 'auth') {
        window.location.replace('login.html');
        return;
      }
      init();
    });
  }

  boot();
})();
