// Example: Propagating OpenTelemetry context to Worker Threads
// This demonstrates how to maintain trace context across worker threads

import { Worker } from 'worker_threads';
import { trace, context, propagation, SpanKind } from '@opentelemetry/api';
import sdk from '../src/tracing.js';

const tracer = trace.getTracer('worker-example');

async function processWithWorker() {
  console.log('\n🧪 Testing OpenTelemetry Context Propagation to Worker Threads\n');

  // Create a root span in the main thread
  const rootSpan = tracer.startSpan('main-thread-operation', {
    kind: SpanKind.INTERNAL,
  });

  return context.with(trace.setSpan(context.active(), rootSpan), async () => {
    try {
      const spanContext = rootSpan.spanContext();

      console.log('📍 Main thread:');
      console.log('   Trace ID:', spanContext.traceId);
      console.log('   Span ID:', spanContext.spanId);

      // Extract context to carrier (W3C Trace Context format)
      const carrier = {};
      propagation.inject(context.active(), carrier);

      console.log('\n📦 Context carrier:');
      console.log('  ', JSON.stringify(carrier, null, 2));

      // Create worker and pass context
      const result = await new Promise((resolve, reject) => {
        const worker = new Worker('./examples/worker-example-thread.js', {
          workerData: {
            carrier,
            task: 'heavy-computation',
            data: { items: 1000 }
          }
        });

        worker.on('message', (msg) => {
          console.log('\n📬 Message from worker:');
          console.log('   Success:', msg.success);
          console.log('   Worker Trace ID:', msg.traceId);
          console.log('   Worker Span ID:', msg.spanId);

          if (msg.success) {
            console.log('\n🔍 Verification:');
            console.log('   Main Trace ID:  ', spanContext.traceId);
            console.log('   Worker Trace ID:', msg.traceId);
            console.log('   ✅ Match:', msg.traceId === spanContext.traceId);
          }

          worker.terminate();
          resolve(msg);
        });

        worker.on('error', reject);
        worker.on('exit', (code) => {
          if (code !== 0) {
            reject(new Error(`Worker stopped with exit code ${code}`));
          }
        });
      });

      rootSpan.setAttribute('worker.result', result.success);
      rootSpan.setAttribute('worker.completed', true);

      return result;
    } catch (error) {
      rootSpan.recordException(error);
      rootSpan.setStatus({ code: 2, message: error.message });
      throw error;
    } finally {
      rootSpan.end();
    }
  });
}

// Run the example
processWithWorker()
  .then(async (result) => {
    console.log('\n🎉 Worker context propagation test complete!');
    console.log('Result:', result.success ? '✅ SUCCESS' : '❌ FAILED');

    // Shutdown SDK to flush all spans before exit
    console.log('📤 Flushing spans to Honeycomb...');
    await sdk.shutdown();
    console.log('✅ Spans sent successfully');

    process.exit(result.success ? 0 : 1);
  })
  .catch(async (err) => {
    console.error('\n❌ Test failed:', err);
    await sdk.shutdown();
    process.exit(1);
  });
