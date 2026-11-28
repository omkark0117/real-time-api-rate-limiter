#include "crow.h"

#include <string>
#include <fstream>
#include <sstream>
#include <filesystem>
#include <iomanip>

#include "RateLimiter.h"

// ── Helpers ───────────────────────────────────────────────────────────────────

static const int DEFAULT_MAX_REQUESTS    = 5;
static const int DEFAULT_WINDOW_SECONDS  = 10;

// Read a file from disk and return its contents (empty string on failure).
static std::string readFile(const std::string& path)
{
    std::ifstream f(path, std::ios::in | std::ios::binary);
    if (!f) return {};
    std::ostringstream ss;
    ss << f.rdbuf();
    return ss.str();
}

// Set CORS headers on every response.
static void addCors(crow::response& res)
{
    res.set_header("Access-Control-Allow-Origin",  "*");
    res.set_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.set_header("Access-Control-Allow-Headers", "Content-Type, Authorization");
}

// Build a JSON response (also sets Content-Type).
static crow::response jsonResponse(int code, const std::string& body)
{
    crow::response res(code, body);
    res.set_header("Content-Type", "application/json");
    addCors(res);
    return res;
}

// ── main ─────────────────────────────────────────────────────────────────────

int main()
{
    RateLimiter rateLimiter(DEFAULT_MAX_REQUESTS, DEFAULT_WINDOW_SECONDS);

    crow::SimpleApp app;

    // ── Static Files ─────────────────────────────────────────────────────────

    CROW_ROUTE(app, "/")([]() {
        std::string html = readFile("frontend/index.html");
        if (html.empty()) html = readFile("../frontend/index.html");
        if (html.empty()) {
            crow::response res(200, "<h1>Real-Time Rate Limiter</h1><p>Frontend file not found.</p>");
            res.set_header("Content-Type", "text/html");
            addCors(res);
            return res;
        }
        crow::response res(200, html);
        res.set_header("Content-Type", "text/html");
        addCors(res);
        return res;
    });

    CROW_ROUTE(app, "/style.css")([]() {
        std::string css = readFile("frontend/style.css");
        if (css.empty()) css = readFile("../frontend/style.css");
        crow::response res(200, css);
        res.set_header("Content-Type", "text/css");
        addCors(res);
        return res;
    });

    CROW_ROUTE(app, "/script.js")([]() {
        std::string js = readFile("frontend/script.js");
        if (js.empty()) js = readFile("../frontend/script.js");
        crow::response res(200, js);
        res.set_header("Content-Type", "application/javascript");
        addCors(res);
        return res;
    });

    // ── Health ───────────────────────────────────────────────────────────────

    CROW_ROUTE(app, "/api/health")([]() {
        return jsonResponse(200, R"({"status":"ok","server":"Real-Time Rate Limiter C++ Crow"})");
    });

    // ── Get Configuration ────────────────────────────────────────────────────

    CROW_ROUTE(app, "/api/config")([&rateLimiter]() {
        std::ostringstream ss;
        ss << std::fixed << std::setprecision(2);
        ss << "{"
           << "\"limit\":" << rateLimiter.getMaxRequests() << ","
           << "\"windowSeconds\":" << rateLimiter.getWindowSeconds() << ","
           << "\"refillRate\":" << rateLimiter.getRefillRate() << ","
           << "\"leakRate\":" << rateLimiter.getLeakRate() << ","
           << "\"algorithm\":\"" << rateLimiter.getAlgorithm() << "\""
           << "}";
        return jsonResponse(200, ss.str());
    });

    // ── Update Configuration ─────────────────────────────────────────────────

    CROW_ROUTE(app, "/api/config").methods(crow::HTTPMethod::Post)
    ([&rateLimiter](const crow::request& req) {
        int maxReq = rateLimiter.getMaxRequests();
        int winSec = rateLimiter.getWindowSeconds();
        double refill = rateLimiter.getRefillRate();
        double leak = rateLimiter.getLeakRate();
        std::string algo = rateLimiter.getAlgorithm();

        auto jsonBody = crow::json::load(req.body);
        if (jsonBody) {
            if (jsonBody.has("limit")) maxReq = jsonBody["limit"].i();
            if (jsonBody.has("maxRequests")) maxReq = jsonBody["maxRequests"].i();
            if (jsonBody.has("windowSeconds")) winSec = jsonBody["windowSeconds"].i();
            if (jsonBody.has("refillRate")) {
                refill = jsonBody["refillRate"].d();
            }
            if (jsonBody.has("leakRate")) {
                leak = jsonBody["leakRate"].d();
            }
            if (jsonBody.has("algorithm")) {
                algo = jsonBody["algorithm"].s();
            }
        } else {
            // Also accept URL query parameters
            if (req.url_params.get("limit")) maxReq = std::stoi(req.url_params.get("limit"));
            if (req.url_params.get("windowSeconds")) winSec = std::stoi(req.url_params.get("windowSeconds"));
            if (req.url_params.get("refillRate")) refill = std::stod(req.url_params.get("refillRate"));
            if (req.url_params.get("leakRate")) leak = std::stod(req.url_params.get("leakRate"));
            if (req.url_params.get("algorithm")) algo = req.url_params.get("algorithm");
        }

        // C++ backend validation
        if (maxReq <= 0 || maxReq > 100000) {
            return jsonResponse(400, R"({"error":"limit/maxRequests must be between 1 and 100000"})");
        }
        if (winSec <= 0 || winSec > 86400) {
            return jsonResponse(400, R"({"error":"windowSeconds must be between 1 and 86400"})");
        }
        if (refill <= 0.0) {
            refill = static_cast<double>(maxReq) / winSec;
        }
        if (leak <= 0.0) {
            leak = static_cast<double>(maxReq) / winSec;
        }

        if (!algo.empty()) {
            rateLimiter.setAlgorithm(algo);
        }

        rateLimiter.updateConfig(maxReq, winSec, refill, leak);

        std::ostringstream ss;
        ss << std::fixed << std::setprecision(2);
        ss << "{"
           << "\"success\":true,"
           << "\"limit\":" << rateLimiter.getMaxRequests() << ","
           << "\"windowSeconds\":" << rateLimiter.getWindowSeconds() << ","
           << "\"refillRate\":" << rateLimiter.getRefillRate() << ","
           << "\"leakRate\":" << rateLimiter.getLeakRate() << ","
           << "\"algorithm\":\"" << rateLimiter.getAlgorithm() << "\""
           << "}";
        return jsonResponse(200, ss.str());
    });

    // ── Select Algorithm ─────────────────────────────────────────────────────

    CROW_ROUTE(app, "/api/algorithm").methods(crow::HTTPMethod::Post)
    ([&rateLimiter](const crow::request& req) {
        std::string algo;
        auto jsonBody = crow::json::load(req.body);
        if (jsonBody && jsonBody.has("algorithm")) {
            algo = jsonBody["algorithm"].s();
        } else if (req.url_params.get("name")) {
            algo = req.url_params.get("name");
        } else if (req.url_params.get("algorithm")) {
            algo = req.url_params.get("algorithm");
        }

        if (algo.empty()) {
            return jsonResponse(400, R"({"error":"algorithm name is required"})");
        }

        if (!rateLimiter.setAlgorithm(algo)) {
            return jsonResponse(400, R"({"error":"invalid algorithm name. Options: fixed_window, sliding_window, token_bucket, leaky_bucket"})");
        }

        std::ostringstream ss;
        ss << "{\"success\":true,\"algorithm\":\"" << rateLimiter.getAlgorithm() << "\"}";
        return jsonResponse(200, ss.str());
    });

    // ── Send Request (Evaluate Rate Limit) ───────────────────────────────────

    auto handleRateRequest = [&rateLimiter](const crow::request& req) {
        std::string cid;
        if (req.url_params.get("client_id")) {
            cid = req.url_params.get("client_id");
        } else {
            auto jsonBody = crow::json::load(req.body);
            if (jsonBody && jsonBody.has("client_id")) {
                cid = jsonBody["client_id"].s();
            }
        }

        if (cid.empty()) {
            return jsonResponse(400, R"({"error":"client_id is required"})");
        }
        if (cid.size() > 64) {
            return jsonResponse(400, R"({"error":"client_id must be 64 characters or fewer"})");
        }

        auto result = rateLimiter.allowRequest(cid);

        std::ostringstream ss;
        ss << std::fixed << std::setprecision(2);
        ss << "{"
           << "\"allowed\":" << (result.allowed ? "true" : "false") << ","
           << "\"remaining\":" << result.remaining << ","
           << "\"currentRequests\":" << result.currentRequests << ","
           << "\"limit\":" << result.limit << ","
           << "\"algorithm\":\"" << result.algorithm << "\","
           << "\"resetTimeRemaining\":" << result.resetTimeRemaining << ","
           << "\"currentTokens\":" << result.currentTokens << ","
           << "\"currentWater\":" << result.currentWater << ","
           << "\"clientId\":\"" << cid << "\","
           << "\"message\":\"" << result.message << "\""
           << "}";

        int code = result.allowed ? 200 : 429;
        return jsonResponse(code, ss.str());
    };

    CROW_ROUTE(app, "/api/request").methods(crow::HTTPMethod::Get, crow::HTTPMethod::Post)(handleRateRequest);

    // ── Status Check (No slot consumed) ──────────────────────────────────────

    CROW_ROUTE(app, "/api/status")([&rateLimiter](const crow::request& req) {
        auto clientId = req.url_params.get("client_id");
        if (!clientId || std::string(clientId).empty()) {
            return jsonResponse(400, R"({"error":"client_id is required"})");
        }
        std::string cid(clientId);
        if (cid.size() > 64) {
            return jsonResponse(400, R"({"error":"client_id must be 64 characters or fewer"})");
        }

        auto result = rateLimiter.getStatus(cid);

        std::ostringstream ss;
        ss << std::fixed << std::setprecision(2);
        ss << "{"
           << "\"allowed\":" << (result.allowed ? "true" : "false") << ","
           << "\"remaining\":" << result.remaining << ","
           << "\"currentRequests\":" << result.currentRequests << ","
           << "\"limit\":" << result.limit << ","
           << "\"algorithm\":\"" << result.algorithm << "\","
           << "\"resetTimeRemaining\":" << result.resetTimeRemaining << ","
           << "\"currentTokens\":" << result.currentTokens << ","
           << "\"currentWater\":" << result.currentWater << ","
           << "\"clientId\":\"" << cid << "\","
           << "\"message\":\"" << result.message << "\""
           << "}";

        return jsonResponse(200, ss.str());
    });

    // ── Reset Client / All ───────────────────────────────────────────────────

    CROW_ROUTE(app, "/api/reset").methods(crow::HTTPMethod::Post, crow::HTTPMethod::Get)
    ([&rateLimiter](const crow::request& req) {
        bool resetAllClients = false;
        std::string cid;

        if (req.url_params.get("all") && std::string(req.url_params.get("all")) == "true") {
            resetAllClients = true;
        }
        if (req.url_params.get("client_id")) {
            cid = req.url_params.get("client_id");
        }

        auto jsonBody = crow::json::load(req.body);
        if (jsonBody) {
            if (jsonBody.has("all") && jsonBody["all"].b()) resetAllClients = true;
            if (jsonBody.has("client_id")) cid = jsonBody["client_id"].s();
        }

        if (resetAllClients) {
            rateLimiter.resetAll();
            return jsonResponse(200, R"({"success":true,"message":"All clients and rate limiter statistics reset"})");
        } else if (!cid.empty()) {
            rateLimiter.resetClient(cid);
            return jsonResponse(200, R"({"success":true,"message":"Client )" + cid + R"( reset successfully"})");
        } else {
            return jsonResponse(400, R"({"error":"Specify client_id to reset or all=true"})");
        }
    });

    // ── Live Statistics ──────────────────────────────────────────────────────

    CROW_ROUTE(app, "/api/stats")([&rateLimiter]() {
        auto stats = rateLimiter.getStats();
        std::ostringstream ss;
        ss << std::fixed << std::setprecision(2);
        ss << "{"
           << "\"totalRequests\":" << stats.totalRequests << ","
           << "\"allowedRequests\":" << stats.allowedRequests << ","
           << "\"rejectedRequests\":" << stats.rejectedRequests << ","
           << "\"activeAlgorithm\":\"" << stats.activeAlgorithm << "\","
           << "\"limit\":" << stats.maxRequests << ","
           << "\"windowSeconds\":" << stats.windowSeconds << ","
           << "\"refillRate\":" << stats.refillRate << ","
           << "\"leakRate\":" << stats.leakRate << ","
           << "\"clients\":[";

        for (size_t i = 0; i < stats.topClients.size(); ++i) {
            const auto& c = stats.topClients[i];
            ss << "{"
               << "\"clientId\":\"" << c.clientId << "\","
               << "\"total\":" << c.total << ","
               << "\"allowed\":" << c.allowed << ","
               << "\"rejected\":" << c.rejected
               << "}";
            if (i + 1 < stats.topClients.size()) ss << ",";
        }
        ss << "]}";

        return jsonResponse(200, ss.str());
    });

    // ── CORS OPTIONS ─────────────────────────────────────────────────────────

    CROW_ROUTE(app, "/api/<path>").methods(crow::HTTPMethod::Options)
    ([](const crow::request&, const std::string&) {
        crow::response res(204);
        addCors(res);
        return res;
    });

    std::cout << "Rate Limiter server running on http://localhost:8080 ...\n";
    std::cout << "  Algorithms: Fixed Window, Sliding Window Log, Token Bucket, Leaky Bucket\n";
    std::cout << "  Default: Sliding Window Log (limit=" << DEFAULT_MAX_REQUESTS
              << ", window=" << DEFAULT_WINDOW_SECONDS << "s)\n";

    app.port(8080).multithreaded().run();
    return 0;
}
