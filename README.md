# Hapi.js + OpenTelemetry Example

A **production-ready** REST API built with Hapi.js that demonstrates comprehensive OpenTelemetry instrumentation patterns with **automatic memory management** and **worker thread context propagation**. The application includes eight routes to showcase different tracing scenarios, root span attribute manipulation, distributed tracing across worker threads, and built-in monitoring.

**✅ Production Ready**: Includes automatic memory cleanup via SpanProcessor - no memory leaks!

This example demonstrates the **Hybrid approach** to OpenTelemetry instrumentation, including:

- ✅ Automatic HTTP request/response tracing via Hapi auto-instrumentation
- ✅ Span attribute modification throughout the request lifecycle
- ✅ Access to span context via OpenTelemetry's Context API (no need to pass it around)
- ✅ Manual child span creation for external service calls and business operations
- ✅ **Pushing attributes from nested child spans UP to the root span**
- ✅ **Worker thread context propagation** (traces flow across thread boundaries)
- ✅ Error handling and recording
- ✅ Events and custom attributes

---

## 🚀 Quick Start

### Prerequisites

- Docker & Docker Compose installed
- Honeycomb account with API key

### Run in 30 Seconds

```bash
# Clone and navigate to directory
cd hapijs-otel-example

# Set your Honeycomb API key
export HONEYCOMB_API_KEY=your_key_here

# Start with Docker Compose
docker-compose up -d

# Test the comprehensive demo endpoint
curl http://localhost:3000/dashboard

# Check the logs
docker logs -f hapijs-otel-example
```

**View your traces in Honeycomb** under service name `hapijs-otel-example` 🍯

### Key Endpoints to Try

```bash
# 🌟 COMPREHENSIVE DEMO - External services + Worker threads (16+ spans)
curl http://localhost:3000/dashboard

# Simple route with basic tracing
curl http://localhost:3000/

# User route with custom attributes
curl http://localhost:3000/user/123

# Error handling demonstration
curl http://localhost:3000/error

# Multi-step processing
curl -X POST http://localhost:3000/process

# View tracing statistics
curl http://localhost:3000/stats

# Health check
curl http://localhost:3000/health
```

### Standalone Worker Thread Examples

```bash
# Test worker thread context propagation (outside of Hapi)
node examples/worker-example.js
```

### What You'll See in Honeycomb

**Dashboard endpoint trace (`/dashboard`):**

- **16+ spans** showing complete request lifecycle
- **6 parallel operations**: 3 external service calls + 3 worker threads
- **Worker thread propagation**: Spans flow across thread boundaries
- **Initialization overhead visible**: Gap between spawn and worker spans shows SDK init time (~50-100ms)
- **Root span attributes**: Aggregated data from all child operations

**Trace hierarchy:**

```
GET /dashboard (root)
├─ 6 lifecycle spans
├─ call_external_service.user-service
├─ call_external_service.analytics-service
├─ call_external_service.notification-service
├─ spawn_worker.heavy-computation
│  └─ worker.heavy-computation (worker thread)
├─ spawn_worker.data-processing
│  └─ worker.data-processing (worker thread)
└─ spawn_worker.report-generation
   └─ worker.report-generation (worker thread)
```

---

## 📖 Detailed Documentation (TL;DR)

<details>
<summary><strong>Click to expand full documentation</strong></summary>

## 🎯 Key Features

### 1. Automatic HTTP Span Creation

The root HTTP span is automatically created by `@opentelemetry/instrumentation-hapi` (enabled in `src/tracing.js:36-39`). You can:

- Access it anywhere via `getCurrentSpan()` using OpenTelemetry's Context API
- Add custom attributes in lifecycle extensions (`src/server.js:23-33`)
- No need to manually create or end the root span

### 2. OpenTelemetry Context API for Global Access

The `span-context.js` module provides helper functions that use OpenTelemetry's Context API:

- `getCurrentSpan()` - Get the active span from anywhere using `trace.getSpan(context.active())`
- `getRootSpan()` - Get the root span from anywhere in the span hierarchy, even from deeply nested child spans
- `setRootSpan(span)` - Store the root span (called in `onRequest` lifecycle)
- `addSpanAttribute(key, value)` - Add a single attribute
- `addSpanAttributes(obj)` - Add multiple attributes
- `addSpanEvent(name, attrs)` - Add an event
- `recordSpanError(error)` - Record an error

No need to pass the span through function parameters! The OpenTelemetry Context API automatically propagates the active span through async operations.

**Advanced: Accessing Root Span from Nested Child Spans**

The application demonstrates a powerful pattern for pushing attributes from deeply nested child spans UP to the root span. This is implemented using a global Map indexed by trace ID with **automatic memory cleanup** via OpenTelemetry's SpanProcessor API (`src/span-context.js:17-146`):

