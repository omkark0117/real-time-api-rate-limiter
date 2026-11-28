/**
 * =============================================================================
 * REAL-TIME API RATE LIMITER — SIMULATOR & MONITORING DASHBOARD
 * C++17 Crow Engine Frontend Controller (Vanilla JavaScript)
 * =============================================================================
 */

// ── State Management ──────────────────────────────────────────────────────────
const state = {
  activeAlgorithm: 'sliding_window',
  config: {
    limit: 5,
    windowSeconds: 10,
    refillRate: 1.0,
    leakRate: 1.0,
    algorithm: 'sliding_window'
  },
  clientId: 'user123',
  history: [], // Local session request log
  historyFilter: 'all',
  autoStreamInterval: null,
  isStreaming: false,
  backendOnline: false,
  lastPingTime: 0,
  latencyMs: 0,

  // Visualizer Animation State
  viz: {
    canvas: null,
    ctx: null,
    animFrameId: null,
    particles: [],
    tokens: [],
    waterLevel: 0.0,
    targetWaterLevel: 0.0,
    timestamps: [], // for sliding window beads
    fixedWindowStart: Date.now(),
    lastFrameTime: performance.now()
  }
};

// ── Algorithm Metadata & DSA Reference ───────────────────────────────────────
const ALGORITHM_DETAILS = {
  fixed_window: {
    name: 'Fixed Window Counter',
    icon: '⏱️',
    summary: 'Counts requests in static, non-sliding time slices (e.g. 00:00-00:10, 00:10-00:20). Resets counter to 0 at the boundary.',
    timeComplexity: 'O(1) lookup & increment',
    spaceComplexity: 'O(C) where C = active clients',
    dataStructures: 'std::unordered_map<string, WindowEntry { count, windowStart }>',
    pros: 'Extremely simple to implement, ultra-fast memory footprint (one integer per client).',
    cons: 'Vulnerable to 2x burst exploit across the window boundary (e.g., 5 requests at 00:09, 5 requests at 00:11 = 10 requests within 2 seconds).',
    productionUse: 'GitHub API hourly limits, legacy Redis counter scripts.'
  },
  sliding_window: {
    name: 'Sliding Window Log',
    icon: '🌊',
    summary: 'Maintains an exact deque of request timestamps. When a request arrives, all timestamps older than (now - window) are pruned.',
    timeComplexity: 'O(k) where k = expired entries (Amortized O(1))',
    spaceComplexity: 'O(C × W) where W = max requests per window',
    dataStructures: 'std::unordered_map<string, std::deque<chrono::time_point>>',
    pros: '100% boundary accuracy — completely prevents the 2x burst attack. Precision rate policing.',
    cons: 'Higher memory consumption storing individual timestamps for high-traffic endpoints.',
    productionUse: 'Payment gateways, security login attempts, Cloudflare Turnstile rate limits.'
  },
  token_bucket: {
    name: 'Token Bucket',
    icon: '🪙',
    summary: 'A bucket holds tokens up to capacity. Tokens refill at a steady rate. Each allowed request consumes 1 token. When bucket is empty, requests are rejected.',
    timeComplexity: 'O(1) time calculation & refill',
    spaceComplexity: 'O(C) per-client token count & timestamp',
    dataStructures: 'std::unordered_map<string, BucketEntry { tokens, lastRefillTime }>',
    pros: 'Supports controlled bursts up to bucket capacity while enforcing a strict average refill rate.',
    cons: 'Requires tuning two separate parameters (capacity and refill rate).',
    productionUse: 'AWS API Gateway, Stripe API, Envoy Proxy, Linux Traffic Control (tc-tbf).'
  },
  leaky_bucket: {
    name: 'Leaky Bucket',
    icon: '🚰',
    summary: 'Requests enter a buffer queue (water level rises). The bucket leaks water at a strictly constant rate. If incoming requests overflow the bucket, excess requests are dropped.',
    timeComplexity: 'O(1) leak calculation',
    spaceComplexity: 'O(C) per-client water level',
    dataStructures: 'std::unordered_map<string, LeakyEntry { waterLevel, lastLeakTime }>',
    pros: 'Smooths and shapes bursty traffic into a smooth, predictable, constant stream. Prevents downstream server spikes.',
    cons: 'Can introduce artificial delay or rejections if bursts are legitimate.',
    productionUse: 'NGINX limit_req module, video streaming pipelines, network packet shaping.'
  }
};

// ── Initialization ───────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  initTheme();
  initVisualizer();
  fetchConfig();
  pollHealth();
  fetchLiveStats();

  setInterval(pollHealth, 4000);
  setInterval(fetchLiveStats, 3000);

  // Sync client ID input with state
  const cidInput = document.getElementById('clientIdInput');
  if (cidInput) {
    cidInput.addEventListener('input', (e) => {
      state.clientId = e.target.value.trim() || 'user123';
      updateActiveClientChips();
    });
  }

  // Update DSA card initially
  updateDsaGuide(state.activeAlgorithm);
});

// ── API Communications ───────────────────────────────────────────────────────

