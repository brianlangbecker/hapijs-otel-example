// IMPORTANT: Import tracing FIRST before any other modules
import './tracing.js';

import Hapi from '@hapi/hapi';
import { Worker } from 'worker_threads';
import { trace, context, propagation, SpanStatusCode, SpanKind } from '@opentelemetry/api';
import {
  runWithSpan,
  addSpanAttributes,
  addSpanAttribute,
  addSpanEvent,
  recordSpanError,
  getCurrentSpan,
  getTracer,
  setRootSpan,
  getRootSpan,
  getRootSpanStats,
  cleanupStaleRootSpans,
} from './span-context.js';

const tracer = getTracer();

/**
 * Hapi lifecycle extension: onRequest
 * Create a child span for this lifecycle stage
 * AND add attributes to the root span
 * Store the root span for access from deep child spans
 */
async function onRequestExtension(request, h) {
  // Get the root span created by Hapi auto-instrumentation
  const rootSpan = trace.getSpan(context.active());

  // Store the root span globally (indexed by trace ID)
  // This allows any child span to retrieve it later
  if (rootSpan) {
    setRootSpan(rootSpan);

    // Add custom attributes to the root span
    rootSpan.setAttributes({
      'app.request.id': request.info.id,
      'app.request.path': request.path,
      'app.request.method': request.method.toUpperCase(),
    });
  }

  // Also create a child span for the onRequest lifecycle stage
  const span = tracer.startSpan('hapi.lifecycle.onRequest', {
    kind: SpanKind.INTERNAL,
  }, context.active());

  console.log(`🚀 Request started: ${request.method.toUpperCase()} ${request.path}`);

  try {
    span.setAttribute('request.id', request.info.id);
    return h.continue;
  } finally {
    span.end();
  }
}

/**
 * Hapi lifecycle extension: onPreAuth
 * Runs before authentication
 * Demonstrates pushing custom attributes UP to the root span
 */
async function onPreAuthExtension(request, h) {
  // Get the root span first (before creating child span)
  const rootSpan = trace.getSpan(context.active());

  // Push custom attributes to the root span
  if (rootSpan) {
    const clientIp = request.info.remoteAddress;
    rootSpan.setAttributes({
      'client.ip': clientIp,
      'preauth.executed': true,
    });
  }

  // Create child span for this lifecycle stage
  const span = tracer.startSpan('hapi.lifecycle.onPreAuth', {
    kind: SpanKind.INTERNAL,
  }, context.active());

  try {
    // Add attributes to child span as well for visibility
    span.setAttributes({
      'app.request.path': request.path,
      'app.request.method': request.method.toUpperCase(),
    });

    const clientIp = request.info.remoteAddress;
    span.setAttribute('client.ip', clientIp);

    return h.continue;
  } finally {
    span.end();
  }
}

/**
 * Hapi lifecycle extension: onPostAuth
 * Runs after authentication
 */
async function onPostAuthExtension(request, h) {
  const span = tracer.startSpan('hapi.lifecycle.onPostAuth', {
    kind: SpanKind.INTERNAL,
  }, context.active());

  try {
    // Example: Add user information after authentication
    if (request.auth?.credentials) {
      span.setAttributes({
        'user.id': request.auth.credentials.id,
        'user.name': request.auth.credentials.name,
        'user.authenticated': true,
      });
    }

    return h.continue;
  } finally {
    span.end();
  }
}

/**
 * Hapi lifecycle extension: onPreHandler
 * Runs before the route handler
 */
async function onPreHandlerExtension(request, h) {
  const span = tracer.startSpan('hapi.lifecycle.onPreHandler', {
    kind: SpanKind.INTERNAL,
  }, context.active());

  try {
    // Example: Add query parameters as attributes
    if (Object.keys(request.query).length > 0) {
      const queryAttrs = {};
      for (const [key, value] of Object.entries(request.query)) {
        queryAttrs[`http.query.${key}`] = value;
      }
      span.setAttributes(queryAttrs);
    }

    return h.continue;
  } finally {
    span.end();
  }
}

/**
 * Hapi lifecycle extension: onPostHandler
 * Runs after the route handler
 */