```javascript
// From within a deeply nested child span context
const rootSpan = getRootSpan()
if (rootSpan) {
  rootSpan.setAttributes({
    'my.custom.attribute': 'value from child span'
  })
}
```

This pattern is used in `callExternalService()` (`src/server.js:222`) to track which external services were called at the trace level, making it easy to query for traces that called specific services.

### 3. Lifecycle Extensions as Child Spans

Each Hapi.js lifecycle extension creates its own child span, giving you detailed visibility into request processing timing:

- `hapi.lifecycle.onRequest` - Request initialization (adds request.id, stores root span reference)
- `hapi.lifecycle.onPreAuth` - Pre-authentication checks (adds client.ip, pushes to root span)
- `hapi.lifecycle.onPostAuth` - Post-authentication (adds user info if authenticated)
- `hapi.lifecycle.onPreHandler` - Pre-handler preparation (adds query params)
- `hapi.lifecycle.onPostHandler` - Post-handler processing (adds response metadata)
- `hapi.lifecycle.onPreResponse` - Final response preparation (adds timing info)

Each lifecycle span shows its duration in the trace waterfall, making it easy to identify slow stages.

**Pushing Attributes to Root Span from Lifecycle Extensions:**

The `onPreAuth` extension demonstrates pushing custom attributes UP to the root span (`src/server.js:69-77`):

```javascript
async function onPreAuthExtension(request, h) {
  const rootSpan = trace.getSpan(context.active())

  if (rootSpan) {
    const clientIp = request.info.remoteAddress
    rootSpan.setAttributes({
      'client.ip': clientIp,
      'preauth.executed': true
    })
  }
  // ... create child span for this lifecycle stage
}
```

This makes the `client.ip` attribute queryable at the trace level in your observability backend.

### 4. Manual Child Spans for Business Operations

Create additional child spans for specific operations like external service calls, database queries, or complex business logic (see `callExternalService()` in `src/server.js`).

### 5. Worker Thread Context Propagation

The application demonstrates how to propagate OpenTelemetry context across worker thread boundaries, enabling distributed tracing within a single Node.js process. This is implemented using W3C Trace Context format and creates a clear parent-child span relationship.

**How it works:**

1. **Main thread creates a span** (`spawn_worker.{task}`) that tracks the entire worker operation
2. **Context is extracted to a carrier** using `propagation.inject()`
3. **Carrier is passed to the worker** via `workerData`
4. **Worker extracts parent context** using `propagation.extract()`
5. **Worker creates a child span** using the extracted parent context
6. **Both spans appear in the same trace** with proper parent-child relationship

**Implementation in `spawnWorker()` (`src/server.js:208-275`):**

```javascript
async function spawnWorker(task, data) {
  // Create span in MAIN thread to capture full worker operation
  const span = tracer.startSpan(
    `spawn_worker.${task}`,
    {
      kind: SpanKind.INTERNAL,
      attributes: {
        'worker.task': task,
        'worker.type': 'worker_thread'
      }
    },
    context.active()
  )

  return context.with(trace.setSpan(context.active(), span), async () => {
    try {
      // Extract current context to carrier for propagation
      const carrier = {}
      propagation.inject(context.active(), carrier)

      span.addEvent('Worker thread spawning', { task })

      const result = await new Promise((resolve, reject) => {
        const worker = new Worker('./src/worker.js', {
          workerData: { carrier, task, data }
        })
        // ... worker event handlers
      })

      span.setAttribute('worker.success', true)
      return result
    } finally {
      span.end()
    }
  })
}
```

**Worker implementation (`src/worker.js:1-18`):**

```javascript
import { trace, context, propagation, SpanKind } from '@opentelemetry/api'
import { parentPort, workerData } from 'worker_threads'
import sdk from './tracing.js'

const tracer = trace.getTracer('background-worker')

// Extract parent context from carrier
const parentContext = propagation.extract(context.active(), workerData.carrier)

// Create child span in worker using extracted parent context
const span = tracer.startSpan(
  `worker.${workerData.task}`,
  {
    kind: SpanKind.INTERNAL,
    attributes: {
      'worker.task': workerData.task,
      'worker.thread_id': workerData.threadId || 'unknown'
    }
  },
  parentContext
) // ← Parent context from main thread

// Execute work within span context
context.with(trace.setSpan(context.active(), span), async () => {
  // ... perform work
  span.end()
  await sdk.shutdown() // Flush spans before worker exits
})
```

**Span hierarchy in traces:**

```
GET /dashboard (root span)
├─ spawn_worker.heavy-computation (main thread)
│  └─ worker.heavy-computation (worker thread)
├─ spawn_worker.data-processing (main thread)
│  └─ worker.data-processing (worker thread)
└─ spawn_worker.report-generation (main thread)
   └─ worker.report-generation (worker thread)
```

