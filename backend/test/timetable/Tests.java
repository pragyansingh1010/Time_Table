package timetable;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;

/**
 * Dependency-free test runner for the Java business logic.
 *
 * <p>Run it with {@code backend/test.ps1} (or the two javac/java commands in the
 * README). It prints one PASS/FAIL line per assertion and exits non-zero when
 * anything fails, so it can be used in a CI step.</p>
 */
public final class Tests {
    private static int passed;
    private static int failed;
    private static final List<String> failures = new ArrayList<>();

    private Tests() {
    }

    public static void main(String[] args) {
        intervalOverlap();
        periodStartMinutes();
        conflictRules();
        noFalsePositives();
        passwordHashing();

        System.out.println();
        System.out.println((passed + failed) + " assertions, " + passed + " passed, " + failed + " failed");
        if (!failures.isEmpty()) {
            System.out.println("Failed: " + String.join("; ", failures));
            System.exit(1);
        }
    }

    /* ------------------------------------------------------------- interval */

    private static void intervalOverlap() {
        check("overlap: shared minutes", ConflictDetector.overlaps(480, 540, 510, 570));
        check("overlap: identical interval", ConflictDetector.overlaps(480, 540, 480, 540));
        check("overlap: contained interval", ConflictDetector.overlaps(480, 600, 500, 520));
        check("overlap: touching intervals do not clash", !ConflictDetector.overlaps(480, 540, 540, 600));
        check("overlap: reversed touching", !ConflictDetector.overlaps(540, 600, 480, 540));
        check("overlap: disjoint intervals", !ConflictDetector.overlaps(480, 540, 600, 660));
    }

    private static void periodStartMinutes() {
        Models.Settings settings = new Models.Settings();
        settings.startTime = "08:00";
        settings.periodMinutes = 60;
        check("period 1 starts at 08:00", ConflictDetector.startMinute(settings, 0) == 480);
        check("period 3 starts at 10:00", ConflictDetector.startMinute(settings, 2) == 600);
        settings.startTime = "09:30";
        settings.periodMinutes = 45;
        check("custom bell schedule is honoured", ConflictDetector.startMinute(settings, 2) == 660);
        settings.startTime = "not-a-time";
        check("bad start time falls back to 08:00", ConflictDetector.startMinute(settings, 0) == 480);
    }

    /* ------------------------------------------------------------- conflicts */

    private static void conflictRules() {
        Models.Workspace workspace = sampleWorkspace();
        List<Models.Conflict> conflicts = ConflictDetector.detect(workspace);

        check("three clash groups detected", conflicts.size() == 3, describe(conflicts));

        Set<String> types = new TreeSet<>();
        for (Models.Conflict conflict : conflicts) {
            types.add(conflict.type);
            check("group " + conflict.type + " has two entries", conflict.entries.size() == 2);
            check("group " + conflict.type + " is Monday period 1",
                    conflict.day == 0 && conflict.period == 0);
        }
        check("teacher, room and section rules all fire",
                types.equals(new TreeSet<>(Set.of("teacher", "room", "section"))), types.toString());

        for (Models.Conflict conflict : conflicts) {
            if ("teacher".equals(conflict.type)) {
                check("teacher group is labelled with the name", "Ada Lovelace".equals(conflict.label),
                        conflict.label);
            } else if ("room".equals(conflict.type)) {
                check("room group is labelled with the room", "Room 101".equals(conflict.label),
                        conflict.label);
            } else {
                check("section group is labelled with the class", "CS-A".equals(conflict.label),
                        conflict.label);
            }
        }
    }

    private static void noFalsePositives() {
        Models.Workspace workspace = sampleWorkspace();
        /* Same teacher, same room and same class in the next period is legal. */
        workspace.entries.add(entry("e9", 0, 1, "CS-A", "t1", "t2", "r1", "c1"));
        List<Models.Conflict> conflicts = ConflictDetector.detect(workspace);
        check("adjacent periods never clash", conflicts.size() == 3, describe(conflicts));

        /* Merely touching intervals (60-minute periods) are not overlaps. */
        Models.Settings settings = workspace.settings;
        int firstEnd = ConflictDetector.startMinute(settings, 0) + settings.periodMinutes;
        int secondStart = ConflictDetector.startMinute(settings, 1);
        check("period boundary is continuous", firstEnd == secondStart);

        workspace.entries.clear();
        check("empty timetable has no conflicts", ConflictDetector.detect(workspace).isEmpty());

        Models.Workspace noSettings = new Models.Workspace();
        noSettings.settings = null;
        check("null settings still produce a detector result", ConflictDetector.detect(noSettings).isEmpty());
    }

