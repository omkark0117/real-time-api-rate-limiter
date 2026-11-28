#pragma once
#include <string>
#include <unordered_map>
#include <mutex>
#include <chrono>
#include "IRateLimiterAlgorithm.h"

class TokenBucket : public IRateLimiterAlgorithm {
public:
    TokenBucket(int capacity = 5, int windowSeconds = 10, double refillRate = 1.0);
    ~TokenBucket() override = default;

    RateLimitResult allowRequest(const std::string& clientId) override;
    RateLimitResult getStatus(const std::string& clientId) override;
    void resetClient(const std::string& clientId) override;
    void resetAll() override;

    std::string getAlgorithmName() const override { return "token_bucket"; }
    void setConfig(int maxRequests, int windowSeconds, double refillRate = 0.0, double leakRate = 0.0) override;

    int getMaxRequests() const override { return m_capacity; }
    int getWindowSeconds() const override { return m_windowSeconds; }
    double getRefillRate() const override { return m_refillRate; }
    double getLeakRate() const override { return m_leakRate; }

private:
    struct BucketEntry {
        double tokens = 0.0;
        std::chrono::steady_clock::time_point lastRefillTime;
        bool initialized = false;
    };

    int m_capacity;
    int m_windowSeconds;
    double m_refillRate; // tokens per second
    double m_leakRate;

    mutable std::mutex m_mutex;
    std::unordered_map<std::string, BucketEntry> m_clients;

    void refill(BucketEntry& entry, const std::chrono::steady_clock::time_point& now);
};