**The gap between spawn and worker spans:**

You'll notice a gap between when `spawn_worker.*` starts and when `worker.*` appears. This gap represents:

- Worker thread boot time (~5-20ms)
- **OpenTelemetry SDK initialization in the worker** (~50-100ms) - this is the main contributor
- Module loading and execution overhead

This is normal and actually provides valuable insight into worker initialization costs!

**Advanced: Pushing Attributes to Root from Deeply Nested Child Spans**

The `callExternalService()` function demonstrates the "hard way" - accessing and modifying the root span from WITHIN a deeply nested child span context (`src/server.js:209-253`):

```javascript
async function callExternalService(serviceName) {
  // Create child span for the external service call
  const span = tracer.startSpan(
    `call_external_service.${serviceName}`,
    {
      kind: SpanKind.CLIENT
    },
    context.active()
  )

  return context.with(trace.setSpan(context.active(), span), async () => {
    try {
      span.setAttribute('service.name', serviceName)

      // NOW, from WITHIN the child span context, get the root span
      const rootSpan = getRootSpan()

      if (rootSpan) {
        // Push attributes UP to the root span
        rootSpan.setAttributes({
          [`external.service.${serviceName}.called`]: true,
          'external.services.called': updatedServices,
          'external.call.count': count + 1
        })
      }

      // ... rest of implementation
    } finally {
      span.end()
    }
  })
}
```

This allows you to:

- Track which external services were called at the trace level
- Query for all traces that called a specific service
- Aggregate metrics by service dependencies
- See service call counts without having to traverse the entire span tree

## 📝 Example Routes

### 1. Home Route (`GET /`)

Simple route demonstrating basic attribute addition.

```bash
curl http://localhost:3000/
```

**Span attributes added:**

- `handler`: "home"
- Event: "Handling home route"

### 2. User Route (`GET /user/{id}`)

Demonstrates adding custom business attributes.

```bash
curl http://localhost:3000/user/123
```

**Span attributes added:**

- `handler`: "user"
- `user.id`: "123"
- `operation`: "fetch_user"
- `db.query.executed`: true
- Event: "Fetching user data"

### 3. Dashboard Route (`GET /dashboard`) - 🌟 COMPREHENSIVE DEMO

The most comprehensive endpoint demonstrating **all** advanced tracing patterns including external service calls, worker thread context propagation, and parallel execution.

```bash
curl http://localhost:3000/dashboard
```

**Creates 16+ spans in a single trace:**

**Main thread spans (all start concurrently):**

1. Root span (Hapi auto-instrumentation)
2. 6 lifecycle spans (onRequest, onPreAuth, etc.)
3. `call_external_service.user-service` - External API call simulation
4. `call_external_service.analytics-service` - External API call simulation
5. `call_external_service.notification-service` - External API call simulation
6. `spawn_worker.heavy-computation` - Worker spawn wrapper (main thread)
7. `spawn_worker.data-processing` - Worker spawn wrapper (main thread)
8. `spawn_worker.report-generation` - Worker spawn wrapper (main thread)

**Worker thread spans (children of spawn spans):** 9. `worker.heavy-computation` - Actual computation in worker thread 10. `worker.data-processing` - Actual processing in worker thread 11. `worker.report-generation` - Actual generation in worker thread

**Execution pattern:**

- All 6 operations (3 external + 3 workers) run **in parallel**
- Worker spans are nested inside their spawn spans
- Total request time ~1 second (vs ~2+ seconds if sequential)

**Root span attributes (pushed from child spans):**

- `external.service.user-service.called`: `true`
- `external.service.analytics-service.called`: `true`
- `external.service.notification-service.called`: `true`
- `external.services.called`: `"user-service,analytics-service,notification-service"`
- `external.call.count`: `3`
- `dashboard.external_calls`: `3`
- `dashboard.worker_tasks`: `3`
- `dashboard.total_operations`: `6`
- `dashboard.comprehensive_demo`: `true`

**Response includes tracing metadata:**

```json
{
  "dashboard": "loaded",
  "externalServices": { ... },
  "backgroundTasks": {
    "computation": {
      "summary": "Heavy computation completed",
      "itemsProcessed": 1000,
      "duration": 83
    },
    ...
  },
  "tracing": {
    "rootSpanId": "...",
    "traceId": "...",
    "operationsCompleted": 6,
    "features": [
      "child_spans",
      "external_service_calls",
      "worker_thread_propagation",
      "root_span_attribute_modification",
      "automatic_cleanup"
    ]
  }
}
```

**What this demonstrates:**

