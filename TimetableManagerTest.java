import java.time.LocalTime;
import java.util.List;

/**
 * Lightweight regression checks for the timetable model.
 * Run with: javac *.java && java TimetableManagerTest
 */
public class TimetableManagerTest {
    private static int passed;

    public static void main(String[] args) {
        testAdjacentLecturesDoNotOverlap();
        testOverlappingLecturesConflict();
        testDifferentDaysDoNotConflict();
        testSameTeacherConflict();
        testSameRoomConflict();
        testSameGroupConflict();
        testInvalidTimeRangeRejected();
        testInvalidDayRejected();
        testLectureIsNotAddedWhenConflicting();
        testTeacherAddedAutomatically();
        testFreeSlotOverlapDetection();
        testFreeSlotBoundaryIsAvailable();
        testInvalidFreeSlotTypeRejected();
        testFreeSlotLookupIsCaseInsensitive();
        testFreeSlotInvalidRangeRejected();
        System.out.println("Passed " + passed + " timetable regression checks.");
    }

    private static Lecture lecture(String group, String teacher, String room, String day,
                                  String start, String end) {
        return new Lecture(group, teacher, "Test Subject", room, day,
                LocalTime.parse(start), LocalTime.parse(end));
    }

    private static void check(boolean condition, String message) {
        if (!condition) throw new AssertionError("FAILED: " + message);
        passed++;
        System.out.println("PASS: " + message);
    }

    private static void testAdjacentLecturesDoNotOverlap() {
        Lecture a = lecture("A", "Teacher 1", "R1", "Monday", "09:00", "10:00");
        Lecture b = lecture("B", "Teacher 2", "R2", "Monday", "10:00", "11:00");
        check(a.conflictsWith(b).isEmpty(), "adjacent lectures are allowed");
    }

    private static void testOverlappingLecturesConflict() {
        Lecture a = lecture("A", "Teacher 1", "R1", "Monday", "09:00", "10:00");
        Lecture b = lecture("B", "Teacher 2", "R2", "Monday", "09:30", "10:30");
        check(a.overlaps(b), "overlapping time ranges are detected");
    }

    private static void testDifferentDaysDoNotConflict() {
        Lecture a = lecture("A", "Teacher 1", "R1", "Monday", "09:00", "10:00");
        Lecture b = lecture("A", "Teacher 1", "R1", "Tuesday", "09:00", "10:00");
        check(a.conflictsWith(b).isEmpty(), "same resources on different days do not conflict");
    }

    private static void testSameTeacherConflict() {
        Lecture a = lecture("A", "Teacher 1", "R1", "Monday", "09:00", "10:00");
        Lecture b = lecture("B", "Teacher 1", "R2", "Monday", "09:30", "10:30");
        check(a.conflictsWith(b).contains("TEACHER"), "teacher clash is identified");
    }

    private static void testSameRoomConflict() {
        Lecture a = lecture("A", "Teacher 1", "R1", "Monday", "09:00", "10:00");
        Lecture b = lecture("B", "Teacher 2", "R1", "Monday", "09:30", "10:30");
        check(a.conflictsWith(b).contains("CLASSROOM"), "room clash is identified");
    }

    private static void testSameGroupConflict() {
        Lecture a = lecture("A", "Teacher 1", "R1", "Monday", "09:00", "10:00");
        Lecture b = lecture("A", "Teacher 2", "R2", "Monday", "09:30", "10:30");
        check(a.conflictsWith(b).contains("STUDENT GROUP"), "student group clash is identified");
    }

    private static void testInvalidTimeRangeRejected() {
        boolean rejected = false;
        try { lecture("A", "T", "R", "Monday", "10:00", "09:00"); }
        catch (IllegalArgumentException e) { rejected = true; }
        check(rejected, "end time earlier than start is rejected");
    }

    private static void testInvalidDayRejected() {
        boolean rejected = false;
        try { lecture("A", "T", "R", "Sunday", "09:00", "10:00"); }
        catch (IllegalArgumentException e) { rejected = true; }
        check(rejected, "weekend day is rejected");
    }

    private static void testLectureIsNotAddedWhenConflicting() {
        TimetableManager manager = new TimetableManager();
        manager.addLecture(lecture("A", "T1", "R1", "Monday", "09:00", "10:00"));
        List<String> conflicts = manager.addLectureChecked(
                lecture("B", "T1", "R2", "Monday", "09:30", "10:30"));
        check(!conflicts.isEmpty() && manager.getLectures().size() == 1,
                "conflicting lecture is rejected without modifying schedule");
    }

    private static void testTeacherAddedAutomatically() {
        TimetableManager manager = new TimetableManager();
        manager.addLecture(lecture("A", "New Teacher", "R1", "Monday", "09:00", "10:00"));
        check(manager.hasTeacher("New Teacher"), "teacher is registered when lecture is added");
    }
    private static void testFreeSlotOverlapDetection() {
        TimetableManager manager = new TimetableManager();
        manager.addLecture(lecture("A", "Teacher 1", "R1", "Monday", "09:00", "10:00"));
        check(!manager.isFree("teacher", "Teacher 1", "Monday",
                LocalTime.of(9, 30), LocalTime.of(10, 30)), "occupied teacher interval is not free");
    }

    private static void testFreeSlotBoundaryIsAvailable() {
        TimetableManager manager = new TimetableManager();
        manager.addLecture(lecture("A", "Teacher 1", "R1", "Monday", "09:00", "10:00"));
        check(manager.isFree("teacher", "Teacher 1", "Monday",
                LocalTime.of(10, 0), LocalTime.of(11, 0)), "adjacent free interval is available");
    }

    private static void testInvalidFreeSlotTypeRejected() {
        TimetableManager manager = new TimetableManager();
        boolean rejected = false;
        try {
            manager.isFree("student", "A", "Monday", LocalTime.of(9, 0), LocalTime.of(10, 0));
        } catch (IllegalArgumentException e) { rejected = true; }
        check(rejected, "unsupported free-slot resource type is rejected");
    }

    private static void testFreeSlotLookupIsCaseInsensitive() {
        TimetableManager manager = new TimetableManager();
        manager.addLecture(lecture("A", "Teacher 1", "R1", "Monday", "09:00", "10:00"));
        check(!manager.isFree("TEACHER", "teacher 1", "monday",
                LocalTime.of(9, 0), LocalTime.of(9, 30)), "free-slot lookup is case-insensitive");
    }

    private static void testFreeSlotInvalidRangeRejected() {
        TimetableManager manager = new TimetableManager();
        boolean rejected = false;
        try {
            manager.isFree("classroom", "R1", "Monday",
                    LocalTime.of(8, 30), LocalTime.of(9, 30));
        } catch (IllegalArgumentException e) { rejected = true; }
        check(rejected, "free-slot query outside working hours is rejected");
    }

}
