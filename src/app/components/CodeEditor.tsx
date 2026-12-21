import { useEffect, useRef } from 'react';
import { EditorState, Compartment } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { indentUnit, syntaxHighlighting, bracketMatching } from '@codemirror/language';
import { breakpointGutter, editorTheme, highlight, lineMarks, seedLanguage, setBreakpoints, setMarks, zasmLanguage, type LineMarks } from '../lib/editor';

export interface CodeEditorProps {
  value: string;
  lang: 'seed' | 'zasm';
  onChange?: (text: string) => void;
  readOnly?: boolean;
  marks?: LineMarks;
  breakpoints?: number[];
  onToggleBreakpoint?: (line: number) => void;
  /** Called with the 1-based line of the cursor. */
  onCursorLine?: (line: number) => void;
  /** Scroll this line into view (changes trigger a scroll). */
  reveal?: { line: number; n: number } | null;
  /** Select this source range [from, to) (offsets). */
  select?: { from: number; to: number; n: number } | null;
  onRun?: () => void;
}

export function CodeEditor(props: CodeEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const cb = useRef(props);
  cb.current = props;
  const langComp = useRef(new Compartment());
  const roComp = useRef(new Compartment());

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: props.value,
        extensions: [
          breakpointGutter((l) => cb.current.onToggleBreakpoint?.(l)),
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightActiveLine(),
          drawSelection(),
          history(),
          bracketMatching(),
          indentUnit.of('    '),
          keymap.of([
            { key: 'Mod-Enter', run: () => (cb.current.onRun?.(), true) },
            indentWithTab,
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          langComp.current.of(props.lang === 'seed' ? seedLanguage : zasmLanguage),
          roComp.current.of(EditorState.readOnly.of(!!props.readOnly)),
          syntaxHighlighting(highlight),
          lineMarks,
          editorTheme,
          EditorView.updateListener.of((u) => {
            if (u.docChanged) cb.current.onChange?.(u.state.doc.toString());
            if (u.selectionSet || u.docChanged) cb.current.onCursorLine?.(u.state.doc.lineAt(u.state.selection.main.head).number);
          }),
        ],
      }),
    });
    view.current = v;
    return () => v.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // external document changes (another file was opened)
  useEffect(() => {
    const v = view.current!;
    if (v.state.doc.toString() !== props.value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: props.value } });
  }, [props.value]);

  useEffect(() => {
    view.current!.dispatch({
      effects: [langComp.current.reconfigure(props.lang === 'seed' ? seedLanguage : zasmLanguage), roComp.current.reconfigure(EditorState.readOnly.of(!!props.readOnly))],
    });
  }, [props.lang, props.readOnly]);

  useEffect(() => {
    view.current!.dispatch({ effects: setMarks.of(props.marks ?? { exec: null, linked: [], errors: [] }) });
  }, [props.marks]);

  useEffect(() => {
    view.current!.dispatch({ effects: setBreakpoints.of(props.breakpoints ?? []) });
  }, [props.breakpoints]);

  useEffect(() => {
    const v = view.current!;
    const r = props.reveal;
    if (!r || r.line < 1 || r.line > v.state.doc.lines) return;
    const pos = v.state.doc.line(r.line).from;
    v.dispatch({ effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
  }, [props.reveal]);

  useEffect(() => {
    const v = view.current!;
    const s = props.select;
    if (!s) return;
    const len = v.state.doc.length;
    v.dispatch({ selection: { anchor: Math.min(s.from, len), head: Math.min(s.to, len) }, effects: EditorView.scrollIntoView(Math.min(s.from, len), { y: 'center' }) });
    v.focus();
  }, [props.select]);

  return <div ref={host} className="code-editor" />;
}