/** Fetch current configuration from backend */
async function fetchConfig() {
  try {
    const res = await fetch('/api/config');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    state.config = data;
    state.activeAlgorithm = data.algorithm || 'sliding_window';

    // Update form fields
    document.getElementById('inputMaxRequests').value = data.limit;
    document.getElementById('inputWindowSeconds').value = data.windowSeconds;
    if (data.refillRate) document.getElementById('inputRefillRate').value = data.refillRate;
    if (data.leakRate) document.getElementById('inputLeakRate').value = data.leakRate;

    updateAlgorithmUI(state.activeAlgorithm);
    updateDsaGuide(state.activeAlgorithm);
  } catch (err) {
    console.warn('fetchConfig warning:', err.message);
  }
}

/** Check backend health and ping latency */
async function pollHealth() {
  const start = performance.now();
  const serverPill = document.getElementById('serverPill');
  const serverDot = document.getElementById('serverDot');
  const serverStatusText = document.getElementById('serverStatusText');
  const serverLatencyText = document.getElementById('serverLatencyText');

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    const res = await fetch('/api/health', { signal: controller.signal });
    clearTimeout(timeout);

    const latency = Math.round(performance.now() - start);
    state.latencyMs = latency;
    state.backendOnline = res.ok;

    if (res.ok) {
      serverDot.className = 'pulse-dot online';
      serverStatusText.textContent = 'ONLINE';
      serverLatencyText.textContent = `${latency} ms`;
    } else {
      throw new Error('HTTP ' + res.status);
    }
  } catch (err) {
    state.backendOnline = false;
    serverDot.className = 'pulse-dot offline';
    serverStatusText.textContent = 'OFFLINE';
    serverLatencyText.textContent = '-- ms';
  }
}

/** Fetch live statistics and client table */
async function fetchLiveStats() {
  if (!state.backendOnline) return;
  try {
    const res = await fetch('/api/stats');
    if (!res.ok) return;
    const data = await res.json();

    document.getElementById('statTotalRequests').textContent = data.totalRequests.toLocaleString();
    document.getElementById('statAllowedRequests').textContent = data.allowedRequests.toLocaleString();
    document.getElementById('statRejectedRequests').textContent = data.rejectedRequests.toLocaleString();

    const passRate = data.totalRequests > 0
      ? Math.round((data.allowedRequests / data.totalRequests) * 100)
      : 100;
    document.getElementById('statAllowedRatio').textContent = `${passRate}%`;

    renderClientTable(data.clients || []);
  } catch (e) {
    // silently ignore stats poll errors
  }
}

/** Select and activate an algorithm on the C++ backend */
async function selectAlgorithm(algoName) {
  if (state.activeAlgorithm === algoName) return;

  try {
    const res = await fetch('/api/algorithm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ algorithm: algoName })
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();

    state.activeAlgorithm = data.algorithm;
    updateAlgorithmUI(data.algorithm);
    updateDsaGuide(data.algorithm);
    showToast(`Switched algorithm to ${ALGORITHM_DETAILS[data.algorithm].name}`, 'info');

    // Reset visualizer state for new algorithm
    resetVisualizerState();
  } catch (err) {
    showToast('Failed to switch algorithm: ' + err.message, 'error');
  }
}

/** Apply parameter changes to backend */
async function applyConfig(event) {
  event.preventDefault();
  const applyBtn = document.getElementById('applyConfigBtn');
  applyBtn.disabled = true;
  applyBtn.textContent = 'Applying...';

  const limit = parseInt(document.getElementById('inputMaxRequests').value, 10);
  const windowSeconds = parseInt(document.getElementById('inputWindowSeconds').value, 10);
  const refillRate = parseFloat(document.getElementById('inputRefillRate').value);
  const leakRate = parseFloat(document.getElementById('inputLeakRate').value);

  const payload = {
    limit,
    windowSeconds,
    refillRate,
    leakRate,
    algorithm: state.activeAlgorithm
  };

  try {
    const res = await fetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'HTTP ' + res.status);

    state.config = data;
    showToast('Parameters applied successfully to C++ backend!', 'success');
  } catch (err) {
    showToast('Error updating parameters: ' + err.message, 'error');
  } finally {
    applyBtn.disabled = false;
    applyBtn.textContent = 'Apply Parameters';
  }
}

/** Send single rate-limited request */
async function sendRequest(customCid) {
  const cid = customCid || state.clientId || 'user123';
  const sendBtn = document.getElementById('sendRequestBtn');

  if (sendBtn && !customCid) {
    sendBtn.classList.add('loading');
  }

  try {
    const res = await fetch(`/api/request?client_id=${encodeURIComponent(cid)}`);
    const data = await res.json();

    handleApiResponse(data, res.status);
    triggerVisualizerEvent(data);
  } catch (err) {
    handleApiError(err);
  } finally {
    if (sendBtn && !customCid) {
      sendBtn.classList.remove('loading');
    }
  }
}

/** Check status without consuming slot */
async function checkStatus() {
  const cid = state.clientId || 'user123';
  try {
    const res = await fetch(`/api/status?client_id=${encodeURIComponent(cid)}`);
    const data = await res.json();
    handleApiResponse(data, res.status, true);
    showToast(`Status checked for ${cid}: ${data.remaining} remaining`, 'info');
  } catch (err) {
    handleApiError(err);
  }
}

