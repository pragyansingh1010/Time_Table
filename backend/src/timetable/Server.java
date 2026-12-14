package timetable;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParseException;
import com.google.gson.JsonParser;
import com.sun.net.httpserver.Headers;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.Executors;

/** Java 21 HTTP server: JSON API + the static TIME TABLE front end. */
public final class Server {
    private static final Gson GSON = new GsonBuilder().disableHtmlEscaping().create();
    private static final String SESSION_COOKIE = "tt_session";
    private static final int SESSION_MAX_AGE = 30 * 24 * 60 * 60;
    private static final int MAX_BODY = 2 * 1024 * 1024;
    private static final List<String> ALLOWED_PAGES = List.of(
            "index.html", "login.html", "signup.html", "dashboard.html");
    private static final List<String> ALLOWED_DIRS = List.of("css", "js", "assets");

    private final Db db = new Db();
    private final int port;
    private final Path staticRoot;

    private Server(int port, Path staticRoot) {
        this.port = port;
        this.staticRoot = staticRoot;
    }

    public static void main(String[] args) throws Exception {
        int port = intEnv("TT_PORT", 8090);
        String host = env("TT_HOST", "127.0.0.1");
        Path root = resolveStaticRoot();

        Server app = new Server(port, root);
        app.start(host);
    }

    private void start(String host) throws Exception {
        db.init();
        HttpServer server = HttpServer.create(new InetSocketAddress(host, port), 0);
        server.createContext("/", this::handle);
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        Runtime.getRuntime().addShutdownHook(new Thread(() -> server.stop(1)));
        server.start();

        System.out.println("TIME TABLE server");
        System.out.println("  URL      http://" + host + ":" + port + "/");
        System.out.println("  Static   " + staticRoot);
        System.out.println("  Database " + env("TT_DB_USER", "timetable") + "@"
                + env("TT_DB_HOST", "127.0.0.1") + ":" + intEnv("TT_DB_PORT", 3307)
                + "/" + env("TT_DB_NAME", "timetable"));
        System.out.println("Press Ctrl+C to stop.");
    }

    private void handle(HttpExchange exchange) {
        try {
            String path = exchange.getRequestURI().getPath();
            if (path.startsWith("/api/")) {
                handleApi(exchange, path);
            } else {
                serveStatic(exchange, path);
            }
        } catch (Exception e) {
            if (e instanceof IOException) {
                String message = e.getMessage();
                if ("Invalid JSON body".equals(message) || "Request body is too large".equals(message)) {
                    safeError(exchange, 400, "body", "The request body was not valid JSON.");
                    return;
                }
            }
            e.printStackTrace();
            safeError(exchange, 500, "server", "The server could not complete that request.");
        } finally {
            exchange.close();
        }
    }

    /* ------------------------------------------------------------------- API */

