cmake_minimum_required(VERSION 3.15)
project(RealTimeRateLimiter CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

include_directories(${CMAKE_CURRENT_SOURCE_DIR}/include)

set(RATE_LIMITER_SOURCES
    src/RateLimiter.cpp
    src/FixedWindowCounter.cpp
    src/SlidingWindowLog.cpp
    src/TokenBucket.cpp
    src/LeakyBucket.cpp
)

# 1. Main Crow HTTP Server
add_executable(rate_limiter_server
    src/main.cpp
    ${RATE_LIMITER_SOURCES}
)

# 2. Automated Test Suite
add_executable(test_rate_limiter
    tests/test_rate_limiter.cpp
    ${RATE_LIMITER_SOURCES}
)

# 3. High-throughput Performance Benchmark
add_executable(benchmark
    benchmark/benchmark.cpp
    ${RATE_LIMITER_SOURCES}
)

if(WIN32)
    target_link_libraries(rate_limiter_server PRIVATE ws2_32 mswsock)
    target_link_libraries(test_rate_limiter PRIVATE ws2_32 mswsock)
    target_link_libraries(benchmark PRIVATE ws2_32 mswsock)
endif()