/** Reset single client */
async function resetCurrentClient() {
  const cid = state.clientId || 'user123';
  try {
    const res = await fetch(`/api/reset?client_id=${encodeURIComponent(cid)}`, { method: 'POST' });
    const data = await res.json();
    showToast(data.message || `Client ${cid} reset`, 'info');
    checkStatus();
    fetchLiveStats();
  } catch (err) {
    showToast('Failed to reset client: ' + err.message, 'error');
  }
}

/** Reset all backend client states */
async function resetBackendAll() {
  if (!confirm('Reset all client states and statistics on backend?')) return;
  try {
    const res = await fetch('/api/reset?all=true', { method: 'POST' });
    const data = await res.json();
    showToast('All backend states & statistics reset!', 'success');
    resetVisualizerState();
    fetchLiveStats();
    checkStatus();
  } catch (err) {
    showToast('Failed to reset all: ' + err.message, 'error');
  }
}

/** Batch Burst Simulation */
async function sendBatchRequests() {
  const count = parseInt(document.getElementById('burstCount').value, 10) || 5;
  const delay = parseInt(document.getElementById('burstDelay').value, 10) || 200;
  const btn = document.getElementById('batchSendBtn');

  btn.disabled = true;
  btn.textContent = `Sending (0/${count})...`;

  for (let i = 0; i < count; i++) {
    await sendRequest();
    btn.textContent = `Sending (${i + 1}/${count})...`;
    if (i + 1 < count && delay > 0) {
      await new Promise(r => setTimeout(r, delay));
    }
  }

  btn.disabled = false;
  btn.textContent = '🚀 Send Batch Burst';
  fetchLiveStats();
}

/** Automated Continuous Stream Simulation */
function toggleAutoStream() {
  const btn = document.getElementById('autoStreamBtn');
  const tag = document.getElementById('simTag');

  if (state.isStreaming) {
    clearInterval(state.autoStreamInterval);
    state.isStreaming = false;
    btn.textContent = '▶ Start Auto Stream';
    btn.classList.remove('btn-danger');
    btn.classList.add('btn-accent');
    tag.textContent = 'IDLE';
    tag.classList.remove('active');
  } else {
    state.isStreaming = true;
    btn.textContent = '⏹ Stop Auto Stream';
    btn.classList.remove('btn-accent');
    btn.classList.add('btn-danger');
    tag.textContent = 'STREAMING (3 req/s)';
    tag.classList.add('active');

    state.autoStreamInterval = setInterval(() => {
      sendRequest();
    }, 333); // ~3 requests per second
  }
}

// ── UI Updates & Rendering ───────────────────────────────────────────────────

/** Handle and display API response */
function handleApiResponse(data, httpStatus, isStatusCheck = false) {
  // Update latest response card
  const pill = document.getElementById('resultStatusPill');
  const resTime = document.getElementById('resultTime');
  const resRemaining = document.getElementById('resRemaining');
  const resCurrent = document.getElementById('resCurrent');
  const resReset = document.getElementById('resReset');
  const resAlgo = document.getElementById('resAlgo');
  const resMsg = document.getElementById('resMessage');
  const progressText = document.getElementById('progressText');
  const progressFill = document.getElementById('progressBarFill');

  const nowStr = new Date().toLocaleTimeString();
  resTime.textContent = nowStr;

  if (data.allowed) {
    pill.className = 'result-status-pill pill-allowed';
    pill.textContent = `HTTP ${httpStatus} ALLOWED`;
  } else {
    pill.className = 'result-status-pill pill-rejected';
    pill.textContent = `HTTP ${httpStatus} RATE LIMITED`;
  }

  resRemaining.textContent = data.remaining;
  resCurrent.textContent = data.currentRequests;
  resReset.textContent = data.resetTimeRemaining ? `${data.resetTimeRemaining.toFixed(1)}s` : '0.0s';
  resAlgo.textContent = ALGORITHM_DETAILS[data.algorithm]?.name || data.algorithm;
  resMsg.textContent = data.message || (data.allowed ? 'Request allowed' : 'Rate limit exceeded');

  // Update progress bar
  const limit = data.limit || state.config.limit;
  const current = data.currentRequests || 0;
  const pct = Math.min(100, Math.round((current / limit) * 100));

  progressText.textContent = `${current} / ${limit}`;
  progressFill.style.width = `${pct}%`;
  if (pct >= 80) progressFill.classList.add('warning');
  else progressFill.classList.remove('warning');

  // Overlay metrics update
  document.getElementById('vizLoadVal').textContent = `${current} / ${limit}`;
  document.getElementById('vizExtraVal').textContent = data.remaining;
  document.getElementById('vizResetVal').textContent = `${data.resetTimeRemaining ? data.resetTimeRemaining.toFixed(1) : '0.0'}s`;

  // Append to History Log if it's an actual request
  if (!isStatusCheck) {
    addHistoryLogEntry({
      id: state.history.length + 1,
      client: data.clientId || state.clientId,
      allowed: data.allowed,
      httpStatus,
      remaining: data.remaining,
      time: nowStr,
      algorithm: data.algorithm
    });
  }
}

/** Error handler */
function handleApiError(err) {
  const pill = document.getElementById('resultStatusPill');
  pill.className = 'result-status-pill pill-rejected';
  pill.textContent = 'NETWORK ERROR';
  document.getElementById('resMessage').textContent = err.message || 'Could not reach C++ server at localhost:8080';
  showToast('Network error: ' + err.message, 'error');
}

