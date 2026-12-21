/**
 * CodeMirror setup for SEED and ZASM: syntax colouring (a small stream
 * tokenizer — the real lexer and assembler are in src/core), line marks
 * for the executing line / linked lines / errors, and a breakpoint gutter.
 */
import { HighlightStyle, StreamLanguage, syntaxHighlighting, type StreamParser } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';
import { EditorView, Decoration, GutterMarker, gutter, type DecorationSet } from '@codemirror/view';
import { RangeSetBuilder, StateEffect, StateField, type Extension } from '@codemirror/state';
import { KEYWORDS } from '../../core/seed/lexer';
import { MNEMONICS } from '../../core/asm/assembler';

const SEED_TYPES = new Set(['int', 'uint', 'char', 'bool', 'void']);

interface SeedState {
  inComment: boolean;
}

const seedParser: StreamParser<SeedState> = {
  name: 'seed',
  startState: () => ({ inComment: false }),
  token(stream, state) {
    if (state.inComment) {
      if (stream.skipTo('*/')) {
        stream.match('*/');
        state.inComment = false;
      } else stream.skipToEnd();
      return 'comment';
    }
    if (stream.eatSpace()) return null;
    if (stream.match('//')) {
      stream.skipToEnd();
      return 'comment';
    }
    if (stream.match('/*')) {
      state.inComment = true;
      return 'comment';
    }
    if (stream.match(/^0[xX][0-9a-fA-F_]+/) || stream.match(/^0[bB][01_]+/) || stream.match(/^[0-9][0-9_]*/)) return 'number';
    if (stream.match(/^'(\\.|[^'\\])'/)) return 'string';
    if (stream.match(/^"(\\.|[^"\\])*"?/)) return 'string';
    if (stream.match(/^[A-Za-z_][A-Za-z0-9_]*/)) {
      const w = stream.current();
      if (w === 'true' || w === 'false' || w === 'null') return 'atom';
      if (KEYWORDS.has(w)) return 'keyword';
      if (SEED_TYPES.has(w)) return 'typeName';
      if (w.startsWith('__')) return 'macroName';
      if (/^[A-Z][A-Z0-9_]+$/.test(w)) return 'variableName.constant';
      if (stream.peek() === '(') return 'variableName.function';
      return 'variableName';
    }
    if (stream.match(/^[-+*/%&|^~!<>=.:]+/)) return 'operator';
    stream.next();
    return 'punctuation';
  },
  languageData: { commentTokens: { line: '//', block: { open: '/*', close: '*/' } } },
};

const MN = new Set(MNEMONICS.map((m) => m.toUpperCase()));
const REGS = new Set(['R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'FP', 'SP', 'FLAGS', 'USP', 'KSP', 'CAUSE', 'FADDR']);

const zasmParser: StreamParser<unknown> = {
  name: 'zasm',
  token(stream) {
    if (stream.eatSpace()) return null;
    if (stream.peek() === ';') {
      stream.skipToEnd();
      return 'comment';
    }
    if (stream.match(/^\.[a-zA-Z]+/)) return 'meta';
    if (stream.match(/^0[xX][0-9a-fA-F_]+/) || stream.match(/^0[bB][01_]+/) || stream.match(/^[0-9][0-9_]*/)) return 'number';
    if (stream.match(/^'(\\.|[^'\\])'/)) return 'string';
    if (stream.match(/^"(\\.|[^"\\])*"?/)) return 'string';
    if (stream.match(/^@?[A-Za-z_][A-Za-z0-9_]*:/)) return 'labelName';
    if (stream.match(/^@?[A-Za-z_][A-Za-z0-9_]*/)) {
      const w = stream.current();
      const u = w.toUpperCase();
      if (REGS.has(u)) return 'variableName.special';
      if (MN.has(u)) return 'keyword';
      return 'variableName';
    }
    if (stream.match(/^[[\]]/)) return 'bracket';
    stream.next();
    return 'operator';
  },
  languageData: { commentTokens: { line: ';' } },
};

export const seedLanguage = StreamLanguage.define(seedParser);
export const zasmLanguage = StreamLanguage.define(zasmParser);

export const highlight = HighlightStyle.define([
  { tag: t.keyword, color: '#7a2a8c', fontWeight: '500' },
  { tag: t.typeName, color: '#2b59c3' },
  { tag: t.number, color: '#b23d18' },
  { tag: t.string, color: '#2f7d4f' },
  { tag: t.comment, color: '#8d8a82', fontStyle: 'italic' },
  { tag: t.function(t.variableName), color: '#1c1c1a', fontWeight: '600' },
  { tag: t.macroName, color: '#9a5a00' },
  { tag: t.constant(t.variableName), color: '#7b5a12' },
  { tag: t.atom, color: '#b23d18' },
  { tag: t.meta, color: '#7a2a8c' },
  { tag: t.labelName, color: '#2b59c3', fontWeight: '600' },
  { tag: t.special(t.variableName), color: '#b23d18' },
  { tag: t.operator, color: '#4a4945' },
  { tag: t.punctuation, color: '#7b7972' },
]);

// ── line marks: executing line, linked lines, error lines ───────────
export interface LineMarks {
  exec: number | null;
  linked: number[];
  errors: number[];
}
export const setMarks = StateEffect.define<LineMarks>();

const execDeco = Decoration.line({ class: 'cm-exec' });
const linkDeco = Decoration.line({ class: 'cm-linked' });
const errDeco = Decoration.line({ class: 'cm-errline' });

const marksField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const e of tr.effects) {
      if (e.is(setMarks)) {
        const doc = tr.state.doc;
        const lines = new Map<number, Decoration>();
        for (const l of e.value.linked) lines.set(l, linkDeco);
        for (const l of e.value.errors) lines.set(l, errDeco);
        if (e.value.exec !== null) lines.set(e.value.exec, execDeco);
        const b = new RangeSetBuilder<Decoration>();
        for (const l of [...lines.keys()].sort((a, c) => a - c)) {
          if (l < 1 || l > doc.lines) continue;
          b.add(doc.line(l).from, doc.line(l).from, lines.get(l)!);
        }
        return b.finish();
      }
    }
    return deco.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});

// ── breakpoint gutter ───────────────────────────────────────────────
export const setBreakpoints = StateEffect.define<number[]>();
class BpMarker extends GutterMarker {
  override toDOM() {
    const s = document.createElement('span');
    s.className = 'cm-bp';
    s.textContent = '●';
    return s;
  }
}
const bpMarker = new BpMarker();
const bpField = StateField.define<number[]>({
  create: () => [],
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setBreakpoints)) return e.value;
    return v;
  },
});

export function breakpointGutter(onToggle: (line: number) => void): Extension {
  return [
    bpField,
    gutter({
      class: 'cm-bp-gutter',
      markers: (view) => {
        const b = new RangeSetBuilder<GutterMarker>();
        const doc = view.state.doc;
        for (const l of [...view.state.field(bpField)].sort((a, c) => a - c)) if (l >= 1 && l <= doc.lines) b.add(doc.line(l).from, doc.line(l).from, bpMarker);
        return b.finish();
      },
      initialSpacer: () => bpMarker,
      renderEmptyElements: true,
      domEventHandlers: {
        mousedown(view, block) {
          onToggle(view.state.doc.lineAt(block.from).number);
          return true;
        },
      },
    }),
  ];
}

export const lineMarks: Extension = [marksField];
export const editorTheme = EditorView.theme({
  '&': { height: '100%' },
  '.cm-content': { padding: '6px 0' },
});