- ✅ Parallel execution of multiple operations
- ✅ Worker thread context propagation
- ✅ External service call tracing
- ✅ Root span attribute manipulation
- ✅ Complex span hierarchies
- ✅ Real-world performance patterns

### 4. Error Route (`GET /error`)

Demonstrates error recording on spans.

```bash
curl http://localhost:3000/error
```

**Span behavior:**

- Records exception with stack trace
- Sets span status to ERROR
- Captures error message

### 5. Process Route (`POST /process`)

Shows span access from nested functions without parameter passing.

```bash
curl -X POST http://localhost:3000/process
```

**Span modifications from nested functions:**

- `processStep1()` adds: `step1.status`: "completed"
- `processStep2()` adds: `step2.status`: "completed"
- `processStep3()` adds: `step3.status`: "completed"

### 6. Stats Endpoint (`GET /stats`)

Monitor root span storage and memory usage. Returns real-time statistics about the internal Map used to track root spans.

```bash
curl http://localhost:3000/stats
```

**Response:**

```json
{
  "message": "Root span storage statistics",
  "stats": {
    "added": 10,
    "removed": 9,
    "currentSize": 1,
    "entries": [...]
  }
}
```

Use this endpoint to verify automatic cleanup is working and monitor for potential memory issues.

### 7. Manual Cleanup (`POST /cleanup`)

Trigger manual cleanup of stale root span entries (useful for testing or as a safety mechanism).

```bash
curl -X POST "http://localhost:3000/cleanup?maxAge=60000"
```

**Query parameters:**

- `maxAge`: Maximum age in milliseconds (default: 60000 = 1 minute)

### 8. Health Check (`GET /health`)

Minimal tracing for health checks.

```bash
curl http://localhost:3000/health
```

## 🧵 Standalone Worker Thread Examples

The `examples/` directory contains standalone scripts demonstrating worker thread context propagation outside of the Hapi.js server context.

### Worker Example (`examples/worker-example.js`)

Demonstrates the complete worker thread context propagation pattern with detailed console output showing trace ID propagation.

```bash
node examples/worker-example.js
```

**What it shows:**

- Creating a root span in the main thread
- Extracting context to a W3C Trace Context carrier
- Passing the carrier to a worker thread
- Worker extracting the parent context
- Worker creating a child span with the same trace ID
- Verification that trace IDs match between threads

**Output:**

```
🧪 Testing OpenTelemetry Context Propagation to Worker Threads

📍 Main thread:
   Trace ID: 4d971f86faa9e90236cc7103a5ea1ed3
   Span ID: b8cffbfa36143602

📦 Context carrier:
   { "traceparent": "00-4d971f86faa9e90236cc7103a5ea1ed3-b8cffbfa36143602-01" }

📬 Message from worker:
   Success: true
   Worker Trace ID: 4d971f86faa9e90236cc7103a5ea1ed3
   Worker Span ID: 2c9a8f3e41d62b13

🔍 Verification:
   Main Trace ID:   4d971f86faa9e90236cc7103a5ea1ed3
   Worker Trace ID: 4d971f86faa9e90236cc7103a5ea1ed3
   ✅ Match: true
```

### Worker Thread Implementation (`examples/worker-example-thread.js`)

The worker thread implementation used by `worker-example.js`. Shows how to:

- Initialize OpenTelemetry SDK in a worker
- Extract parent context from carrier
- Create child spans with proper parent linkage
- Flush spans before worker termination

**Key pattern - Always flush before exiting:**

```javascript
span.end()
await sdk.shutdown() // ← Critical! Flushes spans to backend
parentPort.postMessage(result) // Send after flush
```

## 🔍 How It Works

### Architecture Overview

```
┌─────────────────────────────────────────────────┐
│  HTTP Request                                   │
└─────────────────┬───────────────────────────────┘
                  │
                  ▼
┌─────────────────────────────────────────────────┐
│  HTTP Instrumentation (auto)                    │
│  Creates base HTTP span                         │
└─────────────────┬───────────────────────────────┘
                  │
                  ▼
┌─────────────────────────────────────────────────┐
│  Hapi Auto-Instrumentation                     │
│  - Automatically creates root span              │
│  - Manages span lifecycle                       │
│  - Sets span as active in OTel Context          │
└─────────────────┬───────────────────────────────┘
                  │
                  ▼
┌─────────────────────────────────────────────────┐
│  onRequest Extension (optional)                 │
│  - Add custom attributes to auto-created span   │
└─────────────────┬───────────────────────────────┘
                  │
                  ▼
┌─────────────────────────────────────────────────┐
│  Lifecycle Extensions                           │
│  - onPreAuth                                    │
│  - onPostAuth                                   │
│  - onPreHandler                                 │
│    └─> Route Handler                            │
│        └─> Nested Functions                     │
│            └─> External Service Calls           │
│  - onPostHandler                                │
└─────────────────┬───────────────────────────────┘
                  │
                  ▼
┌─────────────────────────────────────────────────┐
│  onPreResponse Extension (optional)             │
│  - Add final custom attributes                  │
│  - Timing information                           │
└─────────────────┬───────────────────────────────┘
                  │
                  ▼
┌─────────────────────────────────────────────────┐
│  Response Sent                                  │
│  (Auto-instrumentation ends span automatically) │
└─────────────────────────────────────────────────┘
```