/** Add an entry to the request log */
function addHistoryLogEntry(entry) {
  state.history.unshift(entry);
  if (state.history.length > 100) state.history.pop();
  renderHistoryTable();
}

/** Render history table with current filter */
function renderHistoryTable() {
  const tbody = document.getElementById('historyTableBody');
  const filtered = state.history.filter(item => {
    if (state.historyFilter === 'allowed') return item.allowed;
    if (state.historyFilter === 'rejected') return !item.allowed;
    return true;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = '<tr id="emptyHistoryRow"><td colspan="6" class="empty-table-msg">No matching requests in this session.</td></tr>';
    return;
  }

  tbody.innerHTML = filtered.map(item => `
    <tr>
      <td>#${item.id}</td>
      <td><strong>${escapeHtml(item.client)}</strong></td>
      <td>
        <span class="${item.allowed ? 'chip-status-allowed' : 'chip-status-rejected'}">
          ${item.allowed ? 'ALLOWED' : 'REJECTED'}
        </span>
      </td>
      <td><span class="badge-subtle">${item.httpStatus}</span></td>
      <td>${item.remaining}</td>
      <td style="color:var(--text-muted);font-size:0.72rem;">${item.time}</td>
    </tr>
  `).join('');
}

function filterHistory(filterType) {
  state.historyFilter = filterType;
  document.querySelectorAll('.filter-chip').forEach(c => {
    c.classList.toggle('active', c.textContent.toLowerCase() === filterType);
  });
  renderHistoryTable();
}

function clearHistoryLog() {
  state.history = [];
  renderHistoryTable();
  showToast('Frontend history cleared', 'info');
}

/** Render Client Comparison Table */
function renderClientTable(clients) {
  const tbody = document.getElementById('clientTableBody');
  if (!clients || clients.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty-table-msg">No client activity recorded yet.</td></tr>';
    return;
  }

  tbody.innerHTML = clients.map(c => {
    const rate = c.total > 0 ? Math.round((c.allowed / c.total) * 100) : 100;
    return `
      <tr>
        <td><strong>${escapeHtml(c.clientId)}</strong></td>
        <td>${c.total}</td>
        <td style="color:var(--allowed-color);">${c.allowed}</td>
        <td style="color:var(--rejected-color);">${c.rejected}</td>
        <td>
          <span class="badge-subtle">${rate}%</span>
        </td>
        <td>
          <button class="btn btn-ghost btn-xs" onclick="setQuickClient('${escapeHtml(c.clientId)}');sendRequest();">
            ⚡ Test Client
          </button>
        </td>
      </tr>
    `;
  }).join('');
}

/** Update Algorithm Tabs and Dynamic Fields */
function updateAlgorithmUI(algoName) {
  // Update Tab buttons
  document.querySelectorAll('.algo-tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.algo === algoName);
  });

  const details = ALGORITHM_DETAILS[algoName] || ALGORITHM_DETAILS.sliding_window;
  document.getElementById('currentAlgoDisplay').textContent = details.name;
  document.getElementById('configAlgoNote').textContent = `Configuring parameters for ${details.name}`;

  // Toggle field visibility depending on algorithm
  const fRefill = document.getElementById('fieldRefillRate');
  const fLeak = document.getElementById('fieldLeakRate');
  const fWindow = document.getElementById('fieldWindowSeconds');
  const fMax = document.getElementById('fieldMaxRequests');
  const lMax = document.getElementById('labelMaxRequests');
  const capMax = document.getElementById('captionMaxRequests');

  if (algoName === 'token_bucket') {
    fRefill.style.display = 'flex';
    fLeak.style.display = 'none';
    fWindow.style.display = 'none';
    lMax.textContent = 'Bucket Capacity (Max Tokens)';
    capMax.textContent = 'Maximum tokens the bucket can hold';
    document.getElementById('vizExtraCaption').textContent = 'AVAILABLE TOKENS';
  } else if (algoName === 'leaky_bucket') {
    fRefill.style.display = 'none';
    fLeak.style.display = 'flex';
    fWindow.style.display = 'none';
    lMax.textContent = 'Queue Capacity (Bucket Size)';
    capMax.textContent = 'Maximum queued requests before dropping';
    document.getElementById('vizExtraCaption').textContent = 'QUEUE SPACE LEFT';
  } else {
    // Fixed Window or Sliding Window
    fRefill.style.display = 'none';
    fLeak.style.display = 'none';
    fWindow.style.display = 'flex';
    lMax.textContent = 'Max Requests (Per Window)';
    capMax.textContent = 'Maximum allowed requests in window';
    document.getElementById('vizExtraCaption').textContent = 'REMAINING SLOTS';
  }

  // Update visualizer footer hint
  document.getElementById('vizAlgoHint').innerHTML = `<strong>${details.name}:</strong> ${details.summary}`;
}

