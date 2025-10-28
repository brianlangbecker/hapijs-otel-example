# Hapi.js + OpenTelemetry Example

A **production-ready** REST API built with Hapi.js that demonstrates comprehensive OpenTelemetry instrumentation patterns with **automatic memory management**. The application includes eight routes to showcase different tracing scenarios, root span attribute manipulation, and built-in monitoring.

**✅ Production Ready**: Includes automatic memory cleanup via SpanProcessor - no memory leaks!

This example demonstrates the **Hybrid approach** to OpenTelemetry instrumentation, including:

- ✅ Automatic HTTP request/response tracing via Hapi auto-instrumentation
- ✅ Span attribute modification throughout the request lifecycle
- ✅ Access to span context via OpenTelemetry's Context API (no need to pass it around)
- ✅ Manual child span creation for external service calls and business operations
- ✅ **Pushing attributes from nested child spans UP to the root span**
- ✅ Error handling and recording
- ✅ Events and custom attributes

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
const rootSpan = getRootSpan();
if (rootSpan) {
  rootSpan.setAttributes({
    'my.custom.attribute': 'value from child span'
  });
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
  const rootSpan = trace.getSpan(context.active());

  if (rootSpan) {
    const clientIp = request.info.remoteAddress;
    rootSpan.setAttributes({
      'client.ip': clientIp,
      'preauth.executed': true,
    });
  }
  // ... create child span for this lifecycle stage
}
```

This makes the `client.ip` attribute queryable at the trace level in your observability backend.

### 4. Manual Child Spans for Business Operations

Create additional child spans for specific operations like external service calls, database queries, or complex business logic (see `callExternalService()` in `src/server.js`).

**Advanced: Pushing Attributes to Root from Deeply Nested Child Spans**

The `callExternalService()` function demonstrates the "hard way" - accessing and modifying the root span from WITHIN a deeply nested child span context (`src/server.js:209-253`):

```javascript
async function callExternalService(serviceName) {
  // Create child span for the external service call
  const span = tracer.startSpan(`call_external_service.${serviceName}`, {
    kind: SpanKind.CLIENT,
  }, context.active());

  return context.with(trace.setSpan(context.active(), span), async () => {
    try {
      span.setAttribute('service.name', serviceName);

      // NOW, from WITHIN the child span context, get the root span
      const rootSpan = getRootSpan();

      if (rootSpan) {
        // Push attributes UP to the root span
        rootSpan.setAttributes({
          [`external.service.${serviceName}.called`]: true,
          'external.services.called': updatedServices,
          'external.call.count': count + 1,
        });
      }

      // ... rest of implementation
    } finally {
      span.end();
    }
  });
}
```

This allows you to:
- Track which external services were called at the trace level
- Query for all traces that called a specific service
- Aggregate metrics by service dependencies
- See service call counts without having to traverse the entire span tree

## 🚀 Quick Start

### Prerequisites

- Docker installed
- Honeycomb API key (set in your environment as `HONEYCOMB_API_KEY`)

### Run

```bash
# Build the image
docker build -t hapijs-otel-example .

# Run with your Honeycomb API key from environment
docker run -d \
  --name hapijs-otel \
  -p 3000:3000 \
  -e HONEYCOMB_API_KEY \
  hapijs-otel-example

# View logs
docker logs -f hapijs-otel
```

**Configuration**:
- **API Key**: From `$HONEYCOMB_API_KEY` environment variable
- **Service Name**: `hapijs-otel-example` (automatically used in Honeycomb)
- **Service Version**: `2.0.0`
- **Port**: `3000`

Traces automatically appear in Honeycomb under service `hapijs-otel-example`.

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

### 3. Dashboard Route (`GET /dashboard`)
Shows child span creation for external service calls and pushing attributes to the root span.

```bash
curl http://localhost:3000/dashboard
```

**Creates multiple child spans:**
- Parent span with `operation`: "load_dashboard"
- Child span: `call_external_service.user-service`
- Child span: `call_external_service.analytics-service`
- Child span: `call_external_service.notification-service`

**Root span attributes (pushed from child spans):**
- `external.service.user-service.called`: `true`
- `external.service.analytics-service.called`: `true`
- `external.service.notification-service.called`: `true`
- `external.services.called`: `"user-service,analytics-service,notification-service"`
- `external.call.count`: `3`

These attributes are set from WITHIN the child span context, demonstrating how to push data up to the root for trace-level queries.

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
- Nested functions access spans via `getCurrentSpan()` or `getRootSpan()`

## 💡 Best Practices Demonstrated

### 1. **Automatic HTTP Tracing**
Use `getNodeAutoInstrumentations()` to automatically enable all compatible instrumentations, including Hapi.

```javascript
instrumentations: [
  getNodeAutoInstrumentations({
    // Only disable what you don't want
    '@opentelemetry/instrumentation-fs': {
      enabled: false,
    },
  }),
]
```

### 2. **OpenTelemetry Context API**
Access spans from anywhere without parameter passing:

```javascript
import { addSpanAttribute } from './span-context.js';

