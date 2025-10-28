// Worker for server-side background tasks
import { trace, context, propagation, SpanKind } from '@opentelemetry/api';
import { parentPort, workerData } from 'worker_threads';
import sdk from './tracing.js';

const tracer = trace.getTracer('background-worker');

// Extract parent context from carrier
const parentContext = propagation.extract(context.active(), workerData.carrier);

// Create a child span in the worker
const span = tracer.startSpan(`worker.${workerData.task}`, {
  kind: SpanKind.INTERNAL,
  attributes: {
    'worker.task': workerData.task,
    'worker.thread_id': workerData.threadId || 'unknown',
  }
}, parentContext);

// Execute work within the span context
context.with(trace.setSpan(context.active(), span), async () => {
  try {
    const spanContext = span.spanContext();
    span.addEvent('Worker started', { task: workerData.task });

    // Simulate different types of work based on task type
    let result;
    switch (workerData.task) {
      case 'heavy-computation':
        result = await performHeavyComputation(workerData.data);
        break;
      case 'data-processing':
        result = await processData(workerData.data);
        break;
      case 'report-generation':
        result = await generateReport(workerData.data);
        break;
      default:
        result = await performGenericWork(workerData.data);
    }

    span.addEvent('Worker completed', {
      result: result.summary,
      duration_ms: result.duration
    });
    span.setAttribute('worker.items_processed', result.itemsProcessed || 0);
    span.setAttribute('worker.success', true);

    // Store result to send after flush
    global.pendingMessage = {
      success: true,
      traceId: spanContext.traceId,
      spanId: spanContext.spanId,
      task: workerData.task,
      result: result
    };
  } catch (error) {
    span.recordException(error);
    span.setStatus({ code: 2, message: error.message });
    global.pendingMessage = {
      success: false,
      error: error.message,
      task: workerData.task
    };
  } finally {
    span.end();

    // Flush spans before worker terminates
    await sdk.shutdown();

    // Send message after flush
    if (global.pendingMessage) {
      parentPort.postMessage(global.pendingMessage);
    }
  }
});

// Simulate heavy computation
async function performHeavyComputation(data) {
  const items = data?.items || 1000;
  const start = Date.now();

  let sum = 0;
  for (let i = 0; i < items; i++) {
    sum += Math.sqrt(i) * Math.log(i + 1);
  }

  // Simulate async delay
  await new Promise(resolve => setTimeout(resolve, 50 + Math.random() * 100));

  return {
    summary: 'Heavy computation completed',
    itemsProcessed: items,
    result: sum,
    duration: Date.now() - start
  };
}

// Simulate data processing
async function processData(data) {
  const records = data?.records || 500;
  const start = Date.now();

  // Simulate processing records
  await new Promise(resolve => setTimeout(resolve, 80 + Math.random() * 120));

  return {
    summary: 'Data processing completed',
    itemsProcessed: records,
    recordsValid: Math.floor(records * 0.95),
    recordsInvalid: Math.floor(records * 0.05),
    duration: Date.now() - start
  };
}

// Simulate report generation
async function generateReport(data) {
  const pages = data?.pages || 10;
  const start = Date.now();

  // Simulate report generation
  await new Promise(resolve => setTimeout(resolve, 100 + Math.random() * 150));

  return {
    summary: 'Report generated',
    itemsProcessed: pages,
    pages: pages,
    format: 'PDF',
    size_kb: pages * 50,
    duration: Date.now() - start
  };
}

// Generic work
async function performGenericWork(data) {
  const start = Date.now();
  await new Promise(resolve => setTimeout(resolve, 50));

  return {
    summary: 'Generic work completed',
    itemsProcessed: 1,
    duration: Date.now() - start
  };
}