/** Update DSA Architectural Guide */
function updateDsaGuide(algoName) {
  const d = ALGORITHM_DETAILS[algoName] || ALGORITHM_DETAILS.sliding_window;
  document.getElementById('dsaAlgoBadge').textContent = `Current: ${d.name}`;

  const grid = document.getElementById('dsaContentGrid');
  grid.innerHTML = `
    <div class="dsa-box">
      <div class="dsa-box-title">⏱️ Time & Space Complexity</div>
      <div class="dsa-box-body">
        <p><strong>Time:</strong> <code>${d.timeComplexity}</code></p>
        <p style="margin-top:6px;"><strong>Space:</strong> <code>${d.spaceComplexity}</code></p>
        <p style="margin-top:6px;"><strong>C++ STL:</strong> <code>${d.dataStructures}</code></p>
      </div>
    </div>

    <div class="dsa-box">
      <div class="dsa-box-title">⚖️ Engineering Trade-Offs</div>
      <div class="dsa-box-body">
        <p><strong style="color:var(--allowed-color);">Pros:</strong> ${d.pros}</p>
        <p style="margin-top:6px;"><strong style="color:var(--rejected-color);">Cons:</strong> ${d.cons}</p>
      </div>
    </div>

    <div class="dsa-box">
      <div class="dsa-box-title">🌐 Production Usage</div>
      <div class="dsa-box-body">
        <p>${d.productionUse}</p>
        <div class="dsa-tag-list">
          <span class="dsa-tag">C++17</span>
          <span class="dsa-tag">std::mutex</span>
          <span class="dsa-tag">steady_clock</span>
          <span class="dsa-tag">Crow REST</span>
        </div>
      </div>
    </div>
  `;
}

function setQuickClient(cid) {
  state.clientId = cid;
  document.getElementById('clientIdInput').value = cid;
  updateActiveClientChips();
}

function updateActiveClientChips() {
  document.querySelectorAll('.client-chip').forEach(chip => {
    chip.classList.toggle('active', chip.textContent.trim() === state.clientId);
  });
}

// ── Live Animated Canvas Visualizer ──────────────────────────────────────────

function initVisualizer() {
  const canvas = document.getElementById('algoCanvas');
  if (!canvas) return;

  state.viz.canvas = canvas;
  state.viz.ctx = canvas.getContext('2d');

  handleCanvasResize();

  window.addEventListener('resize', handleCanvasResize);
  window.addEventListener('orientationchange', () => {
    setTimeout(handleCanvasResize, 120);
  });

  requestAnimationFrame(visualizerRenderLoop);
}