### Key Code Locations

#### 1. Tracing Initialization (`src/tracing.js`)

- Must be imported FIRST (before any other modules)
- Configures OpenTelemetry SDK with resource and exporter
- Uses `getNodeAutoInstrumentations()` which automatically enables all compatible instrumentations (including Hapi)
- Only explicitly disables `fs` instrumentation (noisy during startup)

#### 2. Span Context Management (`src/span-context.js`)

- Uses OpenTelemetry's Context API (`trace.getSpan(context.active())`)
- Helper functions: `addSpanAttribute()`, `addSpanAttributes()`, `addSpanEvent()`, etc.
- **Root span access**: `setRootSpan()` stores root span by trace ID, `getRootSpan()` retrieves it from anywhere
- **Automatic memory cleanup**: `RootSpanCleanupProcessor` removes entries when spans end (no memory leak!)
- **Monitoring**: `getRootSpanStats()` provides real-time statistics
- No need to pass span as parameter - automatically available via OTel Context

#### 3. Server Setup (`src/server.js`)

- Lifecycle extensions add custom attributes to auto-created spans
- `onRequest` extension stores root span reference via `setRootSpan()`
- `onPreAuth` extension pushes `client.ip` attribute to root span
- Route handlers demonstrate attribute modification
- `callExternalService()` shows manual child span creation AND pushing attributes to root from within child span context
- `spawnWorker()` demonstrates worker thread context propagation with carrier injection/extraction
- Nested functions access spans via `getCurrentSpan()` or `getRootSpan()`

#### 4. Worker Implementation (`src/worker.js`)

- Initializes OpenTelemetry SDK in worker thread context
- Extracts parent context from carrier using `propagation.extract()`
- Creates child span with proper parent linkage
- Executes different task types (computation, data processing, report generation)
- Flushes spans via `sdk.shutdown()` before sending results back
- Demonstrates proper worker cleanup and error handling

## 💡 Best Practices Demonstrated

### 1. **Automatic HTTP Tracing**

Use `getNodeAutoInstrumentations()` to automatically enable all compatible instrumentations, including Hapi.

```javascript
instrumentations: [
  getNodeAutoInstrumentations({
    // Only disable what you don't want
    '@opentelemetry/instrumentation-fs': {
      enabled: false
    }
  })
]
```

### 2. **OpenTelemetry Context API**

Access spans from anywhere without parameter passing:

```javascript
import { addSpanAttribute } from './span-context.js'

function anyFunction() {
  // This works because the span is active in OTel's context
  addSpanAttribute('my.attribute', 'value')
}
```

### 3. **Lifecycle-Based Attributes**

Add different attributes at different lifecycle stages:

```javascript
server.ext('onPreAuth', async (request, h) => {
  addSpanAttribute('client.ip', request.info.remoteAddress)
  return h.continue
})

server.ext('onPostAuth', async (request, h) => {
  if (request.auth?.credentials) {
    addSpanAttributes({
      'user.id': request.auth.credentials.id,
      'user.authenticated': true
    })
  }
  return h.continue
})
```

### 4. **Manual Child Spans for Business Operations**

Create child spans for specific operations like API calls, database queries, or complex business logic:

```javascript
const span = tracer.startSpan(
  'call_external_service',
  {
    kind: SpanKind.CLIENT
  },
  context.active()
)

try {
  const result = await fetchData()
  span.setStatus({ code: SpanStatusCode.OK })
  return result
} finally {
  span.end()
}
```

### 4a. **Worker Thread Context Propagation**

Propagate trace context across worker thread boundaries for distributed tracing within a single process:

```javascript
// Main thread - Create wrapper span and propagate context
async function spawnWorker(task, data) {
  const span = tracer.startSpan(
    `spawn_worker.${task}`,
    {
      kind: SpanKind.INTERNAL
    },
    context.active()
  )

  return context.with(trace.setSpan(context.active(), span), async () => {
    try {
      // Extract context to carrier
      const carrier = {}
      propagation.inject(context.active(), carrier)

      // Pass carrier to worker
      const worker = new Worker('./worker.js', {
        workerData: { carrier, task, data }
      })

      // ... handle worker result
    } finally {
      span.end()
    }
  })
}

// Worker thread - Extract context and create child span
const parentContext = propagation.extract(context.active(), workerData.carrier)
const span = tracer.startSpan(
  `worker.${workerData.task}`,
  {
    kind: SpanKind.INTERNAL
  },
  parentContext
) // ← Uses extracted parent context

context.with(trace.setSpan(context.active(), span), async () => {
  // ... do work
  span.end()
  await sdk.shutdown() // ← Always flush before worker exits!
})
```