    private void handleApi(HttpExchange exchange, String path) throws Exception {
        String method = exchange.getRequestMethod().toUpperCase(Locale.ROOT);

        if ("OPTIONS".equals(method)) {
            exchange.getResponseHeaders().add("Allow", "GET, POST, PUT, OPTIONS");
            exchange.sendResponseHeaders(204, -1);
            return;
        }

        if ("/api/health".equals(path) && "GET".equals(method)) {
            JsonObject body = json(true);
            body.addProperty("service", "time-table");
            body.addProperty("database", "mysql");
            try (var connection = db.openDatabase()) {
                body.addProperty("databaseConnected", connection.isValid(2));
            } catch (Exception e) {
                sendJson(exchange, 503, json(false));
                return;
            }
            sendJson(exchange, 200, body);
            return;
        }

        if ("/api/auth/signup".equals(path) && "POST".equals(method)) {
            JsonObject input = readBody(exchange);
            Db.AuthResult result = db.signup(string(input, "name"), string(input, "email"), string(input, "password"));
            if (!result.ok) {
                sendJson(exchange, "exists".equals(result.code) ? 409 : 400, fail(result.code));
                return;
            }
            String token = db.createSession(result.user.id);
            JsonObject body = json(true);
            body.add("user", GSON.toJsonTree(result.user));
            sendJson(exchange, 200, body, sessionCookie(token, SESSION_MAX_AGE));
            return;
        }

        if ("/api/auth/login".equals(path) && "POST".equals(method)) {
            JsonObject input = readBody(exchange);
            Db.AuthResult result = db.login(string(input, "email"), string(input, "password"));
            if (!result.ok) {
                int status = "email".equals(result.code) || "password".equals(result.code) ? 400 : 401;
                sendJson(exchange, status, fail(result.code));
                return;
            }
            String token = db.createSession(result.user.id);
            JsonObject body = json(true);
            body.add("user", GSON.toJsonTree(result.user));
            sendJson(exchange, 200, body, sessionCookie(token, SESSION_MAX_AGE));
            return;
        }

        if ("/api/auth/logout".equals(path) && "POST".equals(method)) {
            db.deleteSession(token(exchange));
            sendJson(exchange, 200, json(true), sessionCookie("", 0));
            return;
        }

        if ("/api/auth/me".equals(path) && "GET".equals(method)) {
            Models.User user = currentUser(exchange);
            if (user == null) {
                sendJson(exchange, 401, fail("auth"));
                return;
            }
            JsonObject body = json(true);
            body.add("user", GSON.toJsonTree(user));
            sendJson(exchange, 200, body);
            return;
        }

        Models.User user = currentUser(exchange);
        if (user == null) {
            sendJson(exchange, 401, fail("auth"));
            return;
        }

        if ("/api/auth/profile".equals(path) && "PUT".equals(method)) {
            JsonObject input = readBody(exchange);
            String code = db.rename(user.id, string(input, "name"));
            if (code != null) {
                sendJson(exchange, 400, fail(code));
                return;
            }
            user.name = string(input, "name").trim().replaceAll("\\s+", " ");
            JsonObject body = json(true);
            body.add("user", GSON.toJsonTree(user));
            sendJson(exchange, 200, body);
            return;
        }

        if ("/api/auth/password".equals(path) && "PUT".equals(method)) {
            JsonObject input = readBody(exchange);
            String code = db.changePassword(user.id,
                    string(input, "currentPassword"), string(input, "newPassword"));
            if (code != null) {
                sendJson(exchange, 400, fail(code));
                return;
            }
            sendJson(exchange, 200, json(true));
            return;
        }

        if ("/api/workspace".equals(path) && "GET".equals(method)) {
            Models.Workspace workspace = db.loadWorkspace(user.id);
            sendWorkspace(exchange, 200, workspace);
            return;
        }

        if ("/api/workspace".equals(path) && "PUT".equals(method)) {
            JsonObject input = readBody(exchange);
            JsonElement workspaceElement = input.has("workspace") ? input.get("workspace") : input;
            Models.Workspace incoming;
            try {
                incoming = GSON.fromJson(workspaceElement, Models.Workspace.class);
            } catch (JsonParseException e) {
                sendJson(exchange, 400, fail("workspace"));
                return;
            }
            Models.Workspace saved = db.saveWorkspace(user.id, incoming);
            sendWorkspace(exchange, 200, saved);
            return;
        }

        if ("/api/workspace/sample".equals(path) && "POST".equals(method)) {
            Models.Workspace sample = db.seedSample(user.id);
            if (sample == null) {
                sendJson(exchange, 409, fail("not-empty"));
                return;
            }
            sendWorkspace(exchange, 200, sample);
            return;
        }

        if ("/api/conflicts".equals(path) && "GET".equals(method)) {
            Models.Workspace workspace = db.loadWorkspace(user.id);
            JsonObject body = json(true);
            body.add("conflicts", GSON.toJsonTree(ConflictDetector.detect(workspace)));
            body.addProperty("count", ConflictDetector.detect(workspace).size());
            sendJson(exchange, 200, body);
            return;
        }

        safeError(exchange, 404, "not-found", "Unknown API endpoint.");
    }

    private void sendWorkspace(HttpExchange exchange, int status, Models.Workspace workspace) throws IOException {
        JsonObject body = json(true);
        body.add("workspace", GSON.toJsonTree(workspace));
        body.add("conflicts", GSON.toJsonTree(ConflictDetector.detect(workspace)));
        sendJson(exchange, status, body);
    }

    private Models.User currentUser(HttpExchange exchange) throws Exception {
        return db.userForToken(token(exchange));
    }

    /* ---------------------------------------------------------------- static */

