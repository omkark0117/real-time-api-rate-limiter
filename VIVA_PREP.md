# 📚 VIVA PREPARATION — Real-Time API Rate Limiter

> **Project:** Real-Time API Rate Limiter (C++17 / Crow / Sliding Window Log)
> **Target audience:** Second-year Engineering students
> **Coverage:** DSA, OS concepts, networking, C++ STL, algorithms, system design

---

## Q1. What is an API rate limiter and why is it needed?

**Answer:**

An API rate limiter is a mechanism that controls how many requests a client (identified by an ID, IP address, or API key) can make to a server within a fixed time period. Without rate limiting, a single malicious or buggy client can send thousands of requests per second, overwhelming the server and denying service to all other users — this is called a **Denial-of-Service (DoS)** attack. Rate limiting protects server resources, ensures fair usage among all clients, and prevents runaway costs in cloud-billed environments. Major platforms like GitHub (5000 req/hour), OpenAI, and Twitter all enforce rate limits on their public APIs. In this project, we limit each client to **5 requests per 10-second sliding window**, returning **HTTP 429 (Too Many Requests)** when the limit is exceeded.

---

## Q2. What is the Sliding Window algorithm and how does it work?

**Answer:**

The Sliding Window Log algorithm maintains an exact log of timestamps of all accepted requests within the current window. When a new request arrives, it first removes (evicts) all timestamps older than `(current_time - window_size)` from the front of the log, then counts the remaining entries. If the count is strictly less than the allowed maximum, the new request is accepted and its timestamp is appended to the log; otherwise, the request is rejected. The key advantage over the simpler **Fixed Window** algorithm is that the window slides continuously with real time — there is no "boundary burst" where a client can send double the allowed requests straddling a window reset boundary. For example, with limit=5 and window=10s: if a client sent 5 requests at t=9s (end of window 1) and 5 more at t=11s (start of window 2), Fixed Window would allow all 10, while Sliding Window would reject the last 5 because they all fall within the same 10-second span.

---

## Q3. What is `std::unordered_map` and why is it used here?

**Answer:**

`std::unordered_map` is a hash table-based associative container in the C++ Standard Library that maps keys to values. It achieves **O(1) average-case** time complexity for insertion, deletion, and lookup by computing a hash of the key to find the correct bucket directly, without traversing a sorted structure. In this project, the key is `std::string client_id` and the value is `std::deque<steady_clock::time_point>` — the timestamp log for that client. We chose `unordered_map` over `std::map` (which uses a red-black tree and gives O(log n) lookup) because with potentially thousands of active clients, O(1) lookup is significantly faster. The only trade-off is that `unordered_map` does not keep keys sorted and has higher memory overhead per bucket, but neither is a concern for this use case.

---

## Q4. What is `std::deque` and why is it better than `std::vector` for this use case?

**Answer:**

`std::deque` (double-ended queue) is an STL container that supports **O(1) insertion and deletion at both the front and the back**, unlike `std::vector` which only provides O(1) operations at the back (front deletion is O(n) because all elements must be shifted left). In the Sliding Window algorithm, new timestamps are always **added to the back** (`push_back`) and expired timestamps are always **removed from the front** (`pop_front`) — both operations are O(1) on a deque. Using `std::vector` would make the eviction loop O(k × n) in the worst case (shifting all remaining elements for each removal), making it significantly slower for large windows. `std::queue` was not used because it wraps deque but hides `front()` iteration; we need direct access to the front element to compare timestamps. The deque's chunk-based memory layout also avoids the full reallocation that vectors undergo when they grow.

---

## Q5. What is `std::chrono::steady_clock` and why is it preferred over `system_clock`?

**Answer:**

`std::chrono::steady_clock` is a **monotonic clock** — it always moves forward and is never adjusted backward. `std::chrono::system_clock` represents the wall-clock time (the actual time of day) and can be adjusted by the OS (e.g., daylight saving time, NTP synchronization, manual user changes). If `system_clock` went backward even by a millisecond due to an NTP correction, our rate limiter's window calculations would break — timestamps in the deque could appear "in the future" relative to the new `now`, causing all old entries to be incorrectly treated as valid. `steady_clock` guarantees that `now()` always returns a value greater than or equal to any previous call, making it safe and correct for measuring elapsed durations. The only limitation is that `steady_clock` has no defined epoch (it doesn't correspond to a real date/time), but since we only use it for relative duration comparisons (`now - windowDuration`), this is irrelevant.

