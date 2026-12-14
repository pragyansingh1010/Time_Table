package timetable;

import java.util.ArrayList;
import java.util.List;

/** Plain data objects shared by the server, the DAO and Gson. */
public final class Models {
    private Models() {
    }

    public static final class User {
        public String id;
        public String name;
        public String email;

        public User() {
        }

        public User(String id, String name, String email) {
            this.id = id;
            this.name = name;
            this.email = email;
        }
    }

    public static final class Teacher {
        public String id = "";
        public String name = "";
        public String department = "";
        public String email = "";
    }

    public static final class Room {
        public String id = "";
        public String name = "";
        public int capacity;
        public String kind = "";
    }

    public static final class Course {
        public String id = "";
        public String code = "";
        public String title = "";
        public String teacherId = "";
        public int weeklyPeriods = 3;
        public int students;
    }

    public static final class Entry {
        public String id = "";
        public int day;
        public int period;
        public String section = "";
        public String courseId = "";
        public String teacherId = "";
        public String roomId = "";
    }

    public static final class Settings {
        public String startTime = "08:00";
        public int periodMinutes = 60;
        public int periodCount = 6;
        public List<Integer> days = new ArrayList<>(List.of(0, 1, 2, 3, 4));
        public String term = "";
    }

    public static final class Workspace {
        public int version = 1;
        public Settings settings = new Settings();
        public List<Teacher> teachers = new ArrayList<>();
        public List<Room> rooms = new ArrayList<>();
        public List<Course> courses = new ArrayList<>();
        public List<Entry> entries = new ArrayList<>();
    }

    public static final class Conflict {
        public String type;
        public String refId;
        public String label;
        public int day;
        public int period;
        public List<Entry> entries = new ArrayList<>();

        public Conflict() {
        }

        public Conflict(String type, String refId, int day, int period) {
            this.type = type;
            this.refId = refId;
            this.day = day;
            this.period = period;
        }
    }
}