function handleCanvasResize() {
  const canvas = state.viz.canvas || document.getElementById('algoCanvas');
  if (!canvas) return;
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  if (rect.width > 0) {
    canvas.width = rect.width * dpr;
    canvas.height = (rect.height > 0 ? rect.height : 250) * dpr;
    const ctx = canvas.getContext('2d');
    if (ctx.resetTransform) {
      ctx.resetTransform();
    } else {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    ctx.scale(dpr, dpr);
  }
}

function resetVisualizerState() {
  state.viz.particles = [];
  state.viz.tokens = [];
  state.viz.waterLevel = 0.0;
  state.viz.targetWaterLevel = 0.0;
  state.viz.timestamps = [];
  state.viz.fixedWindowStart = Date.now();
}

/** Called on each actual API response to trigger animation entities */
function triggerVisualizerEvent(data) {
  const now = performance.now();
  const allowed = data.allowed;

  if (state.activeAlgorithm === 'fixed_window') {
    // Add particle flash
    addParticleBurst(data.allowed ? '#10b981' : '#ef4444');
  } else if (state.activeAlgorithm === 'sliding_window') {
    // Add timestamp bead
    state.viz.timestamps.push({
      time: now,
      allowed: data.allowed,
      id: Date.now()
    });
    addParticleBurst(data.allowed ? '#10b981' : '#ef4444');
  } else if (state.activeAlgorithm === 'token_bucket') {
    // If allowed, eject a token with flash
    if (allowed) {
      addParticleBurst('#6366f1');
    } else {
      addParticleBurst('#ef4444');
    }
  } else if (state.activeAlgorithm === 'leaky_bucket') {
    // Water droplet enters
    state.viz.targetWaterLevel = (data.currentWater !== undefined) ? data.currentWater : (state.viz.waterLevel + 1);
    addParticleBurst(data.allowed ? '#3b82f6' : '#ef4444');
  }
}

function addParticleBurst(color) {
  const w = state.viz.canvas.getBoundingClientRect().width;
  const h = state.viz.canvas.getBoundingClientRect().height;
  for (let i = 0; i < 8; i++) {
    state.viz.particles.push({
      x: w / 2,
      y: h / 2,
      vx: (Math.random() - 0.5) * 6,
      vy: (Math.random() - 0.5) * 6,
      radius: Math.random() * 3 + 2,
      color: color,
      alpha: 1.0,
      decay: Math.random() * 0.03 + 0.02
    });
  }
}

/** Main 60 FPS Canvas Render Loop */
function visualizerRenderLoop(timestamp) {
  const { canvas, ctx } = state.viz;
  if (!canvas || !ctx) return;

  const w = canvas.getBoundingClientRect().width;
  const h = canvas.getBoundingClientRect().height;

  // Clear frame
  ctx.clearRect(0, 0, w, h);

  // Render specific algorithm view
  const algo = state.activeAlgorithm;
  if (algo === 'fixed_window') {
    renderFixedWindowVisualizer(ctx, w, h);
  } else if (algo === 'sliding_window') {
    renderSlidingWindowVisualizer(ctx, w, h);
  } else if (algo === 'token_bucket') {
    renderTokenBucketVisualizer(ctx, w, h);
  } else if (algo === 'leaky_bucket') {
    renderLeakyBucketVisualizer(ctx, w, h);
  }

  // Render particle bursts on top
  renderParticles(ctx);

  requestAnimationFrame(visualizerRenderLoop);
}

// 1. Fixed Window Canvas Render
function renderFixedWindowVisualizer(ctx, w, h) {
  const limit = state.config.limit || 5;
  const windowSec = state.config.windowSeconds || 10;
  const now = Date.now();
  const elapsedSec = ((now - state.viz.fixedWindowStart) % (windowSec * 1000)) / 1000;
  const progressRatio = elapsedSec / windowSec;

  const isMobile = w < 520;
  const cx = isMobile ? w / 2 : 130;
  const cy = isMobile ? 65 : h / 2;
  const radius = isMobile ? 38 : 55;

  ctx.lineWidth = isMobile ? 7 : 10;
  ctx.strokeStyle = 'rgba(203, 213, 225, 0.4)';
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();

  // Progress arc
  ctx.strokeStyle = '#6366f1';
  ctx.beginPath();
  ctx.arc(cx, cy, radius, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * (1 - progressRatio)), false);
  ctx.stroke();

  // Center text
  ctx.fillStyle = getComputedStyle(document.body).getPropertyValue('--text-primary').trim() || '#0f172a';
  ctx.font = isMobile ? 'bold 15px JetBrains Mono' : 'bold 20px JetBrains Mono';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const remSec = Math.max(0, windowSec - elapsedSec).toFixed(1);
  ctx.fillText(`${remSec}s`, cx, cy - 4);

  ctx.font = isMobile ? '600 9px Inter' : '600 11px Inter';
  ctx.fillStyle = '#94a3b8';
  ctx.fillText('RESET IN', cx, cy + (isMobile ? 11 : 14));

  // Draw Request Slots Grid
  const startX = isMobile ? Math.max(10, Math.floor((w - (limit * 36)) / 2)) : 240;
  const availableW = isMobile ? (w - 24) : (w - startX - 30);
  const slotW = Math.min(isMobile ? 34 : 48, Math.max(20, Math.floor(availableW / limit) - 6));
  const slotH = isMobile ? 36 : 50;
  const sy = isMobile ? 135 : (cy - 20);

  if (!isMobile) {
    ctx.textAlign = 'left';
    ctx.font = '600 13px Inter';
    ctx.fillStyle = '#64748b';
    ctx.fillText(`Fixed Window Capacity: ${limit} Slots`, startX, cy - 35);
  }

  for (let i = 0; i < limit; i++) {
    const sx = startX + i * (slotW + 6);

    ctx.fillStyle = 'rgba(226, 232, 240, 0.6)';
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    roundRect(ctx, sx, sy, slotW, slotH, 6, true, true);

    ctx.fillStyle = '#94a3b8';
    ctx.font = isMobile ? 'bold 10px JetBrains Mono' : 'bold 12px JetBrains Mono';
    ctx.textAlign = 'center';
    ctx.fillText(`${i + 1}`, sx + slotW / 2, sy + slotH / 2);
  }
}

// 2. Sliding Window Canvas Render
function renderSlidingWindowVisualizer(ctx, w, h) {
  const winSec = state.config.windowSeconds || 10;
  const limit = state.config.limit || 5;
  const now = performance.now();

  const isMobile = w < 520;
  const rulerY = h / 2 + 10;
  const rulerLeft = isMobile ? 24 : 60;
  const rulerRight = isMobile ? (w - 24) : (w - 60);
  const rulerW = rulerRight - rulerLeft;

  // Window track
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(rulerLeft, rulerY);
  ctx.lineTo(rulerRight, rulerY);
  ctx.stroke();

  // Sliding window active zone
  ctx.fillStyle = 'rgba(99, 102, 241, 0.12)';
  ctx.fillRect(rulerLeft, rulerY - 40, rulerW, 80);
  ctx.strokeStyle = '#6366f1';
  ctx.lineWidth = 2;
  ctx.strokeRect(rulerLeft, rulerY - 40, rulerW, 80);

  // Window edge labels
  ctx.fillStyle = '#6366f1';
  ctx.font = isMobile ? 'bold 9px JetBrains Mono' : 'bold 11px JetBrains Mono';
  ctx.textAlign = 'left';
  ctx.fillText(isMobile ? `-${winSec}s` : `-${winSec}s (Window Boundary)`, rulerLeft, rulerY - (isMobile ? 32 : 48));

  ctx.textAlign = 'right';
  ctx.fillText(isMobile ? 'NOW' : 'NOW (Arrival Edge)', rulerRight, rulerY - (isMobile ? 32 : 48));

  // Prune timestamps older than winSec * 1000
  state.viz.timestamps = state.viz.timestamps.filter(ts => (now - ts.time) <= winSec * 1000);

  // Draw active timestamp beads
  state.viz.timestamps.forEach(ts => {
    const ageMs = now - ts.time;
    const progress = ageMs / (winSec * 1000); // 0 at arrival (right), 1 at boundary (left)
    const x = rulerRight - (progress * rulerW);
    const y = rulerY;

    // Bead circle
    ctx.fillStyle = ts.allowed ? '#10b981' : '#ef4444';
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, Math.PI * 2);
    ctx.fill();

    // Pulse ring
    ctx.strokeStyle = ts.allowed ? 'rgba(16, 185, 129, 0.4)' : 'rgba(239, 68, 68, 0.4)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, y, 14, 0, Math.PI * 2);
    ctx.stroke();
  });

  ctx.font = '600 12px Inter';
  ctx.fillStyle = '#64748b';
  ctx.textAlign = 'center';
  ctx.fillText(`Active Timestamps inside Window: ${state.viz.timestamps.length} / ${limit}`, w / 2, rulerY + 65);
}

