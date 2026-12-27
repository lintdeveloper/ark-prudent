export type Telemetry = {
  /** True only when an OTLP endpoint is configured and the SDK is running. */
  readonly enabled: boolean;
  /** Flush what is buffered and stop. Bounded; safe to call more than once. */
  shutdown(): Promise<void>;
};
