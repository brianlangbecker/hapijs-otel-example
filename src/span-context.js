import { trace, context, SpanStatusCode } from '@opentelemetry/api';

/**
 * IMPROVED ROOT SPAN STORAGE
 *
 * Uses a Map with automatic cleanup via SpanProcessor
 * - Entries are added when root spans are created
 * - Entries are removed when root spans end
 * - No memory leak!
 *
 * Threading/Concurrency:
 * - Node.js is single-threaded (event loop) - Map is safe
 * - Worker threads have separate memory - each gets its own Map (correct behavior)
 * - Cluster mode: separate processes, separate Maps (also correct)
 */

// Store root spans by trace ID with metadata
const rootSpansByTraceId = new Map();

// Track statistics for debugging
const stats = {
  added: 0,
  removed: 0,
  get currentSize() {
    return rootSpansByTraceId.size;
  }
};

/**
 * Store the root span globally
 * @param {import('@opentelemetry/api').Span} span - The root span to store
 */
export function setRootSpan(span) {
  const traceId = span.spanContext().traceId;

  rootSpansByTraceId.set(traceId, {
    span,
    timestamp: Date.now(),
    // Store span kind to verify it's actually a root/server span
    kind: span.kind,
  });

  stats.added++;

  console.log(`📍 Stored root span for trace ${traceId.substring(0, 8)}... (map size: ${rootSpansByTraceId.size})`);
}

/**
 * Remove the root span entry (called when span ends)
 * @param {string} traceId - The trace ID to remove
 */
export function removeRootSpan(traceId) {
  const deleted = rootSpansByTraceId.delete(traceId);

  if (deleted) {
    stats.removed++;
    console.log(`🗑️  Removed root span for trace ${traceId.substring(0, 8)}... (map size: ${rootSpansByTraceId.size})`);
  }

  return deleted;
}

/**
 * Get the root span for the current trace
 * Works from anywhere in the span hierarchy, even deep child spans
 * @returns {import('@opentelemetry/api').Span | undefined}
 */
export function getRootSpan() {
  const currentSpan = trace.getSpan(context.active());
  if (!currentSpan) return undefined;

  const traceId = currentSpan.spanContext().traceId;
  const entry = rootSpansByTraceId.get(traceId);

  return entry?.span;
}

/**
 * Get storage statistics for debugging/monitoring
 */
export function getRootSpanStats() {
  return {
    ...stats,
    entries: Array.from(rootSpansByTraceId.entries()).map(([traceId, entry]) => ({
      traceId: traceId.substring(0, 8) + '...',
      age: Date.now() - entry.timestamp,
      kind: entry.kind,
    })),
  };
}

/**
 * Manual cleanup of stale entries (backup safety mechanism)
 * Call this periodically if you want extra safety
 * @param {number} maxAgeMs - Maximum age in milliseconds (default: 5 minutes)
 */
export function cleanupStaleRootSpans(maxAgeMs = 5 * 60 * 1000) {
  const now = Date.now();
  let removed = 0;

  for (const [traceId, entry] of rootSpansByTraceId.entries()) {
    if (now - entry.timestamp > maxAgeMs) {
      rootSpansByTraceId.delete(traceId);
      removed++;
    }
  }

  if (removed > 0) {
    console.log(`🧹 Cleaned up ${removed} stale root span entries`);
  }

  return removed;
}

/**
 * Custom SpanProcessor for automatic cleanup
 * Register this with your OpenTelemetry SDK
 */
export class RootSpanCleanupProcessor {
  onStart(span, parentContext) {
    // We don't need to do anything on start
    // The setRootSpan() function handles storage
  }

  onEnd(span) {
    // When a span ends, check if it's a root span we're tracking
    const traceId = span.spanContext().traceId;

    // Only remove if this is actually the root span for this trace
    // (we only store root spans, so this should match)
    const entry = rootSpansByTraceId.get(traceId);
    if (entry && entry.span === span) {
      removeRootSpan(traceId);
    }
  }

  async shutdown() {
    // Clean up all remaining entries
    console.log(`🛑 Shutting down RootSpanCleanupProcessor (${rootSpansByTraceId.size} entries remaining)`);
    rootSpansByTraceId.clear();
  }

  async forceFlush() {
    // Nothing to flush
  }
}

// ===== Original helper functions (unchanged) =====

export function getCurrentSpan() {
  return trace.getSpan(context.active());
}

export function addSpanAttributes(attributes) {
  const span = getCurrentSpan();
  if (span) {
    span.setAttributes(attributes);
    console.log('✨ Added attributes to span:', attributes);
  } else {
    console.warn('⚠️  No active span found to add attributes to');
  }
}

export function addSpanAttribute(key, value) {
  const span = getCurrentSpan();
  if (span) {
    span.setAttribute(key, value);
    console.log(`✨ Added attribute: ${key}=${value}`);
  }
}

export function addSpanEvent(name, attributes = {}) {
  const span = getCurrentSpan();
  if (span) {
    span.addEvent(name, attributes);
    console.log(`📌 Added event: ${name}`, attributes);
  }
}

export function setSpanStatus(code, message) {
  const span = getCurrentSpan();
  if (span) {
    span.setStatus({ code, message });
  }
}

export function recordSpanError(error) {
  const span = getCurrentSpan();
  if (span) {
    span.recordException(error);
    span.setStatus({
      code: SpanStatusCode.ERROR,
      message: error.message,
    });
    console.log('❌ Recorded error on span:', error.message);
  }
}

export function runWithSpan(span, fn) {
  return context.with(trace.setSpan(context.active(), span), fn);
}

export function getTracer() {
  return trace.getTracer('hapijs-otel-example');
}
