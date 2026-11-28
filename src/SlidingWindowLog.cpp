#include "SlidingWindowLog.h"
#include <algorithm>

SlidingWindowLog::SlidingWindowLog(int maxRequests, int windowSeconds)
    : m_maxRequests(maxRequests),
      m_windowSeconds(windowSeconds),
      m_refillRate(static_cast<double>(maxRequests) / (windowSeconds > 0 ? windowSeconds : 1)),
      m_leakRate(static_cast<double>(maxRequests) / (windowSeconds > 0 ? windowSeconds : 1)),
      m_windowDuration(std::chrono::seconds(windowSeconds))
{
}

void SlidingWindowLog::setConfig(int maxRequests, int windowSeconds, double refillRate, double leakRate)
{
    std::lock_guard<std::mutex> lock(m_mutex);
    m_maxRequests = (maxRequests > 0) ? maxRequests : 1;
    m_windowSeconds = (windowSeconds > 0) ? windowSeconds : 1;
    m_windowDuration = std::chrono::seconds(m_windowSeconds);
    m_refillRate = (refillRate > 0.0) ? refillRate : (static_cast<double>(m_maxRequests) / m_windowSeconds);
    m_leakRate = (leakRate > 0.0) ? leakRate : (static_cast<double>(m_maxRequests) / m_windowSeconds);
}

void SlidingWindowLog::pruneExpired(
    std::deque<std::chrono::steady_clock::time_point>& dq,
    const std::chrono::steady_clock::time_point& now)
{
    auto cutoff = now - m_windowDuration;
    while (!dq.empty() && dq.front() < cutoff) {
        dq.pop_front();
    }
}

RateLimitResult SlidingWindowLog::allowRequest(const std::string& clientId)
{
    std::lock_guard<std::mutex> lock(m_mutex);
    auto& dq = m_clients[clientId];
    auto now = std::chrono::steady_clock::now();

    pruneExpired(dq, now);

    int count = static_cast<int>(dq.size());
    double resetTime = 0.0;
    if (!dq.empty()) {
        auto oldest = dq.front();
        auto expiryTime = oldest + m_windowDuration;
        if (expiryTime > now) {
            resetTime = std::chrono::duration<double>(expiryTime - now).count();
        }
    }

    if (count < m_maxRequests) {
        dq.push_back(now);
        return RateLimitResult{
            true,
            m_maxRequests - count - 1,
            count + 1,
            m_maxRequests,
            "sliding_window",
            resetTime,
            "Request allowed within sliding window",
            0.0,
            0.0,
            clientId
        };
    } else {
        return RateLimitResult{
            false,
            0,
            count,
            m_maxRequests,
            "sliding_window",
            resetTime,
            "Rate limit exceeded: sliding window full",
            0.0,
            0.0,
            clientId
        };
    }
}

RateLimitResult SlidingWindowLog::getStatus(const std::string& clientId)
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
            "sliding_window",
            0.0,
            "Client has zero active requests",
            0.0,
            0.0,
            clientId
        };
    }

    pruneExpired(it->second, now);
    int count = static_cast<int>(it->second.size());
    double resetTime = 0.0;
    if (!it->second.empty()) {
        auto oldest = it->second.front();
        auto expiryTime = oldest + m_windowDuration;
        if (expiryTime > now) {
            resetTime = std::chrono::duration<double>(expiryTime - now).count();
        }
    }

    return RateLimitResult{
        count < m_maxRequests,
        std::max(0, m_maxRequests - count),
        count,
        m_maxRequests,
        "sliding_window",
        resetTime,
        count < m_maxRequests ? "Quota available" : "Rate limited",
        0.0,
        0.0,
        clientId
    };
}

void SlidingWindowLog::resetClient(const std::string& clientId)
{
    std::lock_guard<std::mutex> lock(m_mutex);
    m_clients.erase(clientId);
}

void SlidingWindowLog::resetAll()
{
    std::lock_guard<std::mutex> lock(m_mutex);
    m_clients.clear();
}
