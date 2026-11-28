#pragma once

#include <string>
#include <memory>
#include <unordered_map>
#include <mutex>
#include <vector>
#include <chrono>

#include "RateLimitResult.h"
#include "IRateLimiterAlgorithm.h"
#include "FixedWindowCounter.h"
#include "SlidingWindowLog.h"
#include "TokenBucket.h"
#include "LeakyBucket.h"

struct ClientStat {
    std::string clientId;
    long long total = 0;
    long long allowed = 0;
    long long rejected = 0;
};

struct RateLimiterStats {
    long long totalRequests = 0;
    long long allowedRequests = 0;
    long long rejectedRequests = 0;
    std::string activeAlgorithm = "sliding_window";
    int maxRequests = 5;
    int windowSeconds = 10;
    double refillRate = 1.0;
    double leakRate = 1.0;
    std::vector<ClientStat> topClients;
};

class RateLimiter {
public:
    RateLimiter(int maxRequests = 5, int windowSeconds = 10);
    ~RateLimiter() = default;

    // Core rate-limiting methods (backward-compatible)
    RateLimitResult allowRequest(const std::string& clientId);
    RateLimitResult getStatus(const std::string& clientId);
    void resetClient(const std::string& clientId);
    void resetAll();

    // Multi-algorithm configuration
    bool setAlgorithm(const std::string& algorithmName);
    std::string getAlgorithm() const;

    void updateConfig(int maxRequests, int windowSeconds, double refillRate = 0.0, double leakRate = 0.0);

    int getMaxRequests() const;
    int getWindowSeconds() const;
    double getRefillRate() const;
    double getLeakRate() const;

    // Live monitoring statistics
    RateLimiterStats getStats() const;

private:
    int m_maxRequests;
    int m_windowSeconds;
    double m_refillRate;
    double m_leakRate;
    std::string m_activeAlgorithmName;

    mutable std::mutex m_mutex;

    // Algorithm instances
    std::shared_ptr<FixedWindowCounter> m_fixedWindow;
    std::shared_ptr<SlidingWindowLog> m_slidingWindow;
    std::shared_ptr<TokenBucket> m_tokenBucket;
    std::shared_ptr<LeakyBucket> m_leakyBucket;

    IRateLimiterAlgorithm* m_activeAlgorithm;

    // Metrics tracking
    long long m_totalRequests = 0;
    long long m_allowedRequests = 0;
    long long m_rejectedRequests = 0;
    std::unordered_map<std::string, ClientStat> m_clientStats;
};
