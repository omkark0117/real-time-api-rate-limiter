/**
 * Vercel Serverless Function Adapter for Real-Time Rate Limiter
 * Implements the 4 Rate Limiting Algorithms in Serverless Runtime
 */

// In-memory state across warm serverless invocations
let activeAlgorithm = 'sliding_window';
let config = {
  limit: 5,
  windowSeconds: 10,
  refillRate: 1.0,
  leakRate: 1.0,
  algorithm: 'sliding_window'
};

const store = {
  slidingWindow: new Map(), // clientId -> [timestamps in ms]
  fixedWindow: new Map(),   // clientId -> { count, windowStart }
  tokenBucket: new Map(),   // clientId -> { tokens, lastRefill }
  leakyBucket: new Map(),   // clientId -> { waterLevel, lastLeak }
  stats: {
    totalRequests: 0,
    allowedRequests: 0,
    rejectedRequests: 0,
    clients: new Map() // clientId -> { total, allowed, rejected }
  }
};

function recordStat(clientId, allowed) {
  store.stats.totalRequests++;
  if (allowed) store.stats.allowedRequests++;
  else store.stats.rejectedRequests++;

  let c = store.stats.clients.get(clientId);
  if (!c) {
    c = { clientId, total: 0, allowed: 0, rejected: 0 };
    store.stats.clients.set(clientId, c);
  }
  c.total++;
  if (allowed) c.allowed++;
  else c.rejected++;
}

// 1. Sliding Window Log
function evalSlidingWindow(clientId, isStatusCheck = false) {
  const now = Date.now();
  const windowMs = config.windowSeconds * 1000;
  let deque = store.slidingWindow.get(clientId) || [];

  // Prune expired
  deque = deque.filter(t => (now - t) <= windowMs);
  store.slidingWindow.set(clientId, deque);

  const resetTimeRemaining = deque.length > 0
    ? Math.max(0, ((deque[0] + windowMs) - now) / 1000)
    : 0.0;

  if (isStatusCheck) {
    return {
      allowed: deque.length < config.limit,
      remaining: Math.max(0, config.limit - deque.length),
      currentRequests: deque.length,
      limit: config.limit,
      algorithm: 'sliding_window',
      resetTimeRemaining,
      clientId,
      message: deque.length < config.limit ? 'Quota available' : 'Window full'
    };
  }

  if (deque.length < config.limit) {
    deque.push(now);
    recordStat(clientId, true);
    return {
      allowed: true,
      remaining: config.limit - deque.length,
      currentRequests: deque.length,
      limit: config.limit,
      algorithm: 'sliding_window',
      resetTimeRemaining,
      clientId,
      message: 'Request allowed within sliding window'
    };
  } else {
    recordStat(clientId, false);
    return {
      allowed: false,
      remaining: 0,
      currentRequests: deque.length,
      limit: config.limit,
      algorithm: 'sliding_window',
      resetTimeRemaining,
      clientId,
      message: 'Rate limit exceeded: sliding window full'
    };
  }
}

// 2. Fixed Window Counter
function evalFixedWindow(clientId, isStatusCheck = false) {
  const now = Date.now();
  const windowMs = config.windowSeconds * 1000;
  let entry = store.fixedWindow.get(clientId);

  if (!entry || (now - entry.windowStart) >= windowMs) {
    entry = { count: 0, windowStart: now };
    store.fixedWindow.set(clientId, entry);
  }

  const elapsed = now - entry.windowStart;
  const resetTimeRemaining = Math.max(0, (windowMs - elapsed) / 1000);

  if (isStatusCheck) {
    return {
      allowed: entry.count < config.limit,
      remaining: Math.max(0, config.limit - entry.count),
      currentRequests: entry.count,
      limit: config.limit,
      algorithm: 'fixed_window',
      resetTimeRemaining,
      clientId,
      message: entry.count < config.limit ? 'Quota available' : 'Window limit reached'
    };
  }

  if (entry.count < config.limit) {
    entry.count++;
    recordStat(clientId, true);
    return {
      allowed: true,
      remaining: config.limit - entry.count,
      currentRequests: entry.count,
      limit: config.limit,
      algorithm: 'fixed_window',
      resetTimeRemaining,
      clientId,
      message: 'Request allowed in fixed window'
    };
  } else {
    recordStat(clientId, false);
    return {
      allowed: false,
      remaining: 0,
      currentRequests: entry.count,
      limit: config.limit,
      algorithm: 'fixed_window',
      resetTimeRemaining,
      clientId,
      message: 'Rate limit exceeded: fixed window counter full'
    };
  }
}

