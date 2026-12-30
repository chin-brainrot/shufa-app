export type ScriptCode = 'kai' | 'xing' | 'cao' | 'li' | 'zhuan' | 'wei';

export const SCRIPT_LABELS: Record<ScriptCode, string> = {
  kai: '楷書',
  xing: '行書',
  cao: '草書',
  li: '隸書',
  zhuan: '篆書',
  wei: '魏碑',
};

export const SCRIPT_ORDER: ScriptCode[] = ['kai', 'xing', 'cao', 'li', 'zhuan', 'wei'];

export interface Meta {
  version: number;
  updated: string;
  works: number;
  glyphs: number;
  chars: number;
}

export interface Author {
  id: string;
  name: string;
  dynasty: string;
  aliases: string[];
}

export interface WorkPage {
  n: number;
  w: number;
  h: number;
}

export interface Work {
  id: string;
  title: string;
  aliases: string[];
  author: string;
  compiler: string | null;
  year: number | null;
  form: '碑' | '墨跡' | '帖' | string;
  scripts: ScriptCode[];
  edition: string;
  pages: WorkPage[];
  glyphCount: number;
  cover: string;
}

export interface VariantsData {
  groups: string[][];
  /** Directional 1-to-many Simplified -> Traditional expansions */
  s2t?: Record<string, string[]>;
}

export interface SourceRecord {
  work: string;
  url: string;
  license: string;
  holder?: string;
  edition?: string;
  retrieved?: string;
}

export interface CharGlyphEntry {
  id: string;
  work: string;
  script: ScriptCode;
  page: number;
  seq: number;
  /** Width relative to the work's median glyph max-edge (from original bbox) */
  rw?: number;
  /** Height relative to the work's median glyph max-edge (from original bbox) */
  rh?: number;
}

export interface CharFile {
  char: string;
  glyphs: CharGlyphEntry[];
}

export interface ReaderGlyph {
  seq: number;
  char: string;
  script: ScriptCode;
  page: number;
  bbox: [number, number, number, number];
  hidden?: boolean;
}

export interface WorkGlyphsFile {
  work: string;
  glyphs: ReaderGlyph[];
}

export interface AppData {
  meta: Meta;
  authors: Author[];
  authorMap: Map<string, Author>;
  works: Work[];
  workMap: Map<string, Work>;
  variantMap: Map<string, string[]>;
  s2tMap: Map<string, string[]>;
  sourceMap: Map<string, SourceRecord>;
}

export interface CharSearchResult {
  query: string;
  variants: string[];
  s2tVariants: string[];
  groups: Array<{
    script: ScriptCode;
    label: string;
    items: Array<CharGlyphEntry & { char: string }>;
  }>;
  total: number;
}