function anyFunction() {
  // This works because the span is active in OTel's context
  addSpanAttribute('my.attribute', 'value');
}
```

### 3. **Lifecycle-Based Attributes**
Add different attributes at different lifecycle stages:

```javascript
server.ext('onPreAuth', async (request, h) => {
  addSpanAttribute('client.ip', request.info.remoteAddress);
  return h.continue;
});

server.ext('onPostAuth', async (request, h) => {
  if (request.auth?.credentials) {
    addSpanAttributes({
      'user.id': request.auth.credentials.id,
      'user.authenticated': true
    });
  }
  return h.continue;
});
```

### 4. **Manual Child Spans for Business Operations**
Create child spans for specific operations like API calls, database queries, or complex business logic:

```javascript
const span = tracer.startSpan('call_external_service', {
  kind: SpanKind.CLIENT
}, context.active());

try {
  const result = await fetchData();
  span.setStatus({ code: SpanStatusCode.OK });
  return result;
} finally {
  span.end();
}
```

### 5. **Error Handling**
Always record errors on spans:

```javascript
try {
  await riskyOperation();
} catch (error) {
  recordSpanError(error);
  throw error;
}
```

### 6. **Automatic Span Lifecycle Management**
With auto-instrumentation, spans are automatically ended when the response is sent. No need to manually call `span.end()` for HTTP request spans.

### 7. **Automatic Memory Management**
Use OpenTelemetry's SpanProcessor to automatically clean up root span references:

```javascript
// src/tracing.js
import { RootSpanCleanupProcessor } from './span-context.js';

const sdk = new NodeSDK({
  spanProcessors: [
    new RootSpanCleanupProcessor(),      // ✅ Automatic cleanup
    new BatchSpanProcessor(exporter),    // ✅ Export telemetry
  ],
});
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
const rootSpan = trace.getSpan(context.active());
if (rootSpan) {
  setRootSpan(rootSpan);  // Stores by trace ID
}

// Step 2: Access root span from deeply nested child span (src/server.js:222)
async function callExternalService(serviceName) {
  const span = tracer.startSpan(`call_external_service.${serviceName}`, {
    kind: SpanKind.CLIENT,
  }, context.active());

  return context.with(trace.setSpan(context.active(), span), async () => {
    // From WITHIN child span context, get the root
    const rootSpan = getRootSpan();

    if (rootSpan) {
      rootSpan.setAttributes({
        [`external.service.${serviceName}.called`]: true,
      });
    }

    // ... rest of implementation
    span.end();
  });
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
  const span = getCurrentSpan();

  if (span) {
    span.setAttribute('client.ip', request.info.remoteAddress);
  }

  return h.continue;
}
```

**No need for onRequest or onPreResponse:**
```javascript
// ❌ Remove these - auto-instrumentation handles it
// server.ext('onRequest', onRequestExtension);
// server.ext('onPreResponse', onPreResponseExtension);

// ✅ Just add attributes in the extensions you care about
server.ext('onPreAuth', onPreAuthExtension);
server.ext('onPostAuth', onPostAuthExtension);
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
  addSpanAttribute('lifecycle.stage', 'onPreAuth');
  addSpanAttribute('client.ip', request.info.remoteAddress);
  return h.continue;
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
      'handler': 'dashboard',
      'operation': 'load_dashboard'
    });

    // Create child spans for specific operations
    const [userData, analytics] = await Promise.all([
      callExternalService('user-service'),
      callExternalService('analytics-service'),
    ]);

    return { dashboard: 'loaded', user: userData, analytics };
  }
});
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

| Feature | Manual | Auto-Instrumentation | Hybrid (Current) |
|---------|-----------------|---------------------|---------|
| Code complexity | High | Low | Medium |
| Control over spans | Full | Limited | Good |
| Span naming | Custom | Standard | Standard (HTTP) + Custom (children) |
| Lifecycle access | All hooks | Limited | All hooks |
| Maintenance | High | Low | Medium |
| Error handling | Manual | Automatic | Automatic (HTTP) + Manual (children) |
| Best for | Complex apps | Simple apps | Most production apps ✅ |

---

### Migration Between Approaches

**To switch from Hybrid (current) to Manual:**

1. **Disable Hapi instrumentation** in `src/tracing.js`:
```javascript
getNodeAutoInstrumentations({
  '@opentelemetry/instrumentation-hapi': {
    enabled: false,
  },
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

## 📚 Additional Resources

- [OpenTelemetry JavaScript Docs](https://opentelemetry.io/docs/instrumentation/js/)
- [OpenTelemetry Context API](https://opentelemetry.io/docs/instrumentation/js/api/context/)
- [Hapi.js Lifecycle Extensions](https://hapi.dev/api/?v=21.3.10#request-lifecycle)
- [Honeycomb Tracing Guide](https://docs.honeycomb.io/get-started/tracing/)
- [OpenTelemetry Hapi Instrumentation](https://www.npmjs.com/package/@opentelemetry/instrumentation-hapi)

## 🤝 Contributing

This is an example project for discussion. Feel free to modify and experiment!

## 📄 License

MIT
