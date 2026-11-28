#pragma once
#include <string>
#include <deque>
#include <unordered_map>
#include <mutex>
#include <chrono>
#include "IRateLimiterAlgorithm.h"

class SlidingWindowLog : public IRateLimiterAlgorithm {
public:
    SlidingWindowLog(int maxRequests = 5, int windowSeconds = 10);
    ~SlidingWindowLog() override = default;

    RateLimitResult allowRequest(const std::string& clientId) override;
    RateLimitResult getStatus(const std::string& clientId) override;
    void resetClient(const std::string& clientId) override;
    void resetAll() override;

    std::string getAlgorithmName() const override { return "sliding_window"; }
    void setConfig(int maxRequests, int windowSeconds, double refillRate = 0.0, double leakRate = 0.0) override;

    int getMaxRequests() const override { return m_maxRequests; }
    int getWindowSeconds() const override { return m_windowSeconds; }
    double getRefillRate() const override { return m_refillRate; }
    double getLeakRate() const override { return m_leakRate; }

private:
    int m_maxRequests;
    int m_windowSeconds;
    double m_refillRate;
    double m_leakRate;
    std::chrono::seconds m_windowDuration;

    mutable std::mutex m_mutex;
    std::unordered_map<std::string, std::deque<std::chrono::steady_clock::time_point>> m_clients;

    void pruneExpired(std::deque<std::chrono::steady_clock::time_point>& dq,
                      const std::chrono::steady_clock::time_point& now);
};