**Key points:**

- Always flush spans (`sdk.shutdown()`) before worker exits
- Worker spans show initialization overhead (SDK loading time)
- Carrier uses W3C Trace Context format (`traceparent` header)
- Both spans appear in the same trace with proper parent-child relationship

### 5. **Error Handling**

Always record errors on spans:

```javascript
try {
  await riskyOperation()
} catch (error) {
  recordSpanError(error)
  throw error
}
```

### 6. **Automatic Span Lifecycle Management**

With auto-instrumentation, spans are automatically ended when the response is sent. No need to manually call `span.end()` for HTTP request spans.

### 7. **Automatic Memory Management**

Use OpenTelemetry's SpanProcessor to automatically clean up root span references:

```javascript
// src/tracing.js
import { RootSpanCleanupProcessor } from './span-context.js'

const sdk = new NodeSDK({
  spanProcessors: [
    new RootSpanCleanupProcessor(), // ✅ Automatic cleanup
    new BatchSpanProcessor(exporter) // ✅ Export telemetry
  ]
})
```

**Why this matters:**

- Without cleanup, the Map grows unbounded → memory leak
- SpanProcessor automatically removes entries when spans end
- Zero performance overhead
- Production-ready memory management

### 8. **Pushing Attributes to Root Span from Nested Contexts**

Store the root span reference and access it from deeply nested child spans:

```javascript
// Step 1: Store root span in onRequest (src/server.js:33)
const rootSpan = trace.getSpan(context.active())
if (rootSpan) {
  setRootSpan(rootSpan) // Stores by trace ID
}

// Step 2: Access root span from deeply nested child span (src/server.js:222)
async function callExternalService(serviceName) {
  const span = tracer.startSpan(
    `call_external_service.${serviceName}`,
    {
      kind: SpanKind.CLIENT
    },
    context.active()
  )

  return context.with(trace.setSpan(context.active(), span), async () => {
    // From WITHIN child span context, get the root
    const rootSpan = getRootSpan()

    if (rootSpan) {
      rootSpan.setAttributes({
        [`external.service.${serviceName}.called`]: true
      })
    }

    // ... rest of implementation
    span.end()
  })
}
```

**Why this is useful:**

- Query for traces by service dependencies at the root level
- Avoid traversing entire span trees to find information
- Aggregate metrics by attributes that only exist in child spans
- Make trace-level decisions based on deep operational details

## 🎓 Key Questions & Considerations

When implementing OpenTelemetry tracing in a Hapi.js application, consider these important questions:

1. **Span Creation Strategy**

   - Should you create a custom root span or use the HTTP auto-instrumentation span?
   - What are the trade-offs between manual and automatic instrumentation?

2. **Context Propagation**

   - What are the best practices for using OTel Context API in Hapi.js?
   - Any gotchas or common pitfalls to watch out for?

3. **Lifecycle Extensions**

   - Which extensions are essential vs optional?
   - How to avoid over-instrumenting your application?

4. **Child Spans**

   - When should you create child spans vs just adding attributes?
   - What are good naming conventions for child spans?

5. **Error Handling**

   - What are best practices for recording errors?
   - Should all errors be recorded or filtered?

6. **Performance**

   - What is the overhead of OpenTelemetry Context API?
   - What sampling strategies work best for high-traffic services?

7. **Backend-Specific Features**
   - Are there any backend-specific attributes you should add?
   - What are best practices for trace visualization?

## 🔀 Alternative Approaches

This example demonstrates the **Hybrid approach** - combining auto-instrumentation with manual child spans. However, there are other approaches you can take depending on your needs.

### Approach 1: Manual Span Creation

**What we're doing:**

- Disable Hapi auto-instrumentation in `src/tracing.js`
- Manually create root span in `onRequest` lifecycle extension
- Full control over span naming, attributes, and lifecycle
- Store span reference in `request.rootSpan` and OTel Context

**Configuration (`src/tracing.js`):**

```javascript
instrumentations: [
  getNodeAutoInstrumentations({
    '@opentelemetry/instrumentation-hapi': {
      enabled: false,  // ❌ Explicitly disable Hapi auto-instrumentation
    },
  }),
],
```

**Pros:**

