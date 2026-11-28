#include "FixedWindowCounter.h"
#include <algorithm>

FixedWindowCounter::FixedWindowCounter(int maxRequests, int windowSeconds)
    : m_maxRequests(maxRequests),
      m_windowSeconds(windowSeconds),
      m_refillRate(static_cast<double>(maxRequests) / (windowSeconds > 0 ? windowSeconds : 1)),
      m_leakRate(static_cast<double>(maxRequests) / (windowSeconds > 0 ? windowSeconds : 1)),
      m_windowDuration(std::chrono::seconds(windowSeconds))
{
}

void FixedWindowCounter::setConfig(int maxRequests, int windowSeconds, double refillRate, double leakRate)
{
    std::lock_guard<std::mutex> lock(m_mutex);
    m_maxRequests = (maxRequests > 0) ? maxRequests : 1;
    m_windowSeconds = (windowSeconds > 0) ? windowSeconds : 1;
    m_windowDuration = std::chrono::seconds(m_windowSeconds);
    m_refillRate = (refillRate > 0.0) ? refillRate : (static_cast<double>(m_maxRequests) / m_windowSeconds);
    m_leakRate = (leakRate > 0.0) ? leakRate : (static_cast<double>(m_maxRequests) / m_windowSeconds);
}

RateLimitResult FixedWindowCounter::allowRequest(const std::string& clientId)
{
    std::lock_guard<std::mutex> lock(m_mutex);
    auto now = std::chrono::steady_clock::now();
    auto& entry = m_clients[clientId];

    // Check if the current fixed window has elapsed
    auto elapsed = now - entry.windowStart;
    if (elapsed >= m_windowDuration) {
        entry.count = 0;
        entry.windowStart = now;
        elapsed = std::chrono::steady_clock::duration::zero();
    }

    double resetTime = std::max(0.0, std::chrono::duration<double>(m_windowDuration - elapsed).count());

    if (entry.count < m_maxRequests) {
        entry.count++;
        return RateLimitResult{
            true,
            m_maxRequests - entry.count,
            entry.count,
            m_maxRequests,
            "fixed_window",
            resetTime,
            "Request allowed in fixed window",
            0.0,
            0.0,
            clientId
        };
    } else {
        return RateLimitResult{
            false,
            0,
            entry.count,
            m_maxRequests,
            "fixed_window",
            resetTime,
            "Rate limit exceeded: fixed window counter full",
            0.0,
            0.0,
            clientId
        };
    }
}

RateLimitResult FixedWindowCounter::getStatus(const std::string& clientId)
{
    std::lock_guard<std::mutex> lock(m_mutex);
    auto it = m_clients.find(clientId);
    auto now = std::chrono::steady_clock::now();

    if (it == m_clients.end()) {
        return RateLimitResult{
            true,
            m_maxRequests,
            0,
            m_maxRequests,
            "fixed_window",
            static_cast<double>(m_windowSeconds),
            "Client has zero active requests",
            0.0,
            0.0,
            clientId
        };
    }

    auto& entry = it->second;
    auto elapsed = now - entry.windowStart;
    int currentCount = entry.count;
    if (elapsed >= m_windowDuration) {
        currentCount = 0;
        elapsed = std::chrono::steady_clock::duration::zero();
    }

    double resetTime = std::max(0.0, std::chrono::duration<double>(m_windowDuration - elapsed).count());

    return RateLimitResult{
        currentCount < m_maxRequests,
        std::max(0, m_maxRequests - currentCount),
        currentCount,
        m_maxRequests,
        "fixed_window",
        resetTime,
        currentCount < m_maxRequests ? "Quota available in window" : "Window limit reached",
        0.0,
        0.0,
        clientId
    };
}

void FixedWindowCounter::resetClient(const std::string& clientId)
{
    std::lock_guard<std::mutex> lock(m_mutex);
    m_clients.erase(clientId);
}

void FixedWindowCounter::resetAll()
{
    std::lock_guard<std::mutex> lock(m_mutex);
    m_clients.clear();
}
