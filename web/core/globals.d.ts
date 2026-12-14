/** What the frame gives the core plugin: the contract every component is written against. */
import type { ComponentImpl } from '../../src/shared/component-context';

declare global {
  interface Window {
    platform?: { version: number; minor?: number; defineComponent(tag: string, impl: ComponentImpl): void; addStyle?(css: string): void };
    echarts?: unknown;
  }
}