    private void serveStatic(HttpExchange exchange, String rawPath) throws IOException {
        String method = exchange.getRequestMethod().toUpperCase(Locale.ROOT);
        if (!"GET".equals(method) && !"HEAD".equals(method)) {
            sendText(exchange, 405, "Method not allowed");
            return;
        }

        String path;
        try {
            path = URLDecoder.decode(rawPath, StandardCharsets.UTF_8);
        } catch (IllegalArgumentException e) {
            sendText(exchange, 400, "Bad request");
            return;
        }

        if (path.isEmpty() || "/".equals(path)) {
            path = "/index.html";
        }
        if (path.contains("..") || path.contains("\\")) {
            sendText(exchange, 404, "Not found");
            return;
        }

        if ("/js/api-config.js".equals(path)) {
            byte[] bytes = ("window.TT_API_MODE = true;\n"
                    + "window.TT_API_BASE = '/api';\n").getBytes(StandardCharsets.UTF_8);
            Headers headers = exchange.getResponseHeaders();
            headers.set("Content-Type", "text/javascript; charset=utf-8");
            headers.set("Cache-Control", "no-store");
            securityHeaders(headers);
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream out = exchange.getResponseBody()) {
                out.write(bytes);
            }
            return;
        }

        String relative = path.substring(1);
        String first = relative.contains("/") ? relative.substring(0, relative.indexOf('/')) : relative;
        boolean allowed = ALLOWED_PAGES.contains(relative)
                || (ALLOWED_DIRS.contains(first) && relative.length() > first.length() + 1);
        if (!allowed) {
            sendText(exchange, 404, "Not found");
            return;
        }

        Path file = staticRoot.resolve(relative).normalize();
        if (!file.startsWith(staticRoot) || !Files.isRegularFile(file)) {
            sendText(exchange, 404, "Not found");
            return;
        }

