#pragma once
#include <string>
#include <unordered_map>
#include <mutex>
#include <chrono>
#include "IRateLimiterAlgorithm.h"

class LeakyBucket : public IRateLimiterAlgorithm {
public:
    LeakyBucket(int capacity = 5, int windowSeconds = 10, double leakRate = 1.0);
    ~LeakyBucket() override = default;

    RateLimitResult allowRequest(const std::string& clientId) override;
    RateLimitResult getStatus(const std::string& clientId) override;
    void resetClient(const std::string& clientId) override;
    void resetAll() override;

    std::string getAlgorithmName() const override { return "leaky_bucket"; }
    void setConfig(int maxRequests, int windowSeconds, double refillRate = 0.0, double leakRate = 0.0) override;

    int getMaxRequests() const override { return m_capacity; }
    int getWindowSeconds() const override { return m_windowSeconds; }
    double getRefillRate() const override { return m_refillRate; }
    double getLeakRate() const override { return m_leakRate; }

private:
    struct LeakyEntry {
        double waterLevel = 0.0;
        std::chrono::steady_clock::time_point lastLeakTime = std::chrono::steady_clock::now();
    };

    int m_capacity;
    int m_windowSeconds;
    double m_refillRate;
    double m_leakRate; // requests/sec leaked

    mutable std::mutex m_mutex;
    std::unordered_map<std::string, LeakyEntry> m_clients;

    void leak(LeakyEntry& entry, const std::chrono::steady_clock::time_point& now);
};
