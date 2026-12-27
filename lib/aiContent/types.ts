export interface AiConfig {
  auto: boolean;
  search: boolean;
  audit: boolean;
  model1: string;
  model2: string;
  rules: string;
}

export interface ProductContent {
  name_bn: string;
  name?: string;
  cats?: string[];
  color_name?: string;
  color_swatch?: string;
  desc_text: string;
  features: string[];
  specs: Record<string, string>;
  quick_specs_text: string;
  packaging_content: string;
  power_info: string;
  info_boxes: { title: string; body: string }[];
  faqs: { q: string; a: string }[];
  meta_title: string;
  meta_description: string;
  og_description: string;
  brand: string;
  badge: string;
  old: number;
  img_alts?: string[];
}

export interface SearchHit { title: string; url: string; content: string }
export type Flag = 'green' | 'yellow' | 'red';
export interface Note { level: 'red' | 'yellow'; text: string; fix?: boolean }
export interface AiPause { until: string; kind: 'minute' | 'day' }
export interface AiKeyStatus { id: string; label: string; state: 'ok' | 'minute' | 'day' | 'error'; until?: string; error?: string }
export type StepState = 'worked' | 'idle' | 'paused' | 'error';
export interface StepResult { state: StepState; message: string }
