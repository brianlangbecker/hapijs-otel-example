import { trace, context, SpanStatusCode } from '@opentelemetry/api';

/**
 * Get the current active span from OpenTelemetry context
 * This can be called from anywhere in the async context
 * @returns {import('@opentelemetry/api').Span | undefined}
 */
export function getCurrentSpan() {
  return trace.getSpan(context.active());
}

/**
 * Add attributes to the current active span
 * Can be called from anywhere in the request lifecycle
 * @param {Object} attributes - Key-value pairs to add to the span
 */
export function addSpanAttributes(attributes) {
  const span = getCurrentSpan();
  if (span) {
    span.setAttributes(attributes);
    console.log('✨ Added attributes to span:', attributes);
  } else {
    console.warn('⚠️  No active span found to add attributes to');
  }
}

/**
 * Add a single attribute to the current active span
 * @param {string} key - Attribute key
 * @param {string | number | boolean} value - Attribute value
 */
export function addSpanAttribute(key, value) {
  const span = getCurrentSpan();
  if (span) {
    span.setAttribute(key, value);
    console.log(`✨ Added attribute: ${key}=${value}`);
  }
}

/**
 * Add an event to the current active span
 * @param {string} name - Event name
 * @param {Object} attributes - Optional event attributes
 */
export function addSpanEvent(name, attributes = {}) {
  const span = getCurrentSpan();
  if (span) {
    span.addEvent(name, attributes);
    console.log(`📌 Added event: ${name}`, attributes);
  }
}

/**
 * Set the status of the current active span
 * @param {import('@opentelemetry/api').SpanStatusCode} code - Status code
 * @param {string} message - Optional status message
 */
export function setSpanStatus(code, message) {
  const span = getCurrentSpan();
  if (span) {
    span.setStatus({ code, message });
  }
}

/**
 * Record an error on the current active span
 * @param {Error} error - Error to record
 */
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

/**
 * Run a function within the context of a specific span
 * This sets the span as active in the OpenTelemetry context
 * @param {import('@opentelemetry/api').Span} span - The span to set as active
 * @param {Function} fn - Function to execute with the span active
 * @returns {*} Result of the function
 */
export function runWithSpan(span, fn) {
  return context.with(trace.setSpan(context.active(), span), fn);
}

/**
 * Get the OpenTelemetry tracer
 * @returns {import('@opentelemetry/api').Tracer}
 */
export function getTracer() {
  return trace.getTracer('hapijs-otel-example');
}