async function onPostHandlerExtension(request, h) {
  const span = tracer.startSpan('hapi.lifecycle.onPostHandler', {
    kind: SpanKind.INTERNAL,
  }, context.active());

  try {
    // Add response attributes
    if (h.response) {
      span.setAttributes({
        'http.response.status_code': h.response.statusCode || 200,
        'http.response.content_type': h.response.headers?.['content-type'] || 'unknown',
      });
    }

    return h.continue;
  } finally {
    span.end();
  }
}

/**
 * Hapi lifecycle extension: onPreResponse
 * Last extension before sending response
 */
async function onPreResponseExtension(request, h) {
  const span = tracer.startSpan('hapi.lifecycle.onPreResponse', {
    kind: SpanKind.INTERNAL,
  }, context.active());

  try {
    // Add final timing information
    const duration = Date.now() - request.info.received;
    span.setAttribute('http.request.duration_ms', duration);

    console.log(`✅ Request completed: ${request.method.toUpperCase()} ${request.path} - ${duration}ms`);

    return h.continue;
  } finally {
    span.end();
  }
}

/**
 * Helper function to simulate async work
 */
async function simulateAsyncWork(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Helper function to spawn a worker thread with OpenTelemetry context propagation
 * Demonstrates how trace context flows from main thread to worker threads
 * Creates a span in the main thread to capture worker spawn + initialization overhead
 */
async function spawnWorker(task, data) {
  // Create a span in the MAIN thread for the entire worker operation
  // This will show the full timeline including initialization overhead
  const span = tracer.startSpan(`spawn_worker.${task}`, {
    kind: SpanKind.INTERNAL,
    attributes: {
      'worker.task': task,
      'worker.type': 'worker_thread',
    }
  }, context.active());

  return context.with(trace.setSpan(context.active(), span), async () => {
    try {
      // Extract current context to carrier for propagation
      const carrier = {};
      propagation.inject(context.active(), carrier);

      span.addEvent('Worker thread spawning', { task });

      const result = await new Promise((resolve, reject) => {
        const worker = new Worker('./src/worker.js', {
          workerData: {
            carrier,
            task,
            data,
            threadId: `worker-${Date.now()}`
          }
        });

        worker.on('message', (msg) => {
          worker.terminate();
          if (msg.success) {
            span.addEvent('Worker completed successfully', { 
              task, 
              itemsProcessed: msg.result?.itemsProcessed 
            });
            resolve(msg.result);
          } else {
            reject(new Error(msg.error));
          }
        });

        worker.on('error', (err) => {
          span.recordException(err);
          reject(err);
        });

        worker.on('exit', (code) => {
          if (code !== 0) {
            const error = new Error(`Worker stopped with exit code ${code}`);
            span.recordException(error);
            reject(error);
          }
        });
      });

      span.setAttribute('worker.success', true);
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (error) {
      span.recordException(error);
      span.setStatus({ code: SpanStatusCode.ERROR, message: error.message });
      throw error;
    } finally {
      span.end();
    }
  });
}

/**
 * Helper function to call external service (simulated)
 * Demonstrates creating child spans AND pushing attributes to root span
 * from WITHIN the child span context - this is the hard way!
 */
async function callExternalService(serviceName) {
  // Create child span for the external service call
  const span = tracer.startSpan(`call_external_service.${serviceName}`, {
    kind: SpanKind.CLIENT,
  }, context.active());

  return context.with(trace.setSpan(context.active(), span), async () => {
    try {
      span.setAttribute('service.name', serviceName);
      span.setAttribute('external.call', true);

      // NOW, from WITHIN the child span context, get the root span
      // This uses the context key we stored in onRequest
      const rootSpan = getRootSpan();

      if (rootSpan) {
        console.log(`📡 Pushing ${serviceName} attributes to root span from child span context`);

        // Track which external services were called on the root span
        const existingServices = rootSpan.attributes['external.services.called'] || '';
        const updatedServices = existingServices
          ? `${existingServices},${serviceName}`
          : serviceName;

        rootSpan.setAttributes({
          [`external.service.${serviceName}.called`]: true,
          'external.services.called': updatedServices,
          'external.call.count': (rootSpan.attributes['external.call.count'] || 0) + 1,
        });
      }

      // Simulate API call
      await simulateAsyncWork(50 + Math.random() * 100);

      span.setStatus({ code: SpanStatusCode.OK });
      return { success: true, data: `Data from ${serviceName}` };
    } catch (error) {
      span.recordException(error);
      span.setStatus({ code: SpanStatusCode.ERROR, message: error.message });
      throw error;
    } finally {
      span.end();
    }
  });
}

const init = async () => {
  const server = Hapi.server({
    port: process.env.PORT || 3000,
    host: process.env.HOST || 'localhost',
  });

  // Register lifecycle extensions in order
  server.ext('onRequest', onRequestExtension);
  server.ext('onPreAuth', onPreAuthExtension);
  server.ext('onPostAuth', onPostAuthExtension);
  server.ext('onPreHandler', onPreHandlerExtension);
  server.ext('onPostHandler', onPostHandlerExtension);
  server.ext('onPreResponse', onPreResponseExtension);

  // Route 1: Simple route with attribute modification
  server.route({
    method: 'GET',
    path: '/',
    handler: async (request, h) => {
      // Access span directly from AsyncLocalStorage
      addSpanAttribute('handler', 'home');
      addSpanEvent('Handling home route');

      return {
        message: 'Hello from Hapi + OpenTelemetry!',
        timestamp: new Date().toISOString(),
      };
    },
  });

  // Route 2: Route with query parameters and custom attributes
  server.route({
    method: 'GET',
    path: '/user/{id}',
    handler: async (request, h) => {
      const userId = request.params.id;

      // Add custom attributes anywhere in the handler
      addSpanAttributes({
        'handler': 'user',
        'user.id': userId,
        'operation': 'fetch_user',
      });

      addSpanEvent('Fetching user data', { userId });

      // Simulate database call
      await simulateAsyncWork(50);

      addSpanAttribute('db.query.executed', true);

      return {
        id: userId,
        name: `User ${userId}`,
        email: `user${userId}@example.com`,
      };
    },
  });

  // Route 3: Comprehensive dashboard with external services AND worker threads
  server.route({
    method: 'GET',
    path: '/dashboard',
    handler: async (request, h) => {
      addSpanAttributes({
        'handler': 'dashboard',
        'operation': 'load_dashboard',
        'demo.feature': 'comprehensive_tracing',
      });

      addSpanEvent('Loading dashboard data');

      // Run BOTH external service calls AND worker threads in parallel
      addSpanEvent('Starting all operations concurrently');

      const [
        [userData, analytics, notifications],
        workerResults
      ] = await Promise.all([
        // PART 1: External service calls (creates child spans)
        Promise.all([
          callExternalService('user-service'),
          callExternalService('analytics-service'),
          callExternalService('notification-service'),
        ]),
        // PART 2: Worker thread operations (runs in parallel with external calls)
        Promise.all([
          spawnWorker('heavy-computation', { items: 1000 }),
          spawnWorker('data-processing', { records: 500 }),
          spawnWorker('report-generation', { pages: 10 }),
        ])
      ]);

      addSpanAttribute('external.services.called', 3);
      addSpanAttribute('worker.threads.spawned', 3);
      addSpanEvent('All operations completed');

      // Add summary attributes to root span
      const rootSpan = getRootSpan();
      if (rootSpan) {
        rootSpan.setAttributes({
          'dashboard.external_calls': 3,
          'dashboard.worker_tasks': 3,
          'dashboard.total_operations': 6,
          'dashboard.comprehensive_demo': true,
        });
      }

      return {
        dashboard: 'loaded',
        timestamp: new Date().toISOString(),

        // External service results
        externalServices: {
          user: userData,
          analytics: analytics,
          notifications: notifications,
        },

        // Worker thread results
        backgroundTasks: {
          computation: workerResults[0],
          dataProcessing: workerResults[1],
          reportGeneration: workerResults[2],
        },

        // Tracing metadata
        tracing: {
          rootSpanId: rootSpan?.spanContext().spanId,
          traceId: rootSpan?.spanContext().traceId,
          operationsCompleted: 6,
          features: [
            'child_spans',
            'external_service_calls',
            'worker_thread_propagation',
            'root_span_attribute_modification',
            'automatic_cleanup'
          ]
        }
      };
    },
  });

  // Route 4: Route with error handling
  server.route({
    method: 'GET',
    path: '/error',
    handler: async (request, h) => {
      addSpanAttribute('handler', 'error');

      try {
        addSpanEvent('About to throw error');
        throw new Error('Intentional error for demonstration');
      } catch (error) {
        // Record error on the current span
        recordSpanError(error);
        throw error; // Re-throw so Hapi handles it
      }
    },
  });

  // Route 5: Route demonstrating accessing span from nested functions
  server.route({
    method: 'POST',
    path: '/process',
    handler: async (request, h) => {
      addSpanAttributes({
        'handler': 'process',
        'operation': 'complex_processing',
      });

      // Call nested functions that also modify the span
      await processStep1();
      await processStep2();
      await processStep3();

      return { status: 'processed' };
    },
  });

  // Route 6: Stats endpoint to check root span storage
  server.route({
    method: 'GET',
    path: '/stats',
    handler: (request, h) => {
      const stats = getRootSpanStats();

      return {
        message: 'Root span storage statistics',
        stats,
        explanation: {
          currentSize: 'Number of root spans currently stored in memory',
          added: 'Total spans added since server started',
          removed: 'Total spans removed (cleaned up) since server started',
          entries: 'Details of currently stored spans',
        }
      };
    },
  });

  // Route 7: Manual cleanup endpoint (for testing)
  server.route({
    method: 'POST',
    path: '/cleanup',
    handler: (request, h) => {
      const maxAge = request.query.maxAge || 60000; // Default 1 minute
      const removed = cleanupStaleRootSpans(maxAge);

      return {
        message: 'Manual cleanup triggered',
        removed,
        maxAge,
      };
    },
  });

  // Route 8: Health check (minimal tracing)
  server.route({
    method: 'GET',
    path: '/health',
    handler: (request, h) => {
      addSpanAttribute('handler', 'health');
      return { status: 'healthy', timestamp: Date.now() };
    },
  });

  await server.start();
  console.log(`🎉 Server running on ${server.info.uri}`);
  console.log('');
  console.log('📝 Available endpoints:');
  console.log('   GET  /              - Simple route with basic tracing');
  console.log('   GET  /user/{id}     - Route with custom attributes');
  console.log('   GET  /dashboard     - 🌟 COMPREHENSIVE DEMO (external services + workers)');
  console.log('   GET  /error         - Error handling demonstration');
  console.log('   POST /process       - Multi-step processing');
  console.log('   GET  /stats         - View root span storage statistics');
  console.log('   POST /cleanup       - Manual cleanup trigger (query: maxAge)');
  console.log('   GET  /health        - Health check');
  console.log('');
  console.log('🌟 COMPREHENSIVE DEMO - /dashboard endpoint shows:');
  console.log('   ✅ Child spans (external service calls)');
  console.log('   ✅ Worker thread context propagation');
  console.log('   ✅ Root span attribute modification');
  console.log('   ✅ Automatic memory cleanup');
  console.log('   ✅ Events and custom attributes');
  console.log('');
  console.log('🧪 Test it:');
  console.log('   curl http://localhost:3000/dashboard');
  console.log('   Check Honeycomb for the complete trace with 10+ spans!');
};

// Nested functions that access the span without passing it as parameter
async function processStep1() {
  addSpanEvent('Step 1: Validation');
  addSpanAttribute('step1.status', 'completed');
  await simulateAsyncWork(30);
}

async function processStep2() {
  addSpanEvent('Step 2: Transformation');
  addSpanAttribute('step2.status', 'completed');
  await simulateAsyncWork(40);
}

async function processStep3() {
  addSpanEvent('Step 3: Persistence');
  addSpanAttribute('step3.status', 'completed');
  await simulateAsyncWork(50);
}

process.on('unhandledRejection', (err) => {
  console.error('Unhandled rejection:', err);
  process.exit(1);
});

init();
