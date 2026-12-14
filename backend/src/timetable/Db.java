package timetable;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.SecureRandom;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * JDBC persistence for accounts, sessions and every workspace table.
 * One short-lived connection per operation keeps the demo easy to reason about.
 */
public final class Db {
    public static final class AuthResult {
        public boolean ok;
        public String code;
        public Models.User user;

        static AuthResult ok(Models.User user) {
            AuthResult result = new AuthResult();
            result.ok = true;
            result.user = user;
            return result;
        }

        static AuthResult fail(String code) {
            AuthResult result = new AuthResult();
            result.ok = false;
            result.code = code;
            return result;
        }
    }

    private static final SecureRandom RANDOM = new SecureRandom();
    private static final int SESSION_DAYS = 30;

    private final String host;
    private final int port;
    private final String database;
    private final String user;
    private final String password;
    private final String baseUrl;
    private final String databaseUrl;

    public Db() {
        host = env("TT_DB_HOST", "127.0.0.1");
        port = intEnv("TT_DB_PORT", 3307);
        database = env("TT_DB_NAME", "timetable");
        user = env("TT_DB_USER", "timetable");
        password = env("TT_DB_PASSWORD", "timetable_dev_pw");

        if (!database.matches("[A-Za-z0-9_]+")) {
            throw new IllegalArgumentException("TT_DB_NAME may only contain letters, digits and underscores");
        }

        String options = "?useUnicode=true&characterEncoding=UTF-8&serverTimezone=UTC"
                + "&useSSL=false&allowPublicKeyRetrieval=true&rewriteBatchedStatements=true";
        baseUrl = "jdbc:mysql://" + host + ":" + port + "/" + options;
        databaseUrl = "jdbc:mysql://" + host + ":" + port + "/" + database + options;
    }