---

## Q6. What is a race condition? Give an example in the context of this project.

**Answer:**

A race condition is a bug that occurs when two or more threads access shared data concurrently and the final result depends on the **unpredictable order** in which their operations are interleaved. In this project, the Crow HTTP server handles each request in a separate thread. Consider two threads both handling a request for client `"alice"` when she has exactly 4 requests in her window (one slot remaining): Thread A reads `count = 4`, decides to allow the request, but before it can `push_back(now)`, Thread B also reads `count = 4`, also decides to allow — both push back, resulting in `count = 6` (exceeding the limit of 5). This is a classic **check-then-act** race condition. We prevent it by wrapping the entire `allowRequest()` function body in a `std::lock_guard<std::mutex>`, which ensures only one thread can execute the critical section at a time — the first thread completes the check and push atomically before the second thread even reads the count.

---

## Q7. What is a mutex and what is a critical section?

**Answer:**

A **mutex** (mutual exclusion lock) is a synchronization primitive that allows only one thread at a time to enter a protected region of code. When a thread calls `lock()`, if another thread already holds the mutex, the calling thread **blocks** (sleeps) until the mutex is released. A **critical section** is the code segment that accesses shared data and therefore must not be executed by more than one thread simultaneously. In our `RateLimiter`, the entire body of `allowRequest()` — from reading `clientTimestamps_[clientId]` to writing `push_back(now)` — is a critical section, because the `unordered_map` and `deque` are shared across all threads. We use `std::lock_guard<std::mutex>`, which is an RAII wrapper: it locks the mutex in its constructor and **automatically unlocks it when it goes out of scope** (even if an exception is thrown), preventing deadlocks from forgotten `unlock()` calls.

---

## Q8. What is the time complexity of `allowRequest()`?

**Answer:**

The time complexity of `allowRequest()` is **O(k)** where k is the number of expired timestamps removed from the front of the deque in that specific call. In the best case (no expired entries), k=0 and the function runs in **O(1)**. In the worst case (all W entries in the window have just expired), k=W and the function runs in **O(W)** where W = `maxRequests`. However, the hash map lookup (`unordered_map[clientId]`) is O(1) average, `deque.size()` is O(1), and `push_back()` is O(1) amortized — only the eviction loop varies. The overall amortized complexity across N calls is **O(1) per call** (explained in Q9). For this project's configuration (W=5), the worst case is O(5) = O(1) in absolute terms.

---

## Q9. What is amortized complexity? Apply it to the deque cleanup.

**Answer:**

**Amortized complexity** is a technique for analyzing the average cost of an operation over a sequence of operations, rather than looking at the worst case of any single operation in isolation. It is used when occasional expensive operations are made rare by the structure of the algorithm. In our sliding window deque: every timestamp is `push_back`-ed exactly **once** when a request is allowed, and `pop_front`-ed exactly **once** when it expires. Consider any sequence of N `allowRequest()` calls: the total number of `pop_front()` operations across all N calls cannot exceed the total number of `push_back()` operations, which is at most N. So the total eviction work is O(N), and the **amortized cost per call is O(N)/N = O(1)**. This is similar to how `std::vector::push_back()` is O(1) amortized even though occasional resizes are O(n) — the expensive operations are infrequent enough that they don't dominate the average.

---

## Q10. What is the space complexity of the `RateLimiter`?

**Answer:**

The space complexity is **O(C × W)** where C is the number of unique client IDs tracked and W is the maximum number of requests allowed per window (`maxRequests`). Each client's deque holds at most W timestamps (since we reject any request that would bring the count above W, we never store more than W entries per client). The `unordered_map` itself has O(C) overhead for the hash table buckets. Each `steady_clock::time_point` is typically **8 bytes** on a 64-bit system. For this project (W=5, C=100 clients), the deques store at most 500 time_points = 4 KB — negligible. At scale (C=1,000,000 clients, W=5), it would be ~40 MB, which is manageable but would motivate a more compact storage strategy (e.g., store only the count + oldest timestamp for a Fixed Window variant) in a true production system.

---

## Q11. What is Crow and how does it work?

