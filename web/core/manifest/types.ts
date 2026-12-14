import type { AttributeSyntax } from '../../../src/shared/attribute-syntax.js';

/** The shape of the core plugin's manifest (plugin.json): what the platform reads of a plugin's components. */

export interface AttributeManifest {
  type: 'string' | 'number' | 'boolean' | 'enum' | 'data' | 'column' | 'columns' | 'format' | 'condition' | 'drill' | 'edit' | 'filters' | 'tab' | 'asset';
  description: string;
  required?: boolean;
  /** The attribute naming the data source its columns are of (data, unless said). */
  of?: string;
  values?: string[];
  default?: string | number | boolean;
  min?: number;
  max?: number;
  /** For a string attribute: the small language it is written in, checked when the page is saved. */
  syntax?: AttributeSyntax;
  /** Words for people, translated with the page's texts: one text, texts separated by commas, or key:Label items separated by commas (each Label). */
  text?: 'words' | 'list' | 'keyed';
}

export interface ComponentManifest {
  tag: string;
  /** What it mostly shows, for a template's picture in the gallery. */
  kind: 'figures' | 'chart' | 'table';
  title: string;
  description: string;
  attributes: Record<string, AttributeManifest>;
  example: string;
  /** The figures it writes itself, so a page saying them again beside it is warned (contract 3.1). */
  figures?: { writes?: string; per_row?: boolean; card?: boolean };
}

export interface PluginManifest {
  name: string;
  version: string;
  title: string;
  description: string;
  entry: string;
  /** The version of the platform's contract it is written for: 3, or "3.1" with a minor. */
  platform: number | string;
  components: ComponentManifest[];
  translations: Record<string, { title: string; description: string }>;
}