- ✅ Complete control over span lifecycle
- ✅ Easy access to root span in all lifecycle extensions
- ✅ Custom span names per route
- ✅ Can choose exactly when to start/end spans
- ✅ Explicit about what's being traced

**Cons:**

- ❌ More code to write and maintain
- ❌ Need to handle span ending manually
- ❌ Risk of forgetting to end spans (memory leaks)
- ❌ Need to manage error cases manually

**Best for:**

- Complex applications with custom routing logic
- When you need fine-grained control over tracing
- When you want to capture the entire Hapi lifecycle
- Applications with specific naming or attribute requirements

---

### Approach 2: Hapi Auto-Instrumentation

**What you'd do:**

- Enable Hapi auto-instrumentation
- Let OpenTelemetry handle span creation automatically
- Use `getCurrentSpan()` to access and modify spans

**Configuration (`src/tracing.js`):**

```javascript
instrumentations: [
  getNodeAutoInstrumentations(),  // ✅ All auto-instrumentations enabled by default
],
```

**Simplified lifecycle extension:**

```javascript
async function onPreAuthExtension(request, h) {
  // No need to create span - it already exists!
  const span = getCurrentSpan()

  if (span) {
    span.setAttribute('client.ip', request.info.remoteAddress)
  }

  return h.continue
}
```

**No need for onRequest or onPreResponse:**

```javascript
// ❌ Remove these - auto-instrumentation handles it
// server.ext('onRequest', onRequestExtension);
// server.ext('onPreResponse', onPreResponseExtension);

// ✅ Just add attributes in the extensions you care about
server.ext('onPreAuth', onPreAuthExtension)
server.ext('onPostAuth', onPostAuthExtension)
```

**Pros:**

- ✅ Less code to write
- ✅ Standard span naming conventions
- ✅ Automatic span lifecycle management
- ✅ Spans automatically ended on errors
- ✅ Follows OpenTelemetry best practices

**Cons:**

- ❌ Less control over span naming
- ❌ Harder to access span in early lifecycle hooks
- ❌ Standard attributes may not match your needs
- ❌ Can't easily customize per-route span names

**Best for:**

- Simple applications with standard routing
- Quick proof-of-concepts
- Teams following strict OpenTelemetry standards
- When you want minimal maintenance overhead

---

### Approach 3: Hybrid (Auto + Manual Child Spans) - **CURRENT IMPLEMENTATION**

**What we're doing:**

- Use `getNodeAutoInstrumentations()` to enable all compatible instrumentations (including Hapi)
- Add custom attributes in lifecycle extensions
- Create manual child spans for specific operations (see `callExternalService()`)

**Configuration:**

```javascript
instrumentations: [
  getNodeAutoInstrumentations({
    // Only disable what you don't need
    '@opentelemetry/instrumentation-fs': {
      enabled: false,
    },
  }),
],
```

**Lifecycle extension adding custom attributes:**

```javascript
async function onPreAuthExtension(request, h) {
  addSpanAttribute('lifecycle.stage', 'onPreAuth')
  addSpanAttribute('client.ip', request.info.remoteAddress)
  return h.continue
}
```

**Route handler with child spans:**

```javascript
server.route({
  method: 'GET',
  path: '/dashboard',
  handler: async (request, h) => {
    // Auto-instrumentation creates the parent span

    // Add custom attributes
    addSpanAttributes({
      handler: 'dashboard',
      operation: 'load_dashboard'
    })

    // Create child spans for specific operations
    const [userData, analytics] = await Promise.all([
      callExternalService('user-service'),
      callExternalService('analytics-service')
    ])

    return { dashboard: 'loaded', user: userData, analytics }
  }
})
```

**Pros:**

- ✅ Automatic request/response tracing and lifecycle management
- ✅ Detailed tracing for critical operations
- ✅ Less boilerplate than full manual approach
- ✅ Standard naming for HTTP operations
- ✅ Custom attributes throughout request lifecycle

**Cons:**

- ❌ Still need to manage child spans manually
- ❌ Two different patterns in the codebase (auto + manual)

**Best for:**

- Applications with specific operations to trace deeply
- Teams wanting automatic HTTP tracing plus custom business logic tracing
- Production applications (recommended approach)

---

### Comparison Table

| Feature            | Manual       | Auto-Instrumentation | Hybrid (Current)                     |
| ------------------ | ------------ | -------------------- | ------------------------------------ |
| Code complexity    | High         | Low                  | Medium                               |
| Control over spans | Full         | Limited              | Good                                 |
| Span naming        | Custom       | Standard             | Standard (HTTP) + Custom (children)  |
| Lifecycle access   | All hooks    | Limited              | All hooks                            |
| Maintenance        | High         | Low                  | Medium                               |
| Error handling     | Manual       | Automatic            | Automatic (HTTP) + Manual (children) |
| Best for           | Complex apps | Simple apps          | Most production apps ✅              |

