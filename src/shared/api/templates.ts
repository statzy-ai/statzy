import type { LayoutBlock, SharedTemplate, TeamTemplate } from './dashboards.js';
import type { BundleImported } from './bundles.js';
import type { PluginTexts } from './session.js';

/** A dashboard a plugin offers to start from (a template pack), as the creation wizard lists it. */
export interface PluginTemplate {
  plugin: string;
  /** The plugin's title, in English; texts has it in other languages. */
  plugin_title: string;
  plugin_texts?: PluginTexts<'title'>;
  id: string;
  title: string;
  description: string;
  /** Whose work it suits. */
  good_for: string;
  texts?: PluginTexts<'title' | 'description' | 'good_for'>;
  /** Whether it comes with sample data to try it on. */
  sample: boolean;
  /** The tables its sample brings. */
  tables: string[];
  layout: LayoutBlock[];
}

/** What trying a template with its sample data did: the tables imported and the bundle's import. */
export interface TemplateTried extends BundleImported {
  tables: string[];
  /** How many days the sample's dates moved so that its last day is today. */
  shifted_days: number;
}

/** A guide a plugin offers, for a team lead to add to the team's guides. */
export interface PluginGuide {
  plugin: string;
  plugin_title: string;
  plugin_texts?: PluginTexts<'title'>;
  /** Its folder in the plugin: how it is asked for. */
  folder: string;
  name: string;
  description: string;
  /** The team already has a guide of that name. */
  added: boolean;
}

/** The template gallery: the team's templates, those other teams share with it and those plugins offer. */
export interface TemplateGallery {
  team: TeamTemplate[];
  shared: SharedTemplate[];
  plugins: PluginTemplate[];
}
