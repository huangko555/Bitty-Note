export interface NoteSummary {
  name: string;
  preview: string;
  modified_ms: number;
  pinned?: boolean;
  background?: NoteBackground;
}

export type NoteBackground =
  | "default"
  | "sand"
  | "peach"
  | "rose"
  | "lavender"
  | "sky"
  | "mint"
  | "gray";

export interface OpenedNote {
  header?: string;
  reading_position?: number;
  name: string;
  content: string;
  revision: string;
  has_bom: boolean;
  newline: "\n" | "\r\n";
  background?: NoteBackground;
}

export interface SaveResult {
  header?: string;
  status: "saved" | "unchanged" | "conflict" | "missing";
  revision: string | null;
  external_content: string | null;
  has_bom: boolean;
  newline: "\n" | "\r\n";
  external_background?: NoteBackground;
}

export type AppLanguage = "en" | "zh-CN";
export type LanguagePreference = AppLanguage | "system";
export type TextHighlightColor = "red" | "yellow" | "blue" | "green";

export interface UpdateState {
  status: "idle" | "available" | "error" | "unsupported" | "store" | "checking" | "downloading";
  progress?: number | null;
  downloaded?: boolean;
  available_version: string | null;
  auto_update: boolean;
}

export interface UpdateResult {
  status: "success" | "failed";
  version: string;
}

export type Theme = "light" | "dark" | "system";

export interface AppConfig {
  ask_autostart?: boolean;
  theme?: Theme;
  compact_list?: boolean;
  save_dir: string;
  language: AppLanguage;
  language_preference?: LanguagePreference;
  autostart: boolean;
  always_on_top: boolean;
  window_x: number | null;
  window_y: number | null;
  window_width: number;
  window_height: number;
  note_window_sizes: Record<string, { width: number; height: number }>;
  pinned_notes?: string[];
  editor_font: string;
  editor_font_size: number;
  heading_divider: boolean;
  editor_highlight_color: string;
  text_highlight_color: TextHighlightColor;
  auto_update: boolean;
  last_update_check_ms: number | null;
  available_version: string | null;
  downloaded_update_version: string | null;
  pending_update_version: string | null;
  automatic_update_error_version: string | null;
}

export interface BootstrapData {
  config: AppConfig;
  notes: NoteSummary[];
  system_fonts: string[];
  app_version: string;
  update_state: UpdateState;
  update_result: UpdateResult | null;
  window_role: "main" | "note";
  initial_note: string | null;
  initial_note_data?: OpenedNote | null;
  focus_editor?: boolean;
  config_recovered?: boolean;
}

export interface MigrationPreview {
  plan_id: string;
  note_count: number;
  archive_count: number;
  renamed_files: [string, string][];
}

export interface MigrationResult {
  renamed_files?: [string, string][];
  copied_count: number;
  recycled_count: number;
  retained_files: string[];
}
