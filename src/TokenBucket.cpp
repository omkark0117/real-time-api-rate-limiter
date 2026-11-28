#include "TokenBucket.h"
#include <algorithm>
#include <cmath>

TokenBucket::TokenBucket(int capacity, int windowSeconds, double refillRate)
    : m_capacity(capacity > 0 ? capacity : 5),
      m_windowSeconds(windowSeconds > 0 ? windowSeconds : 10),
      m_refillRate(refillRate > 0.0 ? refillRate : (static_cast<double>(capacity) / (windowSeconds > 0 ? windowSeconds : 10))),
      m_leakRate(m_refillRate)
{
}

void TokenBucket::setConfig(int maxRequests, int windowSeconds, double refillRate, double leakRate)
{
    std::lock_guard<std::mutex> lock(m_mutex);
    m_capacity = (maxRequests > 0) ? maxRequests : 1;
    m_windowSeconds = (windowSeconds > 0) ? windowSeconds : 1;
    m_refillRate = (refillRate > 0.0) ? refillRate : (static_cast<double>(m_capacity) / m_windowSeconds);
    m_leakRate = (leakRate > 0.0) ? leakRate : m_refillRate;
}

void TokenBucket::refill(BucketEntry& entry, const std::chrono::steady_clock::time_point& now)
{
    if (!entry.initialized) {
        entry.tokens = static_cast<double>(m_capacity);
        entry.lastRefillTime = now;
        entry.initialized = true;
        return;
    }

    double elapsed = std::chrono::duration<double>(now - entry.lastRefillTime).count();
    if (elapsed > 0.0) {
        entry.tokens = std::min(static_cast<double>(m_capacity), entry.tokens + elapsed * m_refillRate);
        entry.lastRefillTime = now;
    }
}

RateLimitResult TokenBucket::allowRequest(const std::string& clientId)
{
    std::lock_guard<std::mutex> lock(m_mutex);
    auto now = std::chrono::steady_clock::now();
    auto& entry = m_clients[clientId];

    refill(entry, now);

    double resetTime = 0.0;
    if (entry.tokens < 1.0 && m_refillRate > 0.0) {
        resetTime = (1.0 - entry.tokens) / m_refillRate;
    }

    if (entry.tokens >= 1.0) {
        entry.tokens -= 1.0;
        int remaining = static_cast<int>(std::floor(entry.tokens));
        int currentRequests = m_capacity - remaining;
        return RateLimitResult{
            true,
            remaining,
            currentRequests,
            m_capacity,
            "token_bucket",
            resetTime,
            "Token consumed successfully",
            entry.tokens,
            0.0,
            clientId
        };
    } else {
        int remaining = 0;
        int currentRequests = m_capacity;
        return RateLimitResult{
            false,
            remaining,
            currentRequests,
            m_capacity,
            "token_bucket",
            resetTime,
            "Rate limit exceeded: bucket empty (no tokens)",
            entry.tokens,
            0.0,
            clientId
        };
    }
}

RateLimitResult TokenBucket::getStatus(const std::string& clientId)
{
    std::lock_guard<std::mutex> lock(m_mutex);
    auto it = m_clients.find(clientId);
    auto now = std::chrono::steady_clock::now();

    if (it == m_clients.end()) {
        return RateLimitResult{
            true,
            m_capacity,
            0,
            m_capacity,
            "token_bucket",
            0.0,
            "Client bucket full of tokens",
            static_cast<double>(m_capacity),
            0.0,
            clientId
        };
    }

    BucketEntry copyEntry = it->second;
    refill(copyEntry, now);

    double resetTime = 0.0;
    if (copyEntry.tokens < 1.0 && m_refillRate > 0.0) {
        resetTime = (1.0 - copyEntry.tokens) / m_refillRate;
    }

    int remaining = static_cast<int>(std::floor(copyEntry.tokens));
    int current = m_capacity - remaining;

    return RateLimitResult{
        copyEntry.tokens >= 1.0,
        remaining,
        current,
        m_capacity,
        "token_bucket",
        resetTime,
        copyEntry.tokens >= 1.0 ? "Tokens available" : "Bucket empty",
        copyEntry.tokens,
        0.0,
        clientId
    };
}

void TokenBucket::resetClient(const std::string& clientId)
{
    std::lock_guard<std::mutex> lock(m_mutex);
    m_clients.erase(clientId);
}

void TokenBucket::resetAll()
{
    std::lock_guard<std::mutex> lock(m_mutex);
    m_clients.clear();
}