**Answer:**

**Crow** is a lightweight, header-only C++ micro web framework inspired by Python's Flask. It provides a simple routing DSL (domain-specific language) where you associate URL patterns with C++ lambda functions using macros like `CROW_ROUTE(app, "/api/health")`. Internally, Crow uses **Asio** (Asynchronous I/O) for non-blocking network I/O and spawns a thread pool to handle concurrent HTTP connections. When a request arrives, Crow parses the HTTP method, URL, query parameters, and headers, then dispatches to the matching route handler, which returns a `crow::response` object that Crow serializes back to the client. Crow's JSON support (`crow::json::wvalue`) lets you build JSON response objects with simple assignment syntax. We fetch Crow via CMake's `FetchContent` mechanism, so it is downloaded and compiled automatically during the build — no manual installation needed.

---

## Q12. What is a REST API? What HTTP methods does this project use?

**Answer:**

**REST** (Representational State Transfer) is an architectural style for designing networked APIs. A REST API communicates over HTTP using **resources** (identified by URLs) and **HTTP verbs** (GET, POST, PUT, DELETE) to express intent. It is **stateless** — each request contains all information needed to process it; the server does not store session state between requests. This project uses only **GET** requests, which are semantically correct because all operations are read-like queries (even `allowRequest` doesn't create or modify a persistent resource in the traditional sense — the internal timestamp store is an implementation detail, not a REST resource). The four endpoints (`/api/health`, `/api/config`, `/api/request`, `/api/status`) follow REST conventions: they are nouns, use query parameters for filters, and return appropriate HTTP status codes to signal outcomes (200, 400, 429).

---

## Q13. What does HTTP 200 mean vs HTTP 429 vs HTTP 400?

**Answer:**

HTTP status codes are standardized three-digit numbers that indicate the result of a request. **HTTP 200 OK** means the request was processed successfully — in this project, the client's request was within the rate limit and was allowed. **HTTP 429 Too Many Requests** is an official RFC 6585 status code specifically designed for rate limiting — it tells the client that it has exceeded its quota and should slow down (clients are expected to implement exponential backoff upon receiving 429). **HTTP 400 Bad Request** means the client sent a malformed or invalid request — in this project, it is returned when `client_id` is missing or longer than 64 characters, indicating a client programming error. Using the correct status codes is important because HTTP clients, browsers, monitoring tools, and proxy servers all interpret them: a 429 can trigger automatic retry logic with backoff, while a 400 signals the request itself must be fixed.

---

## Q14. What is JSON and how does Crow serialize it?

**Answer:**

**JSON** (JavaScript Object Notation) is a lightweight, human-readable data format for structured data exchange. It represents data as key-value pairs (`{"key": "value"}`), arrays (`[1, 2, 3]`), nested objects, strings, numbers, and booleans. It became the dominant API data format because it is natively parsed by JavaScript (browsers) and has parsers in every major programming language. In Crow, JSON responses are built using `crow::json::wvalue`, a write-only JSON value type. You assign values with `[]` operator (`json["allowed"] = true; json["remaining"] = 4;`) and pass the object to `crow::response(json)`. Crow automatically serializes it to a JSON string and sets the `Content-Type: application/json` header. This avoids manual string formatting and prevents common bugs like unescaped quotes or missing commas.

---

## Q15. How does the frontend communicate with the C++ backend?

**Answer:**

The frontend uses the browser's native **`fetch()` API** (a modern JavaScript function for HTTP requests) to communicate with the C++ Crow server. When the user clicks "Send Request", JavaScript calls `fetch("http://localhost:8080/api/request?client_id=" + clientId)`, which sends an HTTP GET request to the Crow server asynchronously. The browser receives the JSON response, and the JavaScript `.then()` or `await` handler parses it with `response.json()` and updates the DOM (progress bar, log entries, status card) accordingly. No libraries like jQuery, Axios, or React are used — only vanilla ES6 JavaScript. The entire frontend is static (HTML + CSS + JS files) and is served by Crow reading the files from the `../frontend/` directory using `std::ifstream`.

---

## Q16. What is CORS and why is it needed?

**Answer:**

**CORS** (Cross-Origin Resource Sharing) is a browser security policy that blocks a web page from making HTTP requests to a different **origin** (domain + port + protocol) than the one that served the page. Without CORS headers, if `index.html` is opened from `file://` or from a different server, the browser will block `fetch()` calls to `localhost:8080` with a "CORS error". The server must explicitly opt in by sending the `Access-Control-Allow-Origin: *` response header, which tells the browser "any origin is allowed to read this response." In our Crow server, we add `res.set_header("Access-Control-Allow-Origin", "*")` to every response. This is safe for a development/demo project but in production would be tightened to only allow the specific frontend domain. CORS is enforced entirely by the browser — command-line tools like `curl` or `Invoke-WebRequest` are not affected by it.

---

## Q17. How does the Sliding Window differ from Fixed Window rate limiting?

**Answer:**

**Fixed Window** divides time into discrete, non-overlapping buckets (e.g., 00:00–00:10, 00:10–00:20). It keeps a simple counter per bucket that resets at each boundary. Its vulnerability: a client can send W requests at t=9.9s (end of window 1) and W more requests at t=10.1s (start of window 2), effectively sending 2W requests within a 0.2-second span — a **boundary burst** attack. **Sliding Window Log** (this project) has no fixed boundaries: the window is always `[now - windowSize, now]`. It uses exact timestamps instead of a counter, so it can precisely determine how many requests occurred in any real 10-second span, eliminating the boundary burst problem. The trade-off is higher memory usage (O(W) timestamps per client vs. O(1) counter for Fixed Window) and O(k) eviction work (vs. O(1) counter decrement). There is also a **Sliding Window Counter** hybrid approach that approximates the sliding window using two fixed-window counters with a weighted average, trading precision for lower memory.

---

## Q18. How would you support multiple clients simultaneously?

**Answer:**

The current implementation already supports multiple simultaneous clients via two mechanisms. First, the `unordered_map` stores an **independent deque per `client_id`**, so "alice" and "bob" never interfere with each other's rate limit counters. Second, the **`std::mutex`** serializes concurrent access to the shared map — when two threads handle requests for different clients simultaneously, one waits while the other reads/writes the map. This is correct but introduces contention. A production improvement would use **per-client locks** (a `std::unordered_map<string, std::mutex>`) or a **striped lock** (an array of N mutexes, selecting one by `hash(clientId) % N`) so requests for different clients can proceed in parallel. Alternatively, **lock-free data structures** or a **thread-local cache** could eliminate lock contention entirely for the common case.

---

## Q19. What improvements could make this production-ready?

**Answer:**

Several changes would be needed to deploy this rate limiter in a real production environment. First, **distributed storage** (e.g., Redis with atomic Lua scripts) would replace the in-memory map so that multiple server instances share the same rate limit state — otherwise, a load-balanced fleet of servers would each track only a fraction of a client's requests, allowing up to N×W requests across N servers. Second, **authentication** (API keys or JWT tokens) would prevent clients from bypassing limits by simply changing their `client_id`. Third, **TLS/HTTPS** via an SSL-terminating reverse proxy (nginx, Cloudflare) would encrypt traffic. Fourth, **persistent storage** (Redis or a database) would survive server restarts without resetting all clients' windows. Fifth, **observability** — Prometheus metrics, structured logging (JSON logs), and distributed tracing (OpenTelemetry) — would enable monitoring and debugging in production.

---

## Q20. What is CMake and what does `FetchContent` do?

**Answer:**

**CMake** is a cross-platform, open-source build system generator. Rather than providing a compiler or linker itself, CMake reads a `CMakeLists.txt` file and generates **native build files** for the target platform — `Makefile` for Unix/MinGW, `Visual Studio .sln` for MSVC, `Ninja` files, etc. This abstracts away the platform-specific build commands so the same `CMakeLists.txt` works on Windows, Linux, and macOS. **`FetchContent`** is a CMake module (available since CMake 3.11) that automatically downloads, configures, and integrates external dependencies at **configure time** (when you run `cmake ..`). In this project, `FetchContent_Declare(Crow GIT_REPOSITORY https://github.com/CrowCpp/Crow GIT_TAG v1.2.0)` tells CMake where to find Crow, and `FetchContent_MakeAvailable(Crow)` downloads it and makes its `Crow::Crow` target available for `target_link_libraries()`. This eliminates the need to manually download, build, and install Crow — the build is fully self-contained and reproducible.

---

## Q21. What is the Fixed Window Counter algorithm, and what is the "2x boundary burst" problem?

**Answer:**

The **Fixed Window Counter** divides timeline into discrete, non-sliding time slices (e.g., 00:00–00:10, 00:10–00:20) and maintains a single integer counter per client for that window. When a request arrives, if `now - windowStart >= windowDuration`, the counter resets to 0 and `windowStart = now`; if the counter is below the maximum limit, it increments and allows the request. Its primary advantage is minimal memory ($O(1)$ space per client) and extremely fast execution ($O(1)$ time). The critical flaw is the **2x boundary burst problem**: if a client with a limit of 5 requests per 10 seconds sends 5 requests in the last second of window 1 (e.g. at 00:09) and 5 more requests in the first second of window 2 (at 00:11), the algorithm permits all 10 requests because they fall into separate windows. However, from the server's perspective, 10 requests arrived within a span of 2 seconds, which completely violates the intended rate limit and can overload downstream systems.

---

## Q22. What is the Token Bucket algorithm, and how does it support bursty traffic?

**Answer:**

The **Token Bucket** algorithm models a bucket that can hold up to a fixed maximum capacity of tokens ($C$). Tokens are added to the bucket at a continuous constant refill rate ($R$ tokens per second). When a request arrives:
1. The algorithm computes elapsed time $\Delta t = \text{now} - \text{lastRefillTime}$.
2. It replenishes tokens: $\text{tokens} = \min(C, \text{tokens} + \Delta t \times R)$.
3. If $\text{tokens} \ge 1.0$, it deducts 1 token and allows the request; otherwise, the request is rejected with HTTP 429.

The crucial advantage of Token Bucket is that it **elegantly accommodates bursty real-world traffic**. If a client has been idle, their bucket fills to capacity $C$, allowing them to send an immediate burst of $C$ requests with zero delay. Once the burst is spent, the client is strictly throttled to the average rate $R$. Major cloud providers (such as AWS API Gateway and Stripe) use Token Bucket because legitimate users often load web pages with simultaneous asset requests (bursts), which should not be unfairly blocked.

---

## Q23. What is the Leaky Bucket algorithm, and how does traffic shaping differ from traffic policing?

**Answer:**

The **Leaky Bucket** algorithm acts as a FIFO buffer with a constant leak rate. Incoming requests pour into the bucket, raising the water level; meanwhile, water leaks out the bottom at a strictly constant rate ($L$ requests per second). When a new request arrives:
1. It calculates elapsed time $\Delta t$ and drains water: $\text{water} = \max(0.0, \text{water} - \Delta t \times L)$.
2. If $\text{water} + 1.0 \le \text{capacity}$, it adds 1.0 to the water level and admits the request.
3. If the bucket is full ($\text{water} + 1.0 > \text{capacity}$), the bucket overflows and the request is rejected.

The distinction between **traffic shaping** and **traffic policing** is fundamental in networking:
- **Traffic policing** (used by Token Bucket and Sliding Window) abruptly rejects or drops traffic that exceeds the limit.
- **Traffic shaping** (used by Leaky Bucket) smooths out spikes, ensuring that requests leave the bucket at an evenly spaced, constant cadence. In video streaming, packet switching, and NGINX rate-limiting (`limit_req`), Leaky Bucket protects fragile downstream databases from ever experiencing burst spikes.

---

## Q24. How do the four algorithms compare in time complexity, space complexity, and real-world trade-offs?

**Answer:**

| Algorithm | Time Complexity | Space Complexity | Boundary Burst Protected? | Bursts Allowed? | Implementation Complexity | Best Used For |
|---|---|---|---|---|---|---|
| **Fixed Window Counter** | $O(1)$ | $O(1)$ per client | ❌ No (2x burst) | ❌ Only at boundaries | Very Low | Coarse quotas, legacy Redis counters |
| **Sliding Window Log** | $O(1)$ amortized ($O(k)$ prune) | $O(W)$ per client | ✅ Yes (Exact) | ❌ Strictly bounded | Moderate | High-security APIs, login gates, payment endpoints |
| **Token Bucket** | $O(1)$ | $O(1)$ per client | ✅ Yes | ✅ Yes (up to capacity) | Low-Moderate | REST APIs, AWS Gateway, Stripe, microservices |
| **Leaky Bucket** | $O(1)$ | $O(1)$ per client | ✅ Yes | ❌ No (Smoothed) | Low-Moderate | Traffic shaping, audio/video streaming, NGINX |

---

## Q25. How did you design the C++ architecture to switch algorithms dynamically without duplicating API logic?

**Answer:**

We employed the **Strategy Pattern** with a common abstract base interface `IRateLimiterAlgorithm`:
```cpp
class IRateLimiterAlgorithm {
public:
    virtual ~IRateLimiterAlgorithm() = default;
    virtual RateLimitResult allowRequest(const std::string& clientId) = 0;
    virtual RateLimitResult getStatus(const std::string& clientId) = 0;
    virtual void resetClient(const std::string& clientId) = 0;
    virtual void resetAll() = 0;
    virtual void setConfig(int maxRequests, int windowSeconds, double refillRate, double leakRate) = 0;
    virtual std::string getAlgorithmName() const = 0;
};
```
Four concrete classes (`FixedWindowCounter`, `SlidingWindowLog`, `TokenBucket`, `LeakyBucket`) implement this interface. The `RateLimiter` class acts as a unified façade and manager that holds shared pointers to all four algorithms and maintains an active algorithm pointer (`IRateLimiterAlgorithm* m_activeAlgorithm`). When an API call `POST /api/algorithm` is received, `RateLimiter::setAlgorithm(name)` simply swaps the active pointer under a mutex lock. This completely decouples the HTTP transport layer (Crow) from algorithm implementation, satisfies the **Open/Closed Principle** (new algorithms can be added without modifying server routes), and guarantees thread-safe, zero-downtime algorithm switching.

---

## 📝 Quick-Reference Summary Table

| Q# | Topic | Key Concept |
|----|-------|------------|
| Q1 | Rate limiting | Prevents DoS; enforces fair usage; HTTP 429 |
| Q2 | Sliding Window Log | Rolling timestamp log; evict expired; count remaining |
| Q3 | unordered_map | Hash table; O(1) lookup; key=client_id, value=deque |
| Q4 | deque | O(1) pop_front + push_back; better than vector for FIFO |
| Q5 | steady_clock | Monotonic; never goes backward; safe for duration math |
| Q6 | Race condition | Check-then-act bug; mutex prevents it |
| Q7 | Mutex | Mutual exclusion; critical section; RAII lock_guard |
| Q8 | Time complexity | O(k) per call; O(W) worst case; O(1) amortized |
| Q9 | Amortized analysis | Total work O(N); average O(1); each entry added+removed once |
| Q10 | Space complexity | O(C × W); 8 bytes per time_point |
| Q11 | Crow framework | Header-only HTTP; Asio networking; FetchContent |
| Q12 | REST API | HTTP verbs + URLs + status codes; stateless; GET/POST |
| Q13 | HTTP status codes | 200=OK; 400=Bad Request; 429=Too Many Requests |
| Q14 | JSON + Crow | JSON request & response serialization; CORS headers |
| Q15 | Frontend↔Backend | fetch() API; GET/POST requests; JSON parsing; DOM update |
| Q16 | CORS | Browser same-origin policy; Access-Control-Allow-Origin: * |
| Q17 | Sliding vs Fixed Window | No boundary burst in sliding; higher memory cost |
| Q18 | Multi-client support | Per-key deques in map; shared mutex; isolated states |
| Q19 | Production readiness | Redis, auth, TLS, observability, persistent storage |
| Q20 | CMake + FetchContent | Build system generator; auto-downloads dependencies |
| Q21 | Fixed Window Counter | Rigid time slots; 2x boundary burst vulnerability |
| Q22 | Token Bucket | Continuous token refill; permits controlled bursts |
| Q23 | Leaky Bucket | Traffic shaping; constant outflow rate; smooths bursts |
| Q24 | 4 Algorithms Comparison | Time, space, burst support, and production trade-offs |
| Q25 | Strategy Pattern in C++ | IRateLimiterAlgorithm interface; dynamic runtime polymorphism |

---

*Good luck with your viva! Remember: explain your reasoning out loud, draw the data structures on the whiteboard, and trace through the algorithm step by step if asked.*