    private static Models.Workspace sampleWorkspace() {
        Models.Workspace workspace = new Models.Workspace();
        workspace.settings = new Models.Settings();
        workspace.settings.startTime = "08:00";
        workspace.settings.periodMinutes = 60;
        workspace.settings.periodCount = 6;

        workspace.teachers.add(teacher("t1", "Ada Lovelace"));
        workspace.teachers.add(teacher("t2", "Grace Hopper"));
        workspace.rooms.add(room("r1", "Room 101"));
        workspace.rooms.add(room("r2", "Lab A"));
        workspace.courses.add(course("c1", "MATH101"));
        workspace.courses.add(course("c2", "CS201"));

        /* Monday period 1: Ada in Room 101 with CS-A and CS-B; Grace with CS-A. */
        workspace.entries.add(entry("e1", 0, 0, "CS-A", "t1", "r1", "c1"));
        workspace.entries.add(entry("e2", 0, 0, "CS-B", "t1", "r1", "c2"));
        workspace.entries.add(entry("e3", 0, 0, "CS-A", "t2", "r2", "c2"));
        /* Monday period 2: legal follow-on for Ada. */
        workspace.entries.add(entry("e4", 0, 1, "CS-A", "t1", "r2", "c1"));
        /* Tuesday: separate day, no clash. */
        workspace.entries.add(entry("e5", 1, 0, "CS-A", "t1", "r1", "c1"));
        return workspace;
    }

    /* -------------------------------------------------------------- accounts */

    private static void passwordHashing() {
        String hash = Passwords.hash("compiler1");
        check("hash is not the password", !hash.contains("compiler1"));
        check("hash uses a salt prefix", hash.startsWith("pbkdf2"));
        check("correct password verifies", Passwords.verify("compiler1", hash));
        check("wrong password is rejected", !Passwords.verify("compiler2", hash));
        check("another hash is different", !Passwords.hash("compiler1").equals(hash));
        check("empty input is rejected", !Passwords.verify("", hash));
    }

    /* --------------------------------------------------------------- helpers */

    private static Models.Teacher teacher(String id, String name) {
        Models.Teacher teacher = new Models.Teacher();
        teacher.id = id;
        teacher.name = name;
        return teacher;
    }

    private static Models.Room room(String id, String name) {
        Models.Room room = new Models.Room();
        room.id = id;
        room.name = name;
        room.capacity = 30;
        return room;
    }

    private static Models.Course course(String id, String code) {
        Models.Course course = new Models.Course();
        course.id = id;
        course.code = code;
        course.title = code;
        return course;
    }

    private static Models.Entry entry(String id, int day, int period, String section,
                                      String teacherId, String ignored, String roomId, String courseId) {
        Models.Entry entry = new Models.Entry();
        entry.id = id;
        entry.day = day;
        entry.period = period;
        entry.section = section;
        entry.teacherId = teacherId;
        entry.roomId = roomId;
        entry.courseId = courseId;
        return entry;
    }

    private static void check(String label, boolean ok) {
        check(label, ok, "");
    }

    private static void check(String label, boolean ok, String detail) {
        if (ok) {
            passed++;
            System.out.println("PASS  " + label);
        } else {
            failed++;
            failures.add(label);
            System.out.println("FAIL  " + label + (detail.isEmpty() ? "" : "  -> " + detail));
        }
    }

    private static String describe(List<Models.Conflict> conflicts) {
        StringBuilder out = new StringBuilder();
        for (Models.Conflict conflict : conflicts) {
            if (out.length() > 0) {
                out.append(", ");
            }
            out.append(conflict.type).append('@').append(conflict.day).append('.').append(conflict.period)
                    .append('(').append(conflict.entries.size()).append(')');
        }
        return out.toString();
    }
}