// 3. Token Bucket Canvas Render
function renderTokenBucketVisualizer(ctx, w, h) {
  const capacity = state.config.limit || 5;
  const refill = state.config.refillRate || 1.0;

  // Draw Bucket Container
  const bw = 160;
  const bh = 180;
  const bx = w / 2 - bw / 2;
  const by = h / 2 - bh / 2 + 10;

  // Glass Bucket shape
  ctx.strokeStyle = 'rgba(99, 102, 241, 0.5)';
  ctx.lineWidth = 4;
  ctx.fillStyle = 'rgba(99, 102, 241, 0.06)';

  ctx.beginPath();
  ctx.moveTo(bx, by);
  ctx.lineTo(bx + 15, by + bh);
  ctx.lineTo(bx + bw - 15, by + bh);
  ctx.lineTo(bx + bw, by);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Refill tap indicator at top
  ctx.fillStyle = '#6366f1';
  ctx.fillRect(w / 2 - 8, by - 25, 16, 15);
  ctx.font = 'bold 11px Inter';
  ctx.textAlign = 'center';
  ctx.fillText(`Refill Tap: +${refill}/s`, w / 2, by - 32);

  // Draw Token Coins inside bucket
  const numTokens = Math.min(capacity, Math.max(0, capacity - (parseInt(document.getElementById('resCurrent').textContent, 10) || 0)));

  for (let i = 0; i < numTokens; i++) {
    const row = Math.floor(i / 3);
    const col = i % 3;
    const tx = bx + 36 + col * 38;
    const ty = by + bh - 30 - (row * 35);

    // Glowing coin
    ctx.fillStyle = '#f59e0b';
    ctx.beginPath();
    ctx.arc(tx, ty, 14, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#fff';
    ctx.font = 'bold 10px JetBrains Mono';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('🪙', tx, ty);
  }

  // Legend
  ctx.font = '600 12px Inter';
  ctx.fillStyle = '#64748b';
  ctx.textAlign = 'center';
  ctx.fillText(`Tokens in Bucket: ${numTokens} / ${capacity}`, w / 2, by + bh + 25);
}

// 4. Leaky Bucket Canvas Render
function renderLeakyBucketVisualizer(ctx, w, h) {
  const capacity = state.config.limit || 5;
  const leakRate = state.config.leakRate || 1.0;

  const bw = 140;
  const bh = 170;
  const bx = w / 2 - bw / 2;
  const by = h / 2 - bh / 2 + 5;

  // Funnel Container
  ctx.strokeStyle = '#3b82f6';
  ctx.lineWidth = 4;
  ctx.fillStyle = 'rgba(59, 130, 246, 0.05)';

  ctx.beginPath();
  ctx.moveTo(bx, by);
  ctx.lineTo(bx + 30, by + bh - 20);
  ctx.lineTo(bx + 40, by + bh); // bottom hole
  ctx.lineTo(bx + bw - 40, by + bh);
  ctx.lineTo(bx + bw - 30, by + bh - 20);
  ctx.lineTo(bx + bw, by);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Water fill level
  const currentWater = parseFloat(document.getElementById('resCurrent').textContent) || 0;
  const fillPct = Math.min(1, currentWater / capacity);
  const waterH = (bh - 30) * fillPct;

  if (waterH > 0) {
    ctx.fillStyle = 'rgba(59, 130, 246, 0.45)';
    ctx.fillRect(bx + 20, by + bh - 20 - waterH, bw - 40, waterH);
  }

  // Steady drip from bottom tap
  const now = performance.now();
  const dripY = by + bh + ((now / 20) % 25);
  ctx.fillStyle = '#3b82f6';
  ctx.beginPath();
  ctx.arc(w / 2, dripY, 4, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = 'bold 11px Inter';
  ctx.textAlign = 'center';
  ctx.fillText(`Constant Leak: ${leakRate} req/s`, w / 2, by + bh + 38);
}

// Render Particles
function renderParticles(ctx) {
  state.viz.particles.forEach((p, idx) => {
    p.x += p.vx;
    p.y += p.vy;
    p.alpha -= p.decay;

    if (p.alpha <= 0) {
      state.viz.particles.splice(idx, 1);
      return;
    }

    ctx.save();
    ctx.globalAlpha = p.alpha;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });
}

function roundRect(ctx, x, y, width, height, radius, fill, stroke) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  ctx.lineTo(x + radius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
  if (fill) ctx.fill();
  if (stroke) ctx.stroke();
}

// ── Theme Customization & Modal ─────────────────────────────────────────────

function initTheme() {
  const savedTheme = localStorage.getItem('rt_theme_mode') || 'light';
  setThemeMode(savedTheme, false);

  const savedAccent = localStorage.getItem('rt_accent_color');
  if (savedAccent) setAccentColor(savedAccent, false);

  const savedBg = localStorage.getItem('rt_custom_bg');
  if (savedBg) setCustomBg(savedBg, false);

  const savedOpacity = localStorage.getItem('rt_card_opacity');
  if (savedOpacity) setCardOpacity(savedOpacity, false);
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') || 'light';
  const target = current === 'light' ? 'dark' : 'light';
  setThemeMode(target);
}

function setThemeMode(mode, save = true) {
  let effectiveTheme = mode;
  if (mode === 'system') {
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    effectiveTheme = prefersDark ? 'dark' : 'light';
  }

  document.documentElement.setAttribute('data-theme', effectiveTheme);
  document.getElementById('themeIcon').textContent = effectiveTheme === 'dark' ? '☀️' : '🌙';

  document.querySelectorAll('.theme-mode-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.mode === mode);
  });

  if (save) localStorage.setItem('rt_theme_mode', mode);
}

function setAccentColor(color, save = true) {
  document.documentElement.style.setProperty('--accent-color', color);
  document.documentElement.style.setProperty('--accent-hover', color);
  document.documentElement.style.setProperty('--accent-light', hexToRgba(color, 0.15));

  const picker = document.getElementById('customAccentPicker');
  if (picker) picker.value = color;

  if (save) localStorage.setItem('rt_accent_color', color);
}

function setCustomBg(color, save = true) {
  document.documentElement.style.setProperty('--bg-base', color);
  const picker = document.getElementById('customBgPicker');
  if (picker) picker.value = color;
  if (save) localStorage.setItem('rt_custom_bg', color);
}

function setCardOpacity(val, save = true) {
  const alpha = val / 100;
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  const baseRgb = isDark ? '30, 41, 59' : '255, 255, 255';
  document.documentElement.style.setProperty('--card-bg', `rgba(${baseRgb}, ${alpha})`);

  const slider = document.getElementById('opacitySlider');
  if (slider) slider.value = val;
  if (save) localStorage.setItem('rt_card_opacity', val);
}

function applyPreset(preset) {
  switch (preset) {
    case 'slate':
      setThemeMode('light');
      setCustomBg('#f8fafc');
      setAccentColor('#6366f1');
      setCardOpacity(95);
      break;
    case 'indigo':
      setThemeMode('light');
      setCustomBg('#eef2ff');
      setAccentColor('#4f46e5');
      setCardOpacity(92);
      break;
    case 'emerald':
      setThemeMode('light');
      setCustomBg('#f0fdf4');
      setAccentColor('#059669');
      setCardOpacity(92);
      break;
    case 'sunset':
      setThemeMode('light');
      setCustomBg('#fff7ed');
      setAccentColor('#ea580c');
      setCardOpacity(94);
      break;
    case 'obsidian':
      setThemeMode('dark');
      setCustomBg('#090d16');
      setAccentColor('#818cf8');
      setCardOpacity(88);
      break;
    case 'nordic':
      setThemeMode('light');
      setCustomBg('#f1f5f9');
      setAccentColor('#0284c7');
      setCardOpacity(90);
      break;
  }
  showToast(`Applied preset: ${preset}`, 'info');
}

function resetThemeDefaults() {
  localStorage.removeItem('rt_theme_mode');
  localStorage.removeItem('rt_accent_color');
  localStorage.removeItem('rt_custom_bg');
  localStorage.removeItem('rt_card_opacity');
  document.documentElement.removeAttribute('style');
  setThemeMode('light');
  showToast('Reset theme to defaults', 'info');
}

function openThemeModal() {
  document.getElementById('themeModalBackdrop').classList.add('open');
}

function closeThemeModal(e) {
  document.getElementById('themeModalBackdrop').classList.remove('open');
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function hexToRgba(hex, alpha) {
  let c = hex.replace('#', '');
  if (c.length === 3) c = c.split('').map(x => x + x).join('');
  const num = parseInt(c, 16);
  return `rgba(${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}, ${alpha})`;
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, s => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[s]);
}

function showToast(message, type = 'info') {
  let container = document.getElementById('toastContainer');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toastContainer';
    container.style.cssText = `
      position: fixed;
      bottom: 24px;
      right: 24px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      z-index: 9999;
      pointer-events: none;
    `;
    document.body.appendChild(container);
  }

  const toast = document.createElement('div');
  const bg = type === 'success' ? '#10b981' : (type === 'error' ? '#ef4444' : '#6366f1');
  toast.style.cssText = `
    background: ${bg};
    color: #fff;
    padding: 10px 18px;
    border-radius: 8px;
    font-size: 0.85rem;
    font-weight: 600;
    box-shadow: 0 4px 14px rgba(0,0,0,0.2);
    pointer-events: auto;
    opacity: 0;
    transform: translateY(10px);
    transition: all 0.25s ease;
  `;
  toast.textContent = message;
  container.appendChild(toast);

  requestAnimationFrame(() => {
    toast.style.opacity = '1';
    toast.style.transform = 'translateY(0)';
  });

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(10px)';
    setTimeout(() => toast.remove(), 250);
  }, 3500);
}