---

### Migration Between Approaches

**To switch from Hybrid (current) to Manual:**

1. **Disable Hapi instrumentation** in `src/tracing.js`:

```javascript
getNodeAutoInstrumentations({
  '@opentelemetry/instrumentation-hapi': {
    enabled: false
  }
})
```

2. **Add manual span creation** in `onRequest` extension
3. **Add manual span ending** in `onPreResponse` extension
4. **Handle errors manually** in `onPreResponse`

**To switch from Hybrid (current) to Auto-only:**

1. **Remove manual child span creation** (e.g., `callExternalService()`)
2. **Simplify to just adding attributes** in lifecycle extensions
3. **Remove unused imports** like `getTracer()`, `SpanKind`
4. **Optionally remove the `fs` disable** if you want all default instrumentations

---

### Choosing the Right Approach

Consider these factors when deciding which approach to use:

1. **Application Complexity**

   - Simple apps with standard routing → Auto-instrumentation
   - Complex apps with custom requirements → Manual or Hybrid

2. **Team Preferences**

   - Prefer minimal code → Auto-instrumentation
   - Need full control → Manual

3. **Tracing Requirements**

   - Standard HTTP tracing only → Auto-instrumentation
   - Custom span naming and attributes → Manual
   - Both standard + custom operations → Hybrid

4. **Maintenance Considerations**
   - Limited resources → Auto-instrumentation
   - Dedicated observability team → Manual or Hybrid

## 🎓 Worker Thread Tracing - Deep Dive

### Why Wrap Worker Spawning in a Span?

The `spawnWorker()` function creates a span in the **main thread** before spawning the worker. This design choice provides several benefits:

1. **Visibility of initialization overhead**: The gap between `spawn_worker.*` starting and `worker.*` appearing shows the real cost of worker thread initialization (50-100ms typically, mostly SDK initialization)

2. **Complete operation timeline**: The spawn span covers the entire lifecycle from worker creation to result receipt

3. **Error handling**: If worker spawning fails, the error is captured in the main thread span before the worker span ever exists

4. **Parallel execution visualization**: When spawning multiple workers, all spawn spans start at the same time, clearly showing parallelism

### Worker Thread Best Practices

1. **Always initialize OpenTelemetry in workers**: Workers need their own SDK instance to export spans

   ```javascript
   import sdk from './tracing.js' // Initialize at top of worker file
   ```

2. **Always flush before exiting**: Workers must flush spans before termination

   ```javascript
   span.end()
   await sdk.shutdown() // Don't skip this!
   parentPort.postMessage(result)
   ```

3. **Use W3C Trace Context format**: OpenTelemetry's default propagator works across all boundaries

   ```javascript
   const carrier = {}
   propagation.inject(context.active(), carrier)
   // carrier now contains: { traceparent: "00-..." }
   ```

4. **Create spans in both threads**: Main thread span captures full operation, worker span captures actual work

5. **Handle errors in both contexts**: Catch and record errors in both main thread and worker

### Performance Considerations

**Worker initialization is expensive**:

- First worker spawn: ~100-150ms (SDK initialization)
- Subsequent spawns: ~50-100ms (new SDK instance per worker)
- Consider worker pools for high-frequency operations

**Tracing overhead**:

- Main thread span creation: <1ms
- Context serialization: <1ms
- Worker span creation: <1ms (but happens after SDK init)
- Span export: Batched in background (minimal impact)

**When to use workers with tracing**:

- ✅ Long-running CPU-intensive tasks (>100ms)
- ✅ Operations that benefit from parallelism
- ✅ Tasks where you need detailed performance insights
- ❌ Very short tasks (<50ms) - initialization overhead dominates
- ❌ High-frequency operations without pooling

## 📚 Additional Resources

- [OpenTelemetry JavaScript Docs](https://opentelemetry.io/docs/instrumentation/js/)
- [OpenTelemetry Context API](https://opentelemetry.io/docs/instrumentation/js/api/context/)
- [OpenTelemetry Context Propagation](https://opentelemetry.io/docs/instrumentation/js/propagation/)
- [Hapi.js Lifecycle Extensions](https://hapi.dev/api/?v=21.3.10#request-lifecycle)
- [Honeycomb Tracing Guide](https://docs.honeycomb.io/get-started/tracing/)
- [OpenTelemetry Hapi Instrumentation](https://www.npmjs.com/package/@opentelemetry/instrumentation-hapi)
- [Node.js Worker Threads](https://nodejs.org/api/worker_threads.html)

## 🤝 Contributing

This is an example project for discussion. Feel free to modify and experiment!

## 📄 License

MIT

</details>
