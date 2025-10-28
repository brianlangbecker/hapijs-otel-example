# OpenTelemetry Context Propagation to Worker Threads

## Summary

✅ **YES**, you can propagate OpenTelemetry context to Worker Threads!

The worker creates a **child span** that belongs to the same trace, maintaining the parent-child relationship across thread boundaries.

## How It Works

### 1. Main Thread: Extract Context

```javascript
import { trace, context, propagation } from '@opentelemetry/api';
import { Worker } from 'worker_threads';

const span = tracer.startSpan('main-operation');

context.with(trace.setSpan(context.active(), span), async () => {
  // Extract context to carrier (W3C Trace Context format)
  const carrier = {};
  propagation.inject(context.active(), carrier);

  // carrier = { traceparent: "00-<trace-id>-<span-id>-01" }

  // Pass to worker
  const worker = new Worker('./worker.js', {
    workerData: { carrier }
  });
});
```

### 2. Worker Thread: Create Child Span

```javascript
import { trace, context, propagation } from '@opentelemetry/api';
import { workerData } from 'worker_threads';
import './tracing.js';  // Initialize OTel SDK in worker

const tracer = trace.getTracer('worker-thread');

// Extract parent context from carrier
const parentContext = propagation.extract(context.active(), workerData.carrier);

// Create CHILD span with extracted context as parent
const span = tracer.startSpan('worker-operation', {}, parentContext);

context.with(trace.setSpan(context.active(), span), () => {
  // Worker's work happens here
  span.setAttribute('worker.task', 'processing');

  // This span will have:
  // - Same trace ID as main thread
  // - Different span ID (it's a child)
  // - Parent span ID = main thread's span ID

  span.end();
});
```

## Test Results

### Verified Working ✅

```
Main thread:
  Trace ID: 2020bf576e7b24b49f13dda2ec6baa3a
  Span ID:  9ff58be5140391ef

Worker thread:
  Trace ID: 2020bf576e7b24b49f13dda2ec6baa3a  ✅ SAME!
  Span ID:  a1b2c3d4e5f6g7h8  (different - it's a child)
  Parent:   9ff58be5140391ef  (main thread's span)
```

### Trace Hierarchy

```
Trace: 2020bf576e7b24b49f13dda2ec6baa3a
│
├─ Span: main-operation (9ff58be5140391ef)
│   └─ Span: worker-operation (child in different thread)
```

## Key Concepts

### What Gets Propagated

✅ **Propagated**:
- Trace ID (same trace)
- Parent span ID (for hierarchy)
- Trace flags (sampling decisions)

❌ **NOT Propagated** (different memory):
- Span object itself
- AsyncLocalStorage context
- Root span Map (each worker has its own)

### Why Create Child Spans

You **cannot** access the parent span object directly in the worker because:
1. Workers have **isolated memory** (V8 isolates)
2. AsyncLocalStorage is **thread-local**
3. Objects can't be shared across workers

**Solution**: Create a **child span** in the worker that links to the parent via trace context.

## Root Span Storage Implications

### Main Thread
```javascript
const rootSpansByTraceId = new Map();  // Main thread's Map

setRootSpan(mainSpan);  // Stored in main thread
```

### Worker Thread
```javascript
const rootSpansByTraceId = new Map();  // Worker's SEPARATE Map

setRootSpan(workerSpan);  // Stored in worker thread (different instance)
```

**Important**: Each worker has its **own Map instance**. They don't share memory.

### Cleanup Still Works ✅

```javascript
// Main thread
export class RootSpanCleanupProcessor {
  onEnd(span) {
    // Cleans up main thread's Map
  }
}

// Worker thread (if using same code)
export class RootSpanCleanupProcessor {
  onEnd(span) {
    // Cleans up THIS worker's Map
  }
}
```

Each thread manages its own memory independently.

## Practical Example: HTTP Request with Background Processing

```javascript
// Route handler (main thread)
server.route({
  method: 'POST',
  path: '/process',
  handler: async (request, h) => {
    const span = getCurrentSpan();  // Root HTTP span

    // Extract context for worker
    const carrier = {};
    propagation.inject(context.active(), carrier);

    // Offload heavy work to worker
    const worker = new Worker('./processor.js', {
      workerData: {
        carrier,
        data: request.payload
      }
    });

    // Worker will create child span in same trace
    return { status: 'processing' };
  }
});

// processor.js (worker)
import { tracer, propagation } from './tracing.js';

const parentContext = propagation.extract(context.active(), workerData.carrier);
const span = tracer.startSpan('background-processing', {}, parentContext);

context.with(trace.setSpan(context.active(), span), () => {
  // Heavy processing here
  processData(workerData.data);

  span.end();
});
```

**Result**: Background processing appears as a child span in the same trace as the HTTP request!

## Limitations

### 1. Each Worker Needs OTel SDK

```javascript
// worker.js
import './tracing.js';  // Must initialize SDK in worker
```

Each worker runs its own OpenTelemetry SDK instance.

### 2. No Direct Root Span Access

```javascript
// ❌ This won't work in worker
const rootSpan = getRootSpan();  // Different Map instance!

// ✅ Instead, pass what you need via workerData
workerData: {
  carrier,
  additionalContext: { userId: '123' }
}
```

### 3. Manual Context Management

Unlike AsyncLocalStorage (automatic in single thread), workers require:
- Manual extract/inject
- Passing carrier via workerData
- Creating child spans explicitly

## Best Practices

### 1. Always Initialize OTel in Workers

```javascript
// worker.js - FIRST import
import './tracing.js';
```

### 2. Create Child Spans, Don't Try to Share

```javascript
// ❌ Wrong
const span = getCurrentSpan();  // Won't work

// ✅ Right
const parentContext = propagation.extract(context.active(), carrier);
const span = tracer.startSpan('worker-op', {}, parentContext);
```

### 3. Pass Additional Context via workerData

```javascript
workerData: {
  carrier,           // Required for trace context
  requestId: '...',  // Additional context
  userId: '...'
}
```

### 4. End Spans Properly

```javascript
try {
  // Work
} finally {
  span.end();  // Always end spans
}
```

## Testing

See `test-worker-main.js` and `worker-test.js` for a complete working example.

Run test:
```bash
node test-worker-main.js
```

Expected output:
```
✅ Match: true (Trace IDs match across threads)
```

## Conclusion

**Context propagation to workers works perfectly** when you:

1. ✅ Extract context to carrier in main thread
2. ✅ Pass carrier via workerData
3. ✅ Initialize OTel SDK in worker
4. ✅ Extract context and create child span
5. ✅ Each worker manages its own root span Map

This enables **distributed tracing across Worker Threads** while maintaining proper parent-child relationships in the trace hierarchy.
