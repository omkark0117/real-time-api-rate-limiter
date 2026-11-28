#include "LeakyBucket.h"
#include <algorithm>
#include <cmath>

LeakyBucket::LeakyBucket(int capacity, int windowSeconds, double leakRate)
    : m_capacity(capacity > 0 ? capacity : 5),
      m_windowSeconds(windowSeconds > 0 ? windowSeconds : 10),
      m_refillRate(static_cast<double>(capacity) / (windowSeconds > 0 ? windowSeconds : 10)),
      m_leakRate(leakRate > 0.0 ? leakRate : (static_cast<double>(capacity) / (windowSeconds > 0 ? windowSeconds : 10)))
{
}

void LeakyBucket::setConfig(int maxRequests, int windowSeconds, double refillRate, double leakRate)
{
    std::lock_guard<std::mutex> lock(m_mutex);
    m_capacity = (maxRequests > 0) ? maxRequests : 1;
    m_windowSeconds = (windowSeconds > 0) ? windowSeconds : 1;
    m_refillRate = (refillRate > 0.0) ? refillRate : (static_cast<double>(m_capacity) / m_windowSeconds);
    m_leakRate = (leakRate > 0.0) ? leakRate : (static_cast<double>(m_capacity) / m_windowSeconds);
}

void LeakyBucket::leak(LeakyEntry& entry, const std::chrono::steady_clock::time_point& now)
{
    double elapsed = std::chrono::duration<double>(now - entry.lastLeakTime).count();
    if (elapsed > 0.0) {
        entry.waterLevel = std::max(0.0, entry.waterLevel - elapsed * m_leakRate);
        entry.lastLeakTime = now;
    }
}

RateLimitResult LeakyBucket::allowRequest(const std::string& clientId)
{
    std::lock_guard<std::mutex> lock(m_mutex);
    auto now = std::chrono::steady_clock::now();
    auto& entry = m_clients[clientId];

    leak(entry, now);

    double resetTime = 0.0;
    if (entry.waterLevel > 0.0 && m_leakRate > 0.0) {
        resetTime = entry.waterLevel / m_leakRate;
    }

    if (entry.waterLevel + 1.0 <= static_cast<double>(m_capacity)) {
        entry.waterLevel += 1.0;
        int remaining = std::max(0, static_cast<int>(std::floor(static_cast<double>(m_capacity) - entry.waterLevel)));
        int currentRequests = static_cast<int>(std::ceil(entry.waterLevel));
        return RateLimitResult{
            true,
            remaining,
            currentRequests,
            m_capacity,
            "leaky_bucket",
            resetTime,
            "Request admitted to leaky queue",
            0.0,
            entry.waterLevel,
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
            "leaky_bucket",
            resetTime,
            "Rate limit exceeded: bucket overflowed",
            0.0,
            entry.waterLevel,
            clientId
        };
    }
}

RateLimitResult LeakyBucket::getStatus(const std::string& clientId)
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
            "leaky_bucket",
            0.0,
            "Leaky bucket empty (full capacity available)",
            0.0,
            0.0,
            clientId
        };
    }

    LeakyEntry copyEntry = it->second;
    leak(copyEntry, now);

    double resetTime = (copyEntry.waterLevel > 0.0 && m_leakRate > 0.0) ? (copyEntry.waterLevel / m_leakRate) : 0.0;
    int remaining = std::max(0, static_cast<int>(std::floor(static_cast<double>(m_capacity) - copyEntry.waterLevel)));
    int current = static_cast<int>(std::ceil(copyEntry.waterLevel));

    return RateLimitResult{
        copyEntry.waterLevel + 1.0 <= static_cast<double>(m_capacity),
        remaining,
        current,
        m_capacity,
        "leaky_bucket",
        resetTime,
        copyEntry.waterLevel + 1.0 <= static_cast<double>(m_capacity) ? "Queue space available" : "Queue full",
        0.0,
        copyEntry.waterLevel,
        clientId
    };
}

void LeakyBucket::resetClient(const std::string& clientId)
{
    std::lock_guard<std::mutex> lock(m_mutex);
    m_clients.erase(clientId);
}

void LeakyBucket::resetAll()
{
    std::lock_guard<std::mutex> lock(m_mutex);
    m_clients.clear();
}