// 3. Token Bucket
function evalTokenBucket(clientId, isStatusCheck = false) {
  const now = Date.now();
  let entry = store.tokenBucket.get(clientId);

  if (!entry) {
    entry = { tokens: config.limit, lastRefill: now };
    store.tokenBucket.set(clientId, entry);
  } else {
    const elapsedSec = (now - entry.lastRefill) / 1000;
    entry.tokens = Math.min(config.limit, entry.tokens + elapsedSec * config.refillRate);
    entry.lastRefill = now;
  }

  const resetTimeRemaining = entry.tokens < 1.0 && config.refillRate > 0
    ? (1.0 - entry.tokens) / config.refillRate
    : 0.0;

  if (isStatusCheck) {
    const rem = Math.floor(entry.tokens);
    return {
      allowed: entry.tokens >= 1.0,
      remaining: rem,
      currentRequests: config.limit - rem,
      limit: config.limit,
      algorithm: 'token_bucket',
      resetTimeRemaining,
      currentTokens: entry.tokens,
      clientId,
      message: entry.tokens >= 1.0 ? 'Tokens available' : 'Bucket empty'
    };
  }

  if (entry.tokens >= 1.0) {
    entry.tokens -= 1.0;
    const rem = Math.floor(entry.tokens);
    recordStat(clientId, true);
    return {
      allowed: true,
      remaining: rem,
      currentRequests: config.limit - rem,
      limit: config.limit,
      algorithm: 'token_bucket',
      resetTimeRemaining,
      currentTokens: entry.tokens,
      clientId,
      message: 'Token consumed successfully'
    };
  } else {
    recordStat(clientId, false);
    return {
      allowed: false,
      remaining: 0,
      currentRequests: config.limit,
      limit: config.limit,
      algorithm: 'token_bucket',
      resetTimeRemaining,
      currentTokens: entry.tokens,
      clientId,
      message: 'Rate limit exceeded: bucket empty (no tokens)'
    };
  }
}

// 4. Leaky Bucket
function evalLeakyBucket(clientId, isStatusCheck = false) {
  const now = Date.now();
  let entry = store.leakyBucket.get(clientId);

  if (!entry) {
    entry = { waterLevel: 0.0, lastLeak: now };
    store.leakyBucket.set(clientId, entry);
  } else {
    const elapsedSec = (now - entry.lastLeak) / 1000;
    entry.waterLevel = Math.max(0.0, entry.waterLevel - elapsedSec * config.leakRate);
    entry.lastLeak = now;
  }

  const resetTimeRemaining = (entry.waterLevel > 0 && config.leakRate > 0)
    ? entry.waterLevel / config.leakRate
    : 0.0;

  if (isStatusCheck) {
    const rem = Math.max(0, Math.floor(config.limit - entry.waterLevel));
    return {
      allowed: entry.waterLevel + 1.0 <= config.limit,
      remaining: rem,
      currentRequests: Math.ceil(entry.waterLevel),
      limit: config.limit,
      algorithm: 'leaky_bucket',
      resetTimeRemaining,
      currentWater: entry.waterLevel,
      clientId,
      message: entry.waterLevel + 1.0 <= config.limit ? 'Queue space available' : 'Queue full'
    };
  }

  if (entry.waterLevel + 1.0 <= config.limit) {
    entry.waterLevel += 1.0;
    const rem = Math.max(0, Math.floor(config.limit - entry.waterLevel));
    recordStat(clientId, true);
    return {
      allowed: true,
      remaining: rem,
      currentRequests: Math.ceil(entry.waterLevel),
      limit: config.limit,
      algorithm: 'leaky_bucket',
      resetTimeRemaining,
      currentWater: entry.waterLevel,
      clientId,
      message: 'Request admitted to leaky queue'
    };
  } else {
    recordStat(clientId, false);
    return {
      allowed: false,
      remaining: 0,
      currentRequests: config.limit,
      limit: config.limit,
      algorithm: 'leaky_bucket',
      resetTimeRemaining,
      currentWater: entry.waterLevel,
      clientId,
      message: 'Rate limit exceeded: bucket overflowed'
    };
  }
}

