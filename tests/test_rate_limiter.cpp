#include <iostream>
#include <string>
#include <functional>
#include <vector>
#include <thread>
#include <atomic>
#include <stdexcept>
#include <chrono>

#include "RateLimiter.h"
#include "FixedWindowCounter.h"
#include "SlidingWindowLog.h"
#include "TokenBucket.h"
#include "LeakyBucket.h"

// ── Simple test framework ────────────────────────────────────────────────────

static int g_total  = 0;
static int g_passed = 0;
static int g_failed = 0;

#define ASSERT(cond) \
    do { \
        if (!(cond)) { \
            throw std::runtime_error(std::string("ASSERT failed: ") + #cond + \
                                     " (" + __FILE__ + ":" + std::to_string(__LINE__) + ")"); \
        } \
    } while (0)

#define TEST(name, body) \
    do { \
        ++g_total; \
        try { \
            body \
            std::cout << "  [PASS] " << name << "\n"; \
            ++g_passed; \
        } catch (const std::exception& e) { \
            std::cout << "  [FAIL] " << name << " -- " << e.what() << "\n"; \
            ++g_failed; \
        } \
    } while (0)

// ── Tests ────────────────────────────────────────────────────────────────────

int main()
{
    std::cout << "=== Comprehensive RateLimiter Test Suite ===\n\n";

    // ─────────────────────────────────────────────────────────────────────────
    // ORIGINAL 8 TESTS (Backward Compatibility)
    // ─────────────────────────────────────────────────────────────────────────

    TEST("1. First request allowed", {
        RateLimiter rl(5, 10);
        auto r = rl.allowRequest("alice");
        ASSERT(r.allowed == true);
    });

    TEST("2. Requests within limit allowed", {
        RateLimiter rl(5, 10);
        for (int i = 0; i < 5; ++i) {
            auto r = rl.allowRequest("bob");
            ASSERT(r.allowed == true);
        }
    });

    TEST("3. Request exceeding limit rejected", {
        RateLimiter rl(5, 10);
        for (int i = 0; i < 5; ++i)
            rl.allowRequest("carol");
        auto r = rl.allowRequest("carol");
        ASSERT(r.allowed == false);
    });

    TEST("4. remaining count correct", {
        RateLimiter rl(5, 10);
        auto r1 = rl.allowRequest("dave");
        ASSERT(r1.remaining == 4);
        auto r2 = rl.allowRequest("dave");
        ASSERT(r2.remaining == 3);
        rl.allowRequest("dave");
        rl.allowRequest("dave");
        rl.allowRequest("dave");
        auto r6 = rl.allowRequest("dave");
        ASSERT(r6.remaining == 0);
    });

    TEST("5. currentRequests correct", {
        RateLimiter rl(5, 10);
        auto r1 = rl.allowRequest("eve");
        ASSERT(r1.currentRequests == 1);
        auto r2 = rl.allowRequest("eve");
        ASSERT(r2.currentRequests == 2);
        rl.allowRequest("eve");
        rl.allowRequest("eve");
        rl.allowRequest("eve");
        auto r6 = rl.allowRequest("eve");
        ASSERT(r6.currentRequests == 5);
    });

    TEST("6. Different clients are independent", {
        RateLimiter rl(3, 10);
        rl.allowRequest("frank");
        rl.allowRequest("frank");
        rl.allowRequest("frank");
        auto blocked = rl.allowRequest("frank");
        ASSERT(blocked.allowed == false);

        auto fresh = rl.allowRequest("grace");
        ASSERT(fresh.allowed == true);
    });

    TEST("7. Status check doesn't consume a request", {
        RateLimiter rl(5, 10);
        auto s0 = rl.getStatus("hank");
        ASSERT(s0.currentRequests == 0);

        rl.allowRequest("hank");

        auto s1 = rl.getStatus("hank");
        ASSERT(s1.currentRequests == 1);

        auto r = rl.allowRequest("hank");
        ASSERT(r.currentRequests == 2);
    });

    TEST("8. After resetClient requests allowed again", {
        RateLimiter rl(2, 10);
        rl.allowRequest("ivan");
        rl.allowRequest("ivan");
        auto blocked = rl.allowRequest("ivan");
        ASSERT(blocked.allowed == false);

        rl.resetClient("ivan");

        auto fresh = rl.allowRequest("ivan");
        ASSERT(fresh.allowed == true);
        ASSERT(fresh.currentRequests == 1);
    });

    // ─────────────────────────────────────────────────────────────────────────
    // NEW ALGORITHM TESTS
    // ─────────────────────────────────────────────────────────────────────────

    TEST("9. Fixed Window Counter: limit enforcement", {
        FixedWindowCounter fwc(3, 2);
        ASSERT(fwc.allowRequest("userA").allowed == true);
        ASSERT(fwc.allowRequest("userA").allowed == true);
        ASSERT(fwc.allowRequest("userA").allowed == true);
        ASSERT(fwc.allowRequest("userA").allowed == false); // Limit 3 reached
    });

    TEST("10. Token Bucket: burst and consumption", {
        TokenBucket tb(3, 10, 1.0); // 3 capacity, 1 token/sec
        ASSERT(tb.allowRequest("userB").allowed == true);
        ASSERT(tb.allowRequest("userB").allowed == true);
        ASSERT(tb.allowRequest("userB").allowed == true);
        ASSERT(tb.allowRequest("userB").allowed == false); // Tokens empty
    });

    TEST("11. Leaky Bucket: capacity and overflow protection", {
        LeakyBucket lb(3, 10, 1.0); // 3 capacity, 1 req/sec leak
        ASSERT(lb.allowRequest("userC").allowed == true);
        ASSERT(lb.allowRequest("userC").allowed == true);
        ASSERT(lb.allowRequest("userC").allowed == true);
        ASSERT(lb.allowRequest("userC").allowed == false); // Bucket full/overflow
    });

    TEST("12. Unified RateLimiter: dynamic algorithm switching", {
        RateLimiter rl(3, 10);
        ASSERT(rl.getAlgorithm() == "sliding_window");

        ASSERT(rl.setAlgorithm("token_bucket") == true);
        ASSERT(rl.getAlgorithm() == "token_bucket");

        ASSERT(rl.setAlgorithm("fixed_window") == true);
        ASSERT(rl.getAlgorithm() == "fixed_window");

        ASSERT(rl.setAlgorithm("leaky_bucket") == true);
        ASSERT(rl.getAlgorithm() == "leaky_bucket");

        ASSERT(rl.setAlgorithm("invalid_algo") == false);
    });

    TEST("13. Dynamic configuration update", {
        RateLimiter rl(2, 5);
        rl.updateConfig(10, 20, 2.5, 3.0);
        ASSERT(rl.getMaxRequests() == 10);
        ASSERT(rl.getWindowSeconds() == 20);
        ASSERT(rl.getRefillRate() == 2.5);
        ASSERT(rl.getLeakRate() == 3.0);
    });

    TEST("14. Global stats tracking & resetAll", {
        RateLimiter rl(5, 10);
        rl.allowRequest("u1");
        rl.allowRequest("u1");
        rl.allowRequest("u2");

        auto stats = rl.getStats();
        ASSERT(stats.totalRequests == 3);
        ASSERT(stats.allowedRequests == 3);
        ASSERT(stats.rejectedRequests == 0);
        ASSERT(stats.topClients.size() == 2);

        rl.resetAll();
        auto statsReset = rl.getStats();
        ASSERT(statsReset.totalRequests == 0);
        ASSERT(statsReset.topClients.empty());
    });

    TEST("15. Multi-threaded concurrency and thread-safety", {
        RateLimiter rl(100, 10);
        std::atomic<int> successCount{0};
        std::atomic<int> rejectCount{0};

        std::vector<std::thread> threads;
        // 10 threads each sending 15 requests to "concurrent_user" (150 total)
        for (int t = 0; t < 10; ++t) {
            threads.emplace_back([&rl, &successCount, &rejectCount]() {
                for (int r = 0; r < 15; ++r) {
                    auto res = rl.allowRequest("concurrent_user");
                    if (res.allowed) successCount++;
                    else rejectCount++;
                }
            });
        }

        for (auto& th : threads) {
            th.join();
        }

        ASSERT(successCount == 100); // Exactly 100 requests allowed (limit)
        ASSERT(rejectCount == 50);   // Exactly 50 rejected
        ASSERT(successCount + rejectCount == 150);
    });

    std::cout << "\n=== Results: " << g_passed << "/" << g_total
              << " passed, " << g_failed << " failed ===\n";

    return g_failed > 0 ? 1 : 0;
}
