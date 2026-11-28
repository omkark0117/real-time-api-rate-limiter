#include "RateLimiter.h"
#include <algorithm>

RateLimiter::RateLimiter(int maxRequests, int windowSeconds)
    : m_maxRequests(maxRequests > 0 ? maxRequests : 5),
      m_windowSeconds(windowSeconds > 0 ? windowSeconds : 10),
      m_refillRate(static_cast<double>(m_maxRequests) / (m_windowSeconds > 0 ? m_windowSeconds : 1)),
      m_leakRate(static_cast<double>(m_maxRequests) / (m_windowSeconds > 0 ? m_windowSeconds : 1)),
      m_activeAlgorithmName("sliding_window")
{
    m_fixedWindow = std::make_shared<FixedWindowCounter>(m_maxRequests, m_windowSeconds);
    m_slidingWindow = std::make_shared<SlidingWindowLog>(m_maxRequests, m_windowSeconds);
    m_tokenBucket = std::make_shared<TokenBucket>(m_maxRequests, m_windowSeconds, m_refillRate);
    m_leakyBucket = std::make_shared<LeakyBucket>(m_maxRequests, m_windowSeconds, m_leakRate);

    m_activeAlgorithm = m_slidingWindow.get();
}

bool RateLimiter::setAlgorithm(const std::string& algorithmName)
{
    std::lock_guard<std::mutex> lock(m_mutex);
    if (algorithmName == "fixed_window" || algorithmName == "Fixed Window") {
        m_activeAlgorithm = m_fixedWindow.get();
        m_activeAlgorithmName = "fixed_window";
        return true;
    } else if (algorithmName == "sliding_window" || algorithmName == "Sliding Window") {
        m_activeAlgorithm = m_slidingWindow.get();
        m_activeAlgorithmName = "sliding_window";
        return true;
    } else if (algorithmName == "token_bucket" || algorithmName == "Token Bucket") {
        m_activeAlgorithm = m_tokenBucket.get();
        m_activeAlgorithmName = "token_bucket";
        return true;
    } else if (algorithmName == "leaky_bucket" || algorithmName == "Leaky Bucket") {
        m_activeAlgorithm = m_leakyBucket.get();
        m_activeAlgorithmName = "leaky_bucket";
        return true;
    }
    return false;
}

std::string RateLimiter::getAlgorithm() const
{
    std::lock_guard<std::mutex> lock(m_mutex);
    return m_activeAlgorithmName;
}

void RateLimiter::updateConfig(int maxRequests, int windowSeconds, double refillRate, double leakRate)
{
    std::lock_guard<std::mutex> lock(m_mutex);
    if (maxRequests > 0) m_maxRequests = maxRequests;
    if (windowSeconds > 0) m_windowSeconds = windowSeconds;

    if (refillRate > 0.0) {
        m_refillRate = refillRate;
    } else {
        m_refillRate = static_cast<double>(m_maxRequests) / m_windowSeconds;
    }

    if (leakRate > 0.0) {
        m_leakRate = leakRate;
    } else {
        m_leakRate = static_cast<double>(m_maxRequests) / m_windowSeconds;
    }

    m_fixedWindow->setConfig(m_maxRequests, m_windowSeconds, m_refillRate, m_leakRate);
    m_slidingWindow->setConfig(m_maxRequests, m_windowSeconds, m_refillRate, m_leakRate);
    m_tokenBucket->setConfig(m_maxRequests, m_windowSeconds, m_refillRate, m_leakRate);
    m_leakyBucket->setConfig(m_maxRequests, m_windowSeconds, m_refillRate, m_leakRate);
}

int RateLimiter::getMaxRequests() const
{
    std::lock_guard<std::mutex> lock(m_mutex);
    return m_maxRequests;
}

int RateLimiter::getWindowSeconds() const
{
    std::lock_guard<std::mutex> lock(m_mutex);
    return m_windowSeconds;
}

double RateLimiter::getRefillRate() const
{
    std::lock_guard<std::mutex> lock(m_mutex);
    return m_refillRate;
}

double RateLimiter::getLeakRate() const
{
    std::lock_guard<std::mutex> lock(m_mutex);
    return m_leakRate;
}

RateLimitResult RateLimiter::allowRequest(const std::string& clientId)
{
    RateLimitResult res;
    {
        std::lock_guard<std::mutex> lock(m_mutex);
        res = m_activeAlgorithm->allowRequest(clientId);

        // Update statistics
        m_totalRequests++;
        if (res.allowed) {
            m_allowedRequests++;
        } else {
            m_rejectedRequests++;
        }

        auto& cs = m_clientStats[clientId];
        cs.clientId = clientId;
        cs.total++;
        if (res.allowed) cs.allowed++;
        else cs.rejected++;
    }
    return res;
}

RateLimitResult RateLimiter::getStatus(const std::string& clientId)
{
    std::lock_guard<std::mutex> lock(m_mutex);
    return m_activeAlgorithm->getStatus(clientId);
}

void RateLimiter::resetClient(const std::string& clientId)
{
    std::lock_guard<std::mutex> lock(m_mutex);
    m_fixedWindow->resetClient(clientId);
    m_slidingWindow->resetClient(clientId);
    m_tokenBucket->resetClient(clientId);
    m_leakyBucket->resetClient(clientId);
    m_clientStats.erase(clientId);
}

void RateLimiter::resetAll()
{
    std::lock_guard<std::mutex> lock(m_mutex);
    m_fixedWindow->resetAll();
    m_slidingWindow->resetAll();
    m_tokenBucket->resetAll();
    m_leakyBucket->resetAll();
    m_totalRequests = 0;
    m_allowedRequests = 0;
    m_rejectedRequests = 0;
    m_clientStats.clear();
}

RateLimiterStats RateLimiter::getStats() const
{
    std::lock_guard<std::mutex> lock(m_mutex);
    RateLimiterStats stats;
    stats.totalRequests = m_totalRequests;
    stats.allowedRequests = m_allowedRequests;
    stats.rejectedRequests = m_rejectedRequests;
    stats.activeAlgorithm = m_activeAlgorithmName;
    stats.maxRequests = m_maxRequests;
    stats.windowSeconds = m_windowSeconds;
    stats.refillRate = m_refillRate;
    stats.leakRate = m_leakRate;

    for (const auto& pair : m_clientStats) {
        stats.topClients.push_back(pair.second);
    }
    // Sort clients by total requests descending
    std::sort(stats.topClients.begin(), stats.topClients.end(),
              [](const ClientStat& a, const ClientStat& b) {
                  return a.total > b.total;
              });

    return stats;
}