function evaluateRateLimit(clientId, isStatusCheck = false) {
  switch (activeAlgorithm) {
    case 'fixed_window': return evalFixedWindow(clientId, isStatusCheck);
    case 'token_bucket': return evalTokenBucket(clientId, isStatusCheck);
    case 'leaky_bucket': return evalLeakyBucket(clientId, isStatusCheck);
    default: return evalSlidingWindow(clientId, isStatusCheck);
  }
}

// ── Vercel Serverless Request Dispatcher ──────────────────────────────────────
module.exports = async (req, res) => {
  // Set CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname.replace(/^\/api\/?/, '').toLowerCase();

  // 1. Health
  if (pathname === 'health') {
    return res.status(200).json({ status: 'ok', server: 'Vercel Serverless Rate Limiter' });
  }

  // 2. Config
  if (pathname === 'config') {
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      if (body.limit) config.limit = parseInt(body.limit, 10);
      if (body.maxRequests) config.limit = parseInt(body.maxRequests, 10);
      if (body.windowSeconds) config.windowSeconds = parseInt(body.windowSeconds, 10);
      if (body.refillRate) config.refillRate = parseFloat(body.refillRate);
      if (body.leakRate) config.leakRate = parseFloat(body.leakRate);
      if (body.algorithm) {
        activeAlgorithm = body.algorithm;
        config.algorithm = body.algorithm;
      }
      return res.status(200).json({ success: true, ...config });
    }
    return res.status(200).json(config);
  }

  // 3. Algorithm
  if (pathname === 'algorithm') {
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      const algo = body.algorithm || url.searchParams.get('name') || url.searchParams.get('algorithm');
      if (['fixed_window', 'sliding_window', 'token_bucket', 'leaky_bucket'].includes(algo)) {
        activeAlgorithm = algo;
        config.algorithm = algo;
        return res.status(200).json({ success: true, algorithm: activeAlgorithm });
      }
      return res.status(400).json({ error: 'Invalid algorithm name' });
    }
    return res.status(200).json({ algorithm: activeAlgorithm });
  }

  // 4. Request
  if (pathname === 'request') {
    const clientId = url.searchParams.get('client_id') || (req.body && req.body.client_id);
    if (!clientId) {
      return res.status(400).json({ error: 'client_id is required' });
    }
    if (clientId.length > 64) {
      return res.status(400).json({ error: 'client_id must be 64 characters or fewer' });
    }

    const result = evaluateRateLimit(clientId, false);
    const statusCode = result.allowed ? 200 : 429;
    return res.status(statusCode).json(result);
  }

  // 5. Status
  if (pathname === 'status') {
    const clientId = url.searchParams.get('client_id');
    if (!clientId) {
      return res.status(400).json({ error: 'client_id is required' });
    }
    const result = evaluateRateLimit(clientId, true);
    return res.status(200).json(result);
  }

  // 6. Reset
  if (pathname === 'reset') {
    const all = url.searchParams.get('all') === 'true';
    const clientId = url.searchParams.get('client_id');
    if (all) {
      store.slidingWindow.clear();
      store.fixedWindow.clear();
      store.tokenBucket.clear();
      store.leakyBucket.clear();
      store.stats.totalRequests = 0;
      store.stats.allowedRequests = 0;
      store.stats.rejectedRequests = 0;
      store.stats.clients.clear();
      return res.status(200).json({ success: true, message: 'All backend state reset' });
    } else if (clientId) {
      store.slidingWindow.delete(clientId);
      store.fixedWindow.delete(clientId);
      store.tokenBucket.delete(clientId);
      store.leakyBucket.delete(clientId);
      store.stats.clients.delete(clientId);
      return res.status(200).json({ success: true, message: `Client ${clientId} reset` });
    }
    return res.status(400).json({ error: 'Specify client_id or all=true' });
  }

  // 7. Stats
  if (pathname === 'stats') {
    const clientList = Array.from(store.stats.clients.values());
    clientList.sort((a, b) => b.total - a.total);
    return res.status(200).json({
      totalRequests: store.stats.totalRequests,
      allowedRequests: store.stats.allowedRequests,
      rejectedRequests: store.stats.rejectedRequests,
      activeAlgorithm,
      limit: config.limit,
      windowSeconds: config.windowSeconds,
      refillRate: config.refillRate,
      leakRate: config.leakRate,
      clients: clientList
    });
  }

  return res.status(404).json({ error: 'Endpoint not found' });
};