        byte[] bytes = Files.readAllBytes(file);
        Headers headers = exchange.getResponseHeaders();
        headers.set("Content-Type", contentType(relative));
        headers.set("Cache-Control", "no-store");
        securityHeaders(headers);
        exchange.sendResponseHeaders(200, "HEAD".equals(method) ? -1 : bytes.length);
        if (!"HEAD".equals(method)) {
            try (OutputStream out = exchange.getResponseBody()) {
                out.write(bytes);
            }
        }
    }

    private static void securityHeaders(Headers headers) {
        headers.set("X-Content-Type-Options", "nosniff");
        headers.set("Referrer-Policy", "no-referrer");
        headers.set("X-Frame-Options", "DENY");
        headers.set("Content-Security-Policy",
                "default-src 'self'; style-src 'self' 'unsafe-inline'; "
                        + "script-src 'self'; img-src 'self' data:; font-src 'self' data:; "
                        + "connect-src 'self'; base-uri 'self'; form-action 'self'");
    }

    private static String contentType(String path) {
        String lower = path.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".html")) return "text/html; charset=utf-8";
        if (lower.endsWith(".css")) return "text/css; charset=utf-8";
        if (lower.endsWith(".js")) return "text/javascript; charset=utf-8";
        if (lower.endsWith(".json")) return "application/json; charset=utf-8";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".ico")) return "image/x-icon";
        if (lower.endsWith(".woff2")) return "font/woff2";
        if (lower.endsWith(".woff")) return "font/woff";
        return "application/octet-stream";
    }

    /* ------------------------------------------------------------------ JSON */

    private static JsonObject readBody(HttpExchange exchange) throws IOException {
        String declared = exchange.getRequestHeaders().getFirst("Content-Length");
        if (declared != null) {
            try {
                if (Long.parseLong(declared) > MAX_BODY) {
                    throw new IOException("Request body is too large");
                }
            } catch (NumberFormatException ignored) {
                // Let the read below decide.
            }
        }
        byte[] bytes;
        try (InputStream in = exchange.getRequestBody()) {
            bytes = in.readNBytes(MAX_BODY + 1);
        }
        if (bytes.length > MAX_BODY) {
            throw new IOException("Request body is too large");
        }
        String text = new String(bytes, StandardCharsets.UTF_8).trim();
        if (text.isEmpty()) {
            return new JsonObject();
        }
        try {
            JsonElement element = JsonParser.parseString(text);
            if (!element.isJsonObject()) {
                throw new JsonParseException("Expected a JSON object");
            }
            return element.getAsJsonObject();
        } catch (JsonParseException e) {
            throw new IOException("Invalid JSON body", e);
        }
    }

    private static String string(JsonObject object, String name) {
        JsonElement element = object.get(name);
        return element == null || element.isJsonNull() ? "" : element.getAsString();
    }

    private static JsonObject json(boolean ok) {
        JsonObject body = new JsonObject();
        body.addProperty("ok", ok);
        return body;
    }

    private static JsonObject fail(String code) {
        JsonObject body = json(false);
        body.addProperty("code", code);
        body.addProperty("message", messageFor(code));
        return body;
    }

    private static String messageFor(String code) {
        return switch (code == null ? "" : code) {
            case "name" -> "Please enter your full name.";
            case "email" -> "Please enter a valid email address.";
            case "password" -> "Your password must be at least 6 characters.";
            case "exists" -> "An account with that email already exists.";
            case "no-account" -> "No account was found for that email.";
            case "bad-password" -> "That password is incorrect.";
            case "current-password" -> "Your current password is incorrect.";
            case "auth" -> "Please log in first.";
            case "not-empty" -> "The workspace already contains data.";
            case "workspace" -> "The workspace data was not valid.";
            default -> "That request could not be completed.";
        };
    }

    private void sendJson(HttpExchange exchange, int status, JsonObject body) throws IOException {
        sendJson(exchange, status, body, null);
    }

    private void sendJson(HttpExchange exchange, int status, JsonObject body, String cookie) throws IOException {
        Headers headers = exchange.getResponseHeaders();
        headers.set("Content-Type", "application/json; charset=utf-8");
        headers.set("Cache-Control", "no-store");
        headers.set("X-Content-Type-Options", "nosniff");
        if (cookie != null) {
            headers.add("Set-Cookie", cookie);
        }
        byte[] bytes = GSON.toJson(body).getBytes(StandardCharsets.UTF_8);
        exchange.sendResponseHeaders(status, bytes.length);
        try (OutputStream out = exchange.getResponseBody()) {
            out.write(bytes);
        }
    }

    private static void safeError(HttpExchange exchange, int status, String code, String message) {
        try {
            JsonObject body = json(false);
            body.addProperty("code", code);
            body.addProperty("message", message);
            byte[] bytes = GSON.toJson(body).getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
            exchange.sendResponseHeaders(status, bytes.length);
            try (OutputStream out = exchange.getResponseBody()) {
                out.write(bytes);
            }
        } catch (IOException ignored) {
            // The connection may already be closed.
        }
    }

    private static void sendText(HttpExchange exchange, int status, String message) throws IOException {
        byte[] bytes = message.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "text/plain; charset=utf-8");
        exchange.sendResponseHeaders(status, bytes.length);
        try (OutputStream out = exchange.getResponseBody()) {
            out.write(bytes);
        }
    }

    /* ----------------------------------------------------------------- auth */

    private static String token(HttpExchange exchange) {
        List<String> headers = exchange.getRequestHeaders().get("Cookie");
        if (headers == null) {
            return "";
        }
        for (String header : headers) {
            for (String part : header.split(";")) {
                String trimmed = part.trim();
                int eq = trimmed.indexOf('=');
                if (eq > 0 && SESSION_COOKIE.equals(trimmed.substring(0, eq))) {
                    return trimmed.substring(eq + 1);
                }
            }
        }
        return "";
    }

    private static String sessionCookie(String token, int maxAge) {
        return SESSION_COOKIE + "=" + token
                + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + maxAge;
    }

    /* --------------------------------------------------------------- config */

    private static Path resolveStaticRoot() throws IOException {
        String configured = System.getProperty("tt.static", env("TT_STATIC_DIR", ""));
        if (!configured.isEmpty()) {
            Path path = Path.of(configured).toAbsolutePath().normalize();
            if (!Files.isRegularFile(path.resolve("index.html"))) {
                throw new IOException("TT_STATIC_DIR does not contain index.html: " + path);
            }
            return path;
        }

        Path cwd = Path.of("").toAbsolutePath().normalize();
        List<Path> candidates = List.of(cwd, cwd.getParent() == null ? cwd : cwd.getParent());
        for (Path candidate : candidates) {
            if (Files.isRegularFile(candidate.resolve("index.html"))
                    && Files.isDirectory(candidate.resolve("css"))) {
                return candidate;
            }
        }
        throw new IOException("Could not find the front end. Set TT_STATIC_DIR to the project folder.");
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
}