    public void init() throws SQLException, IOException {
        try {
            Class.forName("com.mysql.cj.jdbc.Driver");
        } catch (ClassNotFoundException e) {
            throw new IllegalStateException("MySQL Connector/J is missing from the classpath", e);
        }

        try (Connection ignored = openDatabase()) {
            // Database already exists — nothing else to do here.
        } catch (SQLException e) {
            if (e.getErrorCode() != 1049) {
                throw e;
            }
            try (Connection base = openBase(); Statement statement = base.createStatement()) {
                statement.execute("CREATE DATABASE IF NOT EXISTS `" + database
                        + "` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
            }
        }

        for (String statement : tableStatements()) {
            try (Connection connection = openDatabase(); Statement sql = connection.createStatement()) {
                sql.execute(statement);
            }
        }

        // Existing demo databases predate these columns; add them in place.
        try (Connection connection = openDatabase()) {
            ensureColumn(connection, "courses", "students", "INT NOT NULL DEFAULT 0");
            ensureColumn(connection, "settings", "term", "VARCHAR(60) NOT NULL DEFAULT ''");
        }

        purgeExpiredSessions();
    }

    private void ensureColumn(Connection connection, String table, String column, String definition)
            throws SQLException {
        try (PreparedStatement ps = connection.prepareStatement(
                "SELECT COUNT(*) FROM information_schema.COLUMNS "
                        + "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?")) {
            ps.setString(1, table);
            ps.setString(2, column);
            try (ResultSet rs = ps.executeQuery()) {
                if (rs.next() && rs.getInt(1) > 0) {
                    return;
                }
            }
        }
        try (Statement statement = connection.createStatement()) {
            statement.execute("ALTER TABLE `" + table + "` ADD COLUMN `" + column + "` " + definition);
        }
    }

    private List<String> tableStatements() throws IOException {
        Path schema = null;
        String configured = System.getProperty("tt.schema", "");
        List<Path> candidates = new ArrayList<>();
        if (!configured.isEmpty()) {
            candidates.add(Path.of(configured));
        }
        candidates.add(Path.of("schema.sql"));
        candidates.add(Path.of("backend", "schema.sql"));
        candidates.add(Path.of("..", "backend", "schema.sql"));
        for (Path candidate : candidates) {
            if (Files.isRegularFile(candidate)) {
                schema = candidate;
                break;
            }
        }
        if (schema == null) {
            throw new IOException("schema.sql was not found. Run the backend from its own folder or set -Dtt.schema=...");
        }

        String sql = Files.readString(schema, StandardCharsets.UTF_8);
        List<String> statements = new ArrayList<>();
        for (String raw : sql.split(";")) {
            String cleaned = stripComments(raw).trim();
            if (cleaned.isEmpty()) {
                continue;
            }
            String upper = cleaned.toUpperCase(Locale.ROOT);
            if (upper.startsWith("CREATE DATABASE") || upper.startsWith("USE ")) {
                continue;
            }
            statements.add(cleaned);
        }
        return statements;
    }

    private static String stripComments(String sql) {
        StringBuilder out = new StringBuilder();
        for (String line : sql.split("\\R")) {
            String trimmed = line.trim();
            if (trimmed.startsWith("--") || trimmed.isEmpty()) {
                continue;
            }
            out.append(line).append('\n');
        }
        return out.toString();
    }

    public Connection openDatabase() throws SQLException {
        return DriverManager.getConnection(databaseUrl, user, password);
    }

    public Connection openBase() throws SQLException {
        return DriverManager.getConnection(baseUrl, user, password);
    }

    /* ------------------------------------------------------------------ auth */

    public AuthResult signup(String rawName, String rawEmail, String rawPassword) throws SQLException {
        String name = clean(rawName, 80);
        String email = normalizeEmail(rawEmail);
        if (name.length() < 2) {
            return AuthResult.fail("name");
        }
        if (!isEmail(email)) {
            return AuthResult.fail("email");
        }
        if (rawPassword == null || rawPassword.length() < 6) {
            return AuthResult.fail("password");
        }

        String id = "u_" + randomHex(16);
        String hash = Passwords.hash(rawPassword);
        try (Connection connection = openDatabase();
             PreparedStatement ps = connection.prepareStatement(
                     "INSERT INTO users (id, name, email, password_hash) VALUES (?, ?, ?, ?)")) {
            ps.setString(1, id);
            ps.setString(2, name);
            ps.setString(3, email);
            ps.setString(4, hash);
            ps.executeUpdate();
        } catch (SQLException e) {
            if (e.getErrorCode() == 1062) {
                return AuthResult.fail("exists");
            }
            throw e;
        }
        return AuthResult.ok(new Models.User(id, name, email));
    }

    public AuthResult login(String rawEmail, String rawPassword) throws SQLException {
        String email = normalizeEmail(rawEmail);
        if (!isEmail(email)) {
            return AuthResult.fail("email");
        }
        if (rawPassword == null || rawPassword.isEmpty()) {
            return AuthResult.fail("password");
        }

        try (Connection connection = openDatabase();
             PreparedStatement ps = connection.prepareStatement(
                     "SELECT id, name, email, password_hash FROM users WHERE email = ?")) {
            ps.setString(1, email);
            try (ResultSet rs = ps.executeQuery()) {
                if (!rs.next()) {
                    return AuthResult.fail("no-account");
                }
                if (!Passwords.verify(rawPassword, rs.getString("password_hash"))) {
                    return AuthResult.fail("bad-password");
                }
                return AuthResult.ok(new Models.User(
                        rs.getString("id"), rs.getString("name"), rs.getString("email")));
            }
        }
    }

    /** Returns null on success, otherwise a machine-readable error code. */
    public String rename(String userId, String rawName) throws SQLException {
        String name = clean(rawName, 80);
        if (name.length() < 2) {
            return "name";
        }
        try (Connection connection = openDatabase();
             PreparedStatement ps = connection.prepareStatement(
                     "UPDATE users SET name = ? WHERE id = ?")) {
            ps.setString(1, name);
            ps.setString(2, userId);
            ps.executeUpdate();
        }
        return null;
    }

    /** Returns null on success, otherwise a machine-readable error code. */
    public String changePassword(String userId, String rawCurrent, String rawNext) throws SQLException {
        if (rawNext == null || rawNext.length() < 6) {
            return "password";
        }
        try (Connection connection = openDatabase();
             PreparedStatement ps = connection.prepareStatement(
                     "SELECT password_hash FROM users WHERE id = ?")) {
            ps.setString(1, userId);
            try (ResultSet rs = ps.executeQuery()) {
                if (!rs.next()) {
                    return "auth";
                }
                if (!Passwords.verify(rawCurrent == null ? "" : rawCurrent, rs.getString("password_hash"))) {
                    return "current-password";
                }
            }
        }
        try (Connection connection = openDatabase();
             PreparedStatement ps = connection.prepareStatement(
                     "UPDATE users SET password_hash = ? WHERE id = ?")) {
            ps.setString(1, Passwords.hash(rawNext));
            ps.setString(2, userId);
            ps.executeUpdate();
        }
        return null;
    }

    /* ------------------------------------------------------------- sessions */
    public String createSession(String userId) throws SQLException {
        String token = randomHex(32);
        Instant expires = Instant.now().plus(SESSION_DAYS, ChronoUnit.DAYS);
        try (Connection connection = openDatabase();
             PreparedStatement ps = connection.prepareStatement(
                     "INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)")) {
            ps.setString(1, token);
            ps.setString(2, userId);
            ps.setTimestamp(3, Timestamp.from(expires));
            ps.executeUpdate();
        }
        return token;
    }

    public Models.User userForToken(String token) throws SQLException {
        if (token == null || token.isEmpty()) {
            return null;
        }
        try (Connection connection = openDatabase();
             PreparedStatement ps = connection.prepareStatement(
                     "SELECT u.id, u.name, u.email FROM sessions s "
                             + "JOIN users u ON u.id = s.user_id "
                             + "WHERE s.token = ? AND s.expires_at > NOW()")) {
            ps.setString(1, token);
            try (ResultSet rs = ps.executeQuery()) {
                if (!rs.next()) {
                    return null;
                }
                return new Models.User(rs.getString("id"), rs.getString("name"), rs.getString("email"));
            }
        }
    }

    public void deleteSession(String token) throws SQLException {
        if (token == null || token.isEmpty()) {
            return;
        }
        try (Connection connection = openDatabase();
             PreparedStatement ps = connection.prepareStatement("DELETE FROM sessions WHERE token = ?")) {
            ps.setString(1, token);
            ps.executeUpdate();
        }
    }

    private void purgeExpiredSessions() throws SQLException {
        try (Connection connection = openDatabase();
             PreparedStatement ps = connection.prepareStatement("DELETE FROM sessions WHERE expires_at <= NOW()")) {
            ps.executeUpdate();
        }
    }

    /* ------------------------------------------------------------ workspace */

    public Models.Workspace loadWorkspace(String userId) throws SQLException {
        Models.Workspace workspace = new Models.Workspace();
        try (Connection connection = openDatabase()) {
            try (PreparedStatement ps = connection.prepareStatement(
                    "SELECT start_time, period_minutes, period_count, days, term FROM settings WHERE user_id = ?")) {
                ps.setString(1, userId);
                try (ResultSet rs = ps.executeQuery()) {
                    if (rs.next()) {
                        workspace.settings.startTime = rs.getString("start_time");
                        workspace.settings.periodMinutes = rs.getInt("period_minutes");
                        workspace.settings.periodCount = rs.getInt("period_count");
                        workspace.settings.days = parseDays(rs.getString("days"));
                        workspace.settings.term = rs.getString("term") == null ? "" : rs.getString("term");
                    }
                }
            }

            try (PreparedStatement ps = connection.prepareStatement(
                    "SELECT id, name, department, email FROM teachers WHERE user_id = ? ORDER BY sort_order, id")) {
                ps.setString(1, userId);
                try (ResultSet rs = ps.executeQuery()) {
                    while (rs.next()) {
                        Models.Teacher teacher = new Models.Teacher();
                        teacher.id = rs.getString("id");
                        teacher.name = rs.getString("name");
                        teacher.department = rs.getString("department");
                        teacher.email = rs.getString("email");
                        workspace.teachers.add(teacher);
                    }
                }
            }

            try (PreparedStatement ps = connection.prepareStatement(
                    "SELECT id, name, capacity, kind FROM rooms WHERE user_id = ? ORDER BY sort_order, id")) {
                ps.setString(1, userId);
                try (ResultSet rs = ps.executeQuery()) {
                    while (rs.next()) {
                        Models.Room room = new Models.Room();
                        room.id = rs.getString("id");
                        room.name = rs.getString("name");
                        room.capacity = rs.getInt("capacity");
                        room.kind = rs.getString("kind");
                        workspace.rooms.add(room);
                    }
                }
            }

            try (PreparedStatement ps = connection.prepareStatement(
                    "SELECT id, code, title, teacher_id, weekly_periods, students FROM courses "
                            + "WHERE user_id = ? ORDER BY sort_order, id")) {
                ps.setString(1, userId);
                try (ResultSet rs = ps.executeQuery()) {
                    while (rs.next()) {
                        Models.Course course = new Models.Course();
                        course.id = rs.getString("id");
                        course.code = rs.getString("code");
                        course.title = rs.getString("title");
                        course.teacherId = rs.getString("teacher_id") == null ? "" : rs.getString("teacher_id");
                        course.weeklyPeriods = rs.getInt("weekly_periods");
                        course.students = rs.getInt("students");
                        workspace.courses.add(course);
                    }
                }
            }

            try (PreparedStatement ps = connection.prepareStatement(
                    "SELECT id, day, period, section, course_id, teacher_id, room_id FROM entries "
                            + "WHERE user_id = ? ORDER BY day, period, sort_order, id")) {
                ps.setString(1, userId);
                try (ResultSet rs = ps.executeQuery()) {
                    while (rs.next()) {
                        Models.Entry entry = new Models.Entry();
                        entry.id = rs.getString("id");
                        entry.day = rs.getInt("day");
                        entry.period = rs.getInt("period");
                        entry.section = rs.getString("section");
                        entry.courseId = rs.getString("course_id");
                        entry.teacherId = rs.getString("teacher_id");
                        entry.roomId = rs.getString("room_id");
                        workspace.entries.add(entry);
                    }
                }
            }
        }
        return normalizeWorkspace(workspace);
    }

    /** Validate, clamp and replace every workspace row for a user in one transaction. */
    public Models.Workspace saveWorkspace(String userId, Models.Workspace incoming) throws SQLException {
        Models.Workspace workspace = normalizeWorkspace(incoming == null ? new Models.Workspace() : incoming);

        try (Connection connection = openDatabase()) {
            connection.setAutoCommit(false);
            try {
                for (String table : List.of("entries", "courses", "rooms", "teachers", "settings")) {
                    try (PreparedStatement ps = connection.prepareStatement(
                            "DELETE FROM " + table + " WHERE user_id = ?")) {
                        ps.setString(1, userId);
                        ps.executeUpdate();
                    }
                }

                try (PreparedStatement ps = connection.prepareStatement(
                        "INSERT INTO settings (user_id, start_time, period_minutes, period_count, days, term) "
                                + "VALUES (?, ?, ?, ?, ?, ?)")) {
                    ps.setString(1, userId);
                    ps.setString(2, workspace.settings.startTime);
                    ps.setInt(3, workspace.settings.periodMinutes);
                    ps.setInt(4, workspace.settings.periodCount);
                    ps.setString(5, joinDays(workspace.settings.days));
                    ps.setString(6, workspace.settings.term);
                    ps.executeUpdate();
                }

                try (PreparedStatement ps = connection.prepareStatement(
                        "INSERT INTO teachers (user_id, id, name, department, email, sort_order) "
                                + "VALUES (?, ?, ?, ?, ?, ?)")) {
                    for (int i = 0; i < workspace.teachers.size(); i++) {
                        Models.Teacher teacher = workspace.teachers.get(i);
                        ps.setString(1, userId);
                        ps.setString(2, teacher.id);
                        ps.setString(3, teacher.name);
                        ps.setString(4, teacher.department);
                        ps.setString(5, teacher.email);
                        ps.setInt(6, i);
                        ps.addBatch();
                    }
                    ps.executeBatch();
                }

                try (PreparedStatement ps = connection.prepareStatement(
                        "INSERT INTO rooms (user_id, id, name, capacity, kind, sort_order) "
                                + "VALUES (?, ?, ?, ?, ?, ?)")) {
                    for (int i = 0; i < workspace.rooms.size(); i++) {
                        Models.Room room = workspace.rooms.get(i);
                        ps.setString(1, userId);
                        ps.setString(2, room.id);
                        ps.setString(3, room.name);
                        ps.setInt(4, room.capacity);
                        ps.setString(5, room.kind);
                        ps.setInt(6, i);
                        ps.addBatch();
                    }
                    ps.executeBatch();
                }

                try (PreparedStatement ps = connection.prepareStatement(
                        "INSERT INTO courses (user_id, id, code, title, teacher_id, weekly_periods, students, sort_order) "
                                + "VALUES (?, ?, ?, ?, ?, ?, ?, ?)")) {
                    for (int i = 0; i < workspace.courses.size(); i++) {
                        Models.Course course = workspace.courses.get(i);
                        ps.setString(1, userId);
                        ps.setString(2, course.id);
                        ps.setString(3, course.code);
                        ps.setString(4, course.title);
                        if (course.teacherId.isEmpty()) {
                            ps.setNull(5, java.sql.Types.VARCHAR);
                        } else {
                            ps.setString(5, course.teacherId);
                        }
                        ps.setInt(6, course.weeklyPeriods);
                        ps.setInt(7, course.students);
                        ps.setInt(8, i);
                        ps.addBatch();
                    }
                    ps.executeBatch();
                }

                try (PreparedStatement ps = connection.prepareStatement(
                        "INSERT INTO entries (user_id, id, day, period, section, course_id, teacher_id, room_id, sort_order) "
                                + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")) {
                    for (int i = 0; i < workspace.entries.size(); i++) {
                        Models.Entry entry = workspace.entries.get(i);
                        ps.setString(1, userId);
                        ps.setString(2, entry.id);
                        ps.setInt(3, entry.day);
                        ps.setInt(4, entry.period);
                        ps.setString(5, entry.section);
                        ps.setString(6, entry.courseId);
                        ps.setString(7, entry.teacherId);
                        ps.setString(8, entry.roomId);
                        ps.setInt(9, i);
                        ps.addBatch();
                    }
                    ps.executeBatch();
                }

                connection.commit();
            } catch (SQLException e) {
                connection.rollback();
                throw e;
            } finally {
                connection.setAutoCommit(true);
            }
        }
        return workspace;
    }

    public Models.Workspace seedSample(String userId) throws SQLException {
        Models.Workspace current = loadWorkspace(userId);
        if (!current.teachers.isEmpty() || !current.rooms.isEmpty()
                || !current.courses.isEmpty() || !current.entries.isEmpty()) {
            return null;
        }

        Models.Workspace sample = new Models.Workspace();

        Models.Teacher ada = teacher("Ada Lovelace", "Mathematics", "ada@school.edu");
        Models.Teacher alan = teacher("Alan Turing", "Computer Science", "alan@school.edu");
        Models.Teacher grace = teacher("Grace Hopper", "Physics", "grace@school.edu");
        sample.teachers.addAll(List.of(ada, alan, grace));

        Models.Room room101 = room("Room 101", 40, "Lecture hall");
        Models.Room labA = room("Lab A", 24, "Computer lab");
        Models.Room room202 = room("Room 202", 32, "Classroom");
        sample.rooms.addAll(List.of(room101, labA, room202));

        Models.Course math = course("MATH101", "Algebra & Geometry", ada, 4);
        math.students = 38;
        Models.Course intro = course("CS201", "Introduction to Programming", alan, 3);
        intro.students = 22;
        Models.Course mechanics = course("PHY101", "Mechanics", grace, 3);
        mechanics.students = 30;
        Models.Course structures = course("CS202", "Data Structures", alan, 3);
        structures.students = 26;
        sample.courses.addAll(List.of(math, intro, mechanics, structures));

        sample.entries.add(entry(0, 0, "CS-A", math, ada, room101));
        sample.entries.add(entry(0, 0, "CS-B", intro, alan, room101));   // room clash
        sample.entries.add(entry(0, 1, "CS-A", math, ada, room101));
        sample.entries.add(entry(0, 1, "CS-C", mechanics, grace, room202));
        sample.entries.add(entry(0, 2, "CS-A", math, ada, labA));
        sample.entries.add(entry(0, 2, "CS-D", structures, alan, room202));
        sample.entries.add(entry(0, 3, "CS-B", math, ada, room202));
        sample.entries.add(entry(0, 3, "CS-C", math, ada, room101));     // teacher clash
        sample.entries.add(entry(1, 0, "CS-B", intro, alan, room101));
        sample.entries.add(entry(1, 0, "CS-C", mechanics, grace, room101)); // room clash
        sample.entries.add(entry(1, 1, "CS-A", mechanics, grace, labA));
        sample.entries.add(entry(2, 0, "CS-C", math, ada, room202));
        sample.entries.add(entry(2, 0, "CS-D", structures, alan, labA));
        sample.entries.add(entry(3, 1, "CS-A", intro, alan, labA));
        sample.entries.add(entry(3, 2, "CS-B", mechanics, grace, room202));

        return saveWorkspace(userId, sample);
    }

    /* ------------------------------------------------------------ normalize */

    private Models.Workspace normalizeWorkspace(Models.Workspace incoming) {
        Models.Workspace out = new Models.Workspace();
        out.settings = normalizeSettings(incoming.settings);

        Set<String> used = new HashSet<>();
        if (incoming.teachers != null) {
            for (Models.Teacher teacher : incoming.teachers) {
                if (teacher == null) {
                    continue;
                }
                String name = clean(teacher.name, 80);
                if (name.isEmpty()) {
                    continue;
                }
                Models.Teacher normalized = new Models.Teacher();
                normalized.id = uniqueId(teacher.id, "t", used);
                normalized.name = name;
                normalized.department = clean(teacher.department, 80);
                normalized.email = clean(teacher.email, 190);
                out.teachers.add(normalized);
            }
        }

        used.clear();
        if (incoming.rooms != null) {
            for (Models.Room room : incoming.rooms) {
                if (room == null) {
                    continue;
                }
                String name = clean(room.name, 80);
                if (name.isEmpty()) {
                    continue;
                }
                Models.Room normalized = new Models.Room();
                normalized.id = uniqueId(room.id, "r", used);
                normalized.name = name;
                normalized.capacity = clamp(room.capacity, 0, 9999, 0);
                normalized.kind = clean(room.kind, 60);
                out.rooms.add(normalized);
            }
        }

        Set<String> teacherIds = new HashSet<>();
        for (Models.Teacher teacher : out.teachers) {
            teacherIds.add(teacher.id);
        }
        Set<String> roomIds = new HashSet<>();
        for (Models.Room room : out.rooms) {
            roomIds.add(room.id);
        }

        used.clear();
        if (incoming.courses != null) {
            for (Models.Course course : incoming.courses) {
                if (course == null) {
                    continue;
                }
                String code = clean(course.code, 24).toUpperCase(Locale.ROOT);
                String title = clean(course.title, 120);
                if (code.isEmpty() || title.isEmpty()) {
                    continue;
                }
                Models.Course normalized = new Models.Course();
                normalized.id = uniqueId(course.id, "c", used);
                normalized.code = code;
                normalized.title = title;
                normalized.teacherId = teacherIds.contains(safe(course.teacherId)) ? safe(course.teacherId) : "";
                normalized.weeklyPeriods = clamp(course.weeklyPeriods, 1, 40, 3);
                normalized.students = clamp(course.students, 0, 9999, 0);
                out.courses.add(normalized);
            }
        }

        Set<String> courseIds = new HashSet<>();
        for (Models.Course course : out.courses) {
            courseIds.add(course.id);
        }

        out.settings.days = normalizeDays(out.settings.days);
        used.clear();
        Set<String> seenEntries = new HashSet<>();
        if (incoming.entries != null) {
            for (Models.Entry entry : incoming.entries) {
                if (entry == null) {
                    continue;
                }
                String section = clean(entry.section, 40);
                if (section.isEmpty() || !out.settings.days.contains(entry.day)) {
                    continue;
                }
                if (entry.period < 0 || entry.period >= out.settings.periodCount) {
                    continue;
                }
                if (!courseIds.contains(safe(entry.courseId))
                        || !teacherIds.contains(safe(entry.teacherId))
                        || !roomIds.contains(safe(entry.roomId))) {
                    continue;
                }
                String duplicateKey = entry.day + "|" + entry.period + "|"
                        + section.toLowerCase(Locale.ROOT) + "|" + entry.courseId + "|"
                        + entry.teacherId + "|" + entry.roomId;
                if (!seenEntries.add(duplicateKey)) {
                    continue;
                }
                Models.Entry normalized = new Models.Entry();
                normalized.id = uniqueId(entry.id, "e", used);
                normalized.day = entry.day;
                normalized.period = entry.period;
                normalized.section = section;
                normalized.courseId = safe(entry.courseId);
                normalized.teacherId = safe(entry.teacherId);
                normalized.roomId = safe(entry.roomId);
                out.entries.add(normalized);
            }
        }

        return out;
    }

    private static Models.Settings normalizeSettings(Models.Settings incoming) {
        Models.Settings settings = new Models.Settings();
        if (incoming == null) {
            return settings;
        }
        settings.startTime = safe(incoming.startTime).matches("^([01]\\d|2[0-3]):[0-5]\\d$")
                ? incoming.startTime : "08:00";
        settings.periodMinutes = clamp(incoming.periodMinutes, 20, 180, 60);
        settings.periodCount = clamp(incoming.periodCount, 1, 12, 6);
        settings.days = normalizeDays(incoming.days);
        settings.term = clean(incoming.term, 60);
        return settings;
    }

    private static List<Integer> normalizeDays(List<Integer> days) {
        LinkedHashSet<Integer> clean = new LinkedHashSet<>();
        if (days != null) {
            for (Integer day : days) {
                if (day != null && day >= 0 && day <= 6) {
                    clean.add(day);
                }
            }
        }
        if (clean.isEmpty()) {
            clean.addAll(List.of(0, 1, 2, 3, 4));
        }
        return new ArrayList<>(clean);
    }

    private static List<Integer> parseDays(String value) {
        LinkedHashSet<Integer> days = new LinkedHashSet<>();
        if (value != null) {
            for (String part : value.split(",")) {
                try {
                    int day = Integer.parseInt(part.trim());
                    if (day >= 0 && day <= 6) {
                        days.add(day);
                    }
                } catch (NumberFormatException ignored) {
                    // Skip junk.
                }
            }
        }
        if (days.isEmpty()) {
            days.addAll(List.of(0, 1, 2, 3, 4));
        }
        return new ArrayList<>(days);
    }

    private static String joinDays(List<Integer> days) {
        StringBuilder out = new StringBuilder();
        for (Integer day : days) {
            if (out.length() > 0) {
                out.append(',');
            }
            out.append(day);
        }
        return out.toString();
    }

    private static String uniqueId(String raw, String prefix, Set<String> used) {
        String id = safe(raw);
        if (id.length() > 40) {
            id = id.substring(0, 40);
        }
        if (id.isEmpty() || used.contains(id)) {
            do {
                id = prefix + "_" + randomHex(8);
            } while (used.contains(id));
        }
        used.add(id);
        return id;
    }

    /* --------------------------------------------------------------- helpers */

    private static Models.Teacher teacher(String name, String department, String email) {
        Models.Teacher teacher = new Models.Teacher();
        teacher.id = "t_" + randomHex(8);
        teacher.name = name;
        teacher.department = department;
        teacher.email = email;
        return teacher;
    }

    private static Models.Room room(String name, int capacity, String kind) {
        Models.Room room = new Models.Room();
        room.id = "r_" + randomHex(8);
        room.name = name;
        room.capacity = capacity;
        room.kind = kind;
        return room;
    }

    private static Models.Course course(String code, String title, Models.Teacher teacher, int weekly) {
        Models.Course course = new Models.Course();
        course.id = "c_" + randomHex(8);
        course.code = code;
        course.title = title;
        course.teacherId = teacher.id;
        course.weeklyPeriods = weekly;
        return course;
    }

    private static Models.Entry entry(int day, int period, String section,
                                      Models.Course course, Models.Teacher teacher, Models.Room room) {
        Models.Entry entry = new Models.Entry();
        entry.id = "e_" + randomHex(8);
        entry.day = day;
        entry.period = period;
        entry.section = section;
        entry.courseId = course.id;
        entry.teacherId = teacher.id;
        entry.roomId = room.id;
        return entry;
    }

    private static String env(String name, String fallback) {
        String value = System.getenv(name);
        return value == null || value.isEmpty() ? fallback : value;
    }

    private static int intEnv(String name, int fallback) {
        try {
            return Integer.parseInt(env(name, String.valueOf(fallback)));
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    private static String randomHex(int bytes) {
        byte[] buffer = new byte[bytes];
        RANDOM.nextBytes(buffer);
        StringBuilder out = new StringBuilder(bytes * 2);
        for (byte b : buffer) {
            out.append(Character.forDigit((b >> 4) & 0xF, 16));
            out.append(Character.forDigit(b & 0xF, 16));
        }
        return out.toString();
    }

    private static String clean(String value, int max) {
        String trimmed = safe(value).replaceAll("\\s+", " ");
        return trimmed.length() <= max ? trimmed : trimmed.substring(0, max);
    }

    private static String safe(String value) {
        return value == null ? "" : value.trim();
    }

    private static int clamp(int value, int min, int max, int fallback) {
        if (value < min || value > max) {
            return fallback;
        }
        return value;
    }

    private static String normalizeEmail(String value) {
        return safe(value).toLowerCase(Locale.ROOT);
    }

    private static boolean isEmail(String value) {
        return value != null && value.matches("^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$");
    }
}
