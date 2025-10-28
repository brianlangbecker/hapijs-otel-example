// Worker thread for context propagation example
import { trace, context, propagation, SpanKind } from '@opentelemetry/api';
import { parentPort, workerData } from 'worker_threads';

// IMPORTANT: Initialize OpenTelemetry SDK in the worker
import sdk from '../src/tracing.js';

const tracer = trace.getTracer('worker-thread');

console.log('🔧 Worker thread started');
console.log('   Task:', workerData.task);
console.log('   Carrier:', workerData.carrier);

// Extract parent context from carrier
const parentContext = propagation.extract(context.active(), workerData.carrier);

console.log('   ✅ Context extracted');

// Create a child span in the worker using the extracted parent context
const span = tracer.startSpan('worker-operation', {
  kind: SpanKind.INTERNAL,
  attributes: {
    'worker.task': workerData.task,
    'worker.data.items': workerData.data?.items
  }
}, parentContext);

// Execute work within the span context
context.with(trace.setSpan(context.active(), span), async () => {
  try {
    const spanContext = span.spanContext();

    console.log('   ✅ Created child span in worker');
    console.log('   Worker Trace ID:', spanContext.traceId);
    console.log('   Worker Span ID:', spanContext.spanId);

    // Simulate some work
    span.setAttribute('worker.processing', true);
    span.addEvent('Processing started');

    // Do the actual work
    const result = performWork(workerData);

    span.addEvent('Processing completed', { result: result.itemsProcessed });
    span.setAttribute('worker.items_processed', result.itemsProcessed);

    // Send result back to main thread
    const message = {
      success: true,
      traceId: spanContext.traceId,
      spanId: spanContext.spanId,
      parentSpanId: workerData.carrier.traceparent?.split('-')[2],
      result: result
    };

    // Don't send message until after we prepare to flush
    // Store it for later
    global.pendingMessage = message;
  } catch (error) {
    span.recordException(error);
    span.setStatus({ code: 2, message: error.message });
    global.pendingMessage = {
      success: false,
      error: error.message
    };
  } finally {
    span.end();
    console.log('   ✅ Worker span ended');

    // Flush spans before worker terminates
    await sdk.shutdown();
    console.log('   📤 Worker spans flushed');

    // NOW send the message after spans are flushed
    if (global.pendingMessage) {
      parentPort.postMessage(global.pendingMessage);
    }
  }
});

function performWork(data) {
  // Simulate heavy computation
  const items = data.data?.items || 100;
  let sum = 0;
  for (let i = 0; i < items; i++) {
    sum += i;
  }
  return { itemsProcessed: items, sum };
}
