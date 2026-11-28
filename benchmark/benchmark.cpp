#include <iostream>
#include <string>
#include <chrono>
#include <iomanip>

#include "RateLimiter.h"

static void runBenchmark(RateLimiter& rl, const std::string& algoName, int numRequests, int maxReq, int windowSec)
{
    rl.setAlgorithm(algoName);
    rl.updateConfig(maxReq, windowSec, 100000.0, 100000.0);
    rl.resetAll();

    auto start = std::chrono::steady_clock::now();

    for (int i = 0; i < numRequests; ++i) {
        std::string clientId = "client_" + std::to_string(i % 100);
        rl.allowRequest(clientId);
    }

    auto end = std::chrono::steady_clock::now();

    double totalMs  = std::chrono::duration<double, std::milli>(end - start).count();
    double avgUs    = (totalMs * 1000.0) / numRequests;
    double reqPerSec = numRequests / (totalMs / 1000.0);

    std::cout << "  [" << std::setw(15) << std::left << algoName << "] "
              << std::setw(8) << std::right << numRequests << " reqs | "
              << std::fixed << std::setprecision(3) << std::setw(8) << totalMs << " ms | "
              << std::fixed << std::setprecision(4) << std::setw(8) << avgUs << " µs/req | "
              << std::setw(10) << static_cast<long long>(reqPerSec) << " req/sec\n";
}

int main()
{
    std::cout << "=================================================================\n";
    std::cout << "       RateLimiter Multi-Algorithm Performance Benchmark        \n";
    std::cout << "=================================================================\n\n";

    RateLimiter rl(100000, 3600);

    std::vector<std::string> algorithms = {
        "fixed_window",
        "sliding_window",
        "token_bucket",
        "leaky_bucket"
    };

    std::vector<int> workloads = {1000, 10000, 100000};

    for (int workload : workloads) {
        std::cout << "--- Workload: " << workload << " Requests Across 100 Clients ---\n";
        for (const auto& algo : algorithms) {
            runBenchmark(rl, algo, workload, workload, 3600);
        }
        std::cout << "\n";
    }

    std::cout << "Benchmark complete.\n";
    return 0;
}
