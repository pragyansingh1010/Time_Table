package timetable;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * The authoritative conflict detector.
 *
 * <p>Every timetable entry occupies a real time interval: the bell schedule turns
 * a period number into a start and end minute. Two entries clash when the same
 * teacher, the same room or the same class group has two overlapping intervals
 * on the same day. Intervals that merely touch (one ends exactly when the next
 * begins) are not a clash.</p>
 *
 * <p>The rules are polymorphic ({@link ConflictRule} implementations) so a new
 * resource type can be added without touching the detection loop. The browser
 * engine in {@code js/store.js} mirrors these rules.</p>
 */
public final class ConflictDetector {
    private ConflictDetector() {
    }

    /** One kind of resource that cannot be in two places at once. */
    public interface ConflictRule {
        /** Stable identifier used by the UI ("teacher", "room", "section"). */
        String type();

        /** The resource reference for an entry, or "" when the entry has none. */
        String reference(Models.Entry entry);
    }

    public static final class TeacherRule implements ConflictRule {
        @Override
        public String type() {
            return "teacher";
        }

        @Override
        public String reference(Models.Entry entry) {
            return safe(entry.teacherId);
        }
    }

    public static final class RoomRule implements ConflictRule {
        @Override
        public String type() {
            return "room";
        }

        @Override
        public String reference(Models.Entry entry) {
            return safe(entry.roomId);
        }
    }

    public static final class SectionRule implements ConflictRule {
        @Override
        public String type() {
            return "section";
        }

        @Override
        public String reference(Models.Entry entry) {
            return safe(entry.section).toLowerCase(Locale.ROOT);
        }
    }

    private static final List<ConflictRule> RULES = List.of(
            new TeacherRule(), new RoomRule(), new SectionRule());

    /** Half-open interval overlap: touching intervals are fine. */
    public static boolean overlaps(int startA, int endA, int startB, int endB) {
        return startA < endB && startB < endA;
    }

    /** Minutes since midnight for the start of a period. */
    public static int startMinute(Models.Settings settings, int period) {
        return parseStart(settings == null ? null : settings.startTime)
                + period * (settings == null ? 60 : Math.max(1, settings.periodMinutes));
    }

    public static List<Models.Conflict> detect(Models.Workspace workspace) {
        List<Models.Conflict> conflicts = new ArrayList<>();
        if (workspace == null || workspace.entries == null || workspace.entries.isEmpty()) {
            return conflicts;
        }
        Models.Settings settings = workspace.settings == null ? new Models.Settings() : workspace.settings;
        int minutes = Math.max(1, settings.periodMinutes);

        for (ConflictRule rule : RULES) {
            Map<String, List<Models.Entry>> byResource = new LinkedHashMap<>();
            for (Models.Entry entry : workspace.entries) {
                if (entry == null || entry.period < 0 || entry.period >= settings.periodCount) {
                    continue;
                }
                String reference = rule.reference(entry);
                if (reference.isEmpty()) {
                    continue;
                }
                String key = entry.day + "|" + reference;
                byResource.computeIfAbsent(key, ignored -> new ArrayList<>()).add(entry);
            }

            for (List<Models.Entry> sameResource : byResource.values()) {
                if (sameResource.size() < 2) {
                    continue;
                }
                sameResource.sort(Comparator
                        .comparingInt((Models.Entry e) -> startMinute(settings, e.period))
                        .thenComparingInt(e -> e.period)
                        .thenComparing(e -> safe(e.id)));

                int i = 0;
                while (i < sameResource.size()) {
                    Models.Entry first = sameResource.get(i);
                    int clusterEnd = startMinute(settings, first.period) + minutes;
                    List<Models.Entry> cluster = new ArrayList<>();
                    cluster.add(first);

                    int j = i + 1;
                    while (j < sameResource.size()) {
                        Models.Entry next = sameResource.get(j);
                        int nextStart = startMinute(settings, next.period);
                        int nextEnd = nextStart + minutes;
                        if (!overlaps(startMinute(settings, first.period), clusterEnd, nextStart, nextEnd)) {
                            break;
                        }
                        cluster.add(next);
                        clusterEnd = Math.max(clusterEnd, nextEnd);
                        j++;
                    }

                    if (cluster.size() > 1) {
                        Models.Conflict group = new Models.Conflict(
                                rule.type(), rule.reference(first), first.day, first.period);
                        group.entries.addAll(cluster);
                        group.label = labelFor(workspace, group);
                        conflicts.add(group);
                    }
                    i = j;
                }
            }
        }

        conflicts.sort(Comparator
                .comparingInt((Models.Conflict c) -> c.day)
                .thenComparingInt(c -> c.period)
                .thenComparing(c -> c.type)
                .thenComparing(c -> safe(c.label)));
        return conflicts;
    }

    private static String labelFor(Models.Workspace workspace, Models.Conflict group) {
        switch (group.type) {
            case "section":
                return group.entries.isEmpty() ? "" : group.entries.get(0).section;
            case "teacher":
                if (workspace.teachers != null) {
                    for (Models.Teacher teacher : workspace.teachers) {
                        if (teacher.id != null && teacher.id.equals(group.refId)) {
                            return teacher.name;
                        }
                    }
                }
                return "Teacher";
            default:
                if (workspace.rooms != null) {
                    for (Models.Room room : workspace.rooms) {
                        if (room.id != null && room.id.equals(group.refId)) {
                            return room.name;
                        }
                    }
                }
                return "Room";
        }
    }

    private static int parseStart(String value) {
        String text = safe(value);
        if (!text.matches("^([01]\\d|2[0-3]):[0-5]\\d$")) {
            return 8 * 60;
        }
        return Integer.parseInt(text.substring(0, 2)) * 60 + Integer.parseInt(text.substring(3));
    }

    private static String safe(String value) {
        return value == null ? "" : value.trim();
    }
}
