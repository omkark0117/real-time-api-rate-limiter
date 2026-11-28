#pragma once
#include <string>
#include "RateLimitResult.h"

class IRateLimiterAlgorithm {
public:
    virtual ~IRateLimiterAlgorithm() = default;

    virtual RateLimitResult allowRequest(const std::string& clientId) = 0;
    virtual RateLimitResult getStatus(const std::string& clientId) = 0;
    virtual void resetClient(const std::string& clientId) = 0;
    virtual void resetAll() = 0;

    virtual std::string getAlgorithmName() const = 0;
    virtual void setConfig(int maxRequests, int windowSeconds, double refillRate, double leakRate) = 0;

    virtual int getMaxRequests() const = 0;
    virtual int getWindowSeconds() const = 0;
    virtual double getRefillRate() const = 0;
    virtual double getLeakRate() const = 0;
};
