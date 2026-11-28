#pragma once
#include <string>

struct RateLimitResult {
    bool allowed = false;
    int remaining = 0;
    int currentRequests = 0;
    int limit = 0;
    std::string algorithm = "";
    double resetTimeRemaining = 0.0;
    std::string message = "";
    double currentTokens = 0.0;
    double currentWater = 0.0;
    std::string clientId = "";

    RateLimitResult() = default;

    RateLimitResult(bool a, int rem, int cur, int lim,
                    const std::string& algo = "", double rst = 0.0,
                    const std::string& msg = "", double tokens = 0.0,
                    double water = 0.0, const std::string& cid = "")
        : allowed(a), remaining(rem), currentRequests(cur), limit(lim),
          algorithm(algo), resetTimeRemaining(rst), message(msg),
          currentTokens(tokens), currentWater(water), clientId(cid) {}
};
