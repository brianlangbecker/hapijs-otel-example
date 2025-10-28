import { NodeSDK } from '@opentelemetry/sdk-node';
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { Resource } from '@opentelemetry/resources';
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions';
import { BatchSpanProcessor } from '@opentelemetry/sdk-trace-base';
import { RootSpanCleanupProcessor } from './span-context.js';

// Configuration
const serviceName = process.env.OTEL_SERVICE_NAME || 'hapijs-otel-example';
const serviceVersion = process.env.OTEL_SERVICE_VERSION || '1.0.0';
const honeycombApiKey = process.env.HONEYCOMB_API_KEY;
const honeycombDataset = process.env.HONEYCOMB_DATASET || 'hapijs-demo';

// Create the OTLP exporter
const exporter = new OTLPTraceExporter({
  url: 'https://api.honeycomb.io/v1/traces',
  headers: {
    'x-honeycomb-team': honeycombApiKey || 'your-api-key-here',
    'x-honeycomb-dataset': honeycombDataset,
  },
});

// Initialize the SDK with BOTH processors
const sdk = new NodeSDK({
  resource: new Resource({
    [ATTR_SERVICE_NAME]: serviceName,
    [ATTR_SERVICE_VERSION]: serviceVersion,
    environment: process.env.NODE_ENV || 'development',
  }),

  // Register multiple span processors
  spanProcessors: [
    // 1. Cleanup processor - removes root span references when spans end
    new RootSpanCleanupProcessor(),

    // 2. Batch processor - exports spans to backend
    new BatchSpanProcessor(exporter),
  ],

  instrumentations: [
    getNodeAutoInstrumentations({
      // Disable fs instrumentation - can be noisy and expensive during startup
      '@opentelemetry/instrumentation-fs': {
        enabled: false,
      },
    }),
  ],
});

// Start the SDK
sdk.start();
console.log('🔭 OpenTelemetry tracing initialized with automatic root span cleanup');

// Graceful shutdown
process.on('SIGTERM', () => {
  sdk
    .shutdown()
    .then(() => console.log('Tracing terminated'))
    .catch((error) => console.log('Error terminating tracing', error))
    .finally(() => process.exit(0));
});

export default sdk;
