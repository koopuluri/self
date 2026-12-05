import { visitAnchors, type VisitRow } from './visit-rows';
import { Compartment, EditorState, StateEffect, StateField, Transaction } from '@codemirror/state';
import { Decoration, DecorationSet, EditorView, WidgetType, ViewPlugin, keymap } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { search, searchKeymap } from '@codemirror/search';
import { deleteEmptyBeat, deletePassages, enterAfterBlock, identity, movePassage, setIdentity, trackIdentity, undoIdentity, type Identity } from './identity';
import { guardStreamSelection } from './beat-selection';
import { beatClock } from './beat-clock';
import { openImage } from './media-viewer';
import { linkSpans, messageBody } from './chat-format';
import type { Beat } from './types';

export const editorHistory = new Compartment();
export const sync = StateEffect.define<void>();
export const remote = [Transaction.userEvent.of('stream.remote'), Transaction.addToHistory.of(false)];
export type EditorContext = {
  visits: VisitRow[]; openSafari(url:string):void;
  beats: Beat[]; byId: Map<number, Beat>; initial: Identity;
  responseStates: Record<number, string>; showResponse(id: number): void;
  onChange(view: EditorView): void; onSelection(id: number): void; onScroll(): void;
  entered(id: number, text: string): void; leave(id: number): void;
  openBlock(id: number): void; open(id: number): void; link(href: string): void;
};
function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') {
  const node = document.createElement(tag); node.className = className; node.textContent = text; return node;
}
class DayBreak extends WidgetType {
  constructor(readonly day: string) { super(); }
  eq(other: DayBreak) { return this.day === other.day; }
  get estimatedHeight() { return 32 + 12 * 16; } // Divider height plus 6rem on each side.
  toDOM() { return el('div', 'stream-day', this.day); }
}
class VisitWidget extends WidgetType {
  constructor(readonly visit: VisitRow, readonly ctx:EditorContext) { super(); }
  eq(other:VisitWidget) { return other.visit.id===this.visit.id; }
  get estimatedHeight() { return 48; }
  toDOM() {
    const box=el('section','beat-block browser-block'), frame=el('div','block-frame');
    box.dataset.startTime = new Date(this.visit.start).toLocaleTimeString();
    const b=el('button','block-preview'); b.type='button'; b.title='Open in Safari';
    b.append(el('span','block-icon','🌐︎'),el('span','block-path',this.visit.url));
    b.onclick=()=>this.ctx.openSafari(this.visit.url); frame.append(b); box.append(frame); return box;
  }
  ignoreEvent() { return true; }
}
class Block extends WidgetType {
  constructor(readonly beat: Beat, readonly version: string, readonly ctx: EditorContext) { super(); }
  eq(other: Block) { return this.beat.id === other.beat.id && this.version === other.version; }
  get estimatedHeight() { return ['browser','document'].includes(this.beat.kind) ? 48 : this.beat.kind === 'bubble' ? 60 : 240; }
  toDOM(view: EditorView) {
    const b = this.beat, outer = el('section', `beat-block ${b.kind}-block${b.redacted ? ' redacted' : ''}`);
    outer.dataset.beat = String(b.id);
    const { time } = beatClock(b);
    if (time) outer.dataset.startTime = time;
    const pdf = b.kind === 'asset' && b.asset && /\.pdf$/i.test(b.asset.path) ? b.asset : undefined;
    const preview = pdf ? el('button', 'block-frame pdf-preview') : undefined;
    const box = preview ?? el('div', 'block-frame'); outer.append(box);
    if (pdf && preview) {
      preview.type = 'button';
      preview.setAttribute('aria-label', 'Open original: ' + pdf.name);
      preview.append(el('span', 'asset-name', pdf.name));
      preview.onclick = () => this.ctx.open(b.id);
    } else if (b.kind === 'asset' && b.asset) {
      const file = b.asset.preview || b.asset.path;
      const src = `stream://asset/${b.id}?v=${encodeURIComponent(b.asset.preview || 'original')}`;
      if (/\.(png|jpe?g|gif|webp|heic|heif)$/i.test(file)) {
        if (/\.(heic|heif)$/i.test(file)) {
          box.append(el('p', 'muted', 'preparing preview…')); void window.streamAPI?.call('preview', { id: b.id });
        } else { const image = el('img'); image.src = src; image.alt = b.asset.name; image.onload = () => view.requestMeasure(); image.onerror = () => { image.alt = `Preview unavailable · ${b.asset?.name}`; }; const expand = el('button', 'expand-image'); expand.type = 'button'; expand.setAttribute('aria-label', 'Expand ' + b.asset.name);
          expand.onclick = () => openImage(image, expand); expand.append(image); box.append(expand); }
      } else if (/\.(mov|mp4|webm|m4v)$/i.test(file)) { const video = el('video'); video.src = src; video.controls = true; video.preload = 'metadata'; video.onloadedmetadata = () => view.requestMeasure(); box.append(video); }
      else if (/\.(mp3|m4a|wav|ogg)$/i.test(file)) { const audio = el('audio'); audio.src = src; audio.controls = true; box.append(audio); }
      else box.append(el('p', 'asset-name', b.asset.name));
      const open = el('button', 'quiet', 'open original ↗'); open.onclick = () => this.ctx.open(b.id); if (!box.querySelector('img,video')) box.append(open);
    } else if (b.kind === 'browser' || b.kind === 'document') {
      const preview = el('button', 'block-preview');
      const icon = el('span', 'block-icon', b.kind === 'browser' ? '🌐︎' : '▤');
      icon.setAttribute('aria-hidden', 'true');
      preview.append(icon, el('span', 'block-path', b.filepath || b.url));
      preview.onclick = () => this.ctx.openBlock(b.id);
      box.append(preview);
    } else if (b.kind === 'bubble' && b.bubble) {
      const message = b.bubble;
      const user = message.role === 'user';
      outer.classList.add(user ? 'user' : 'assistant');
      outer.setAttribute('aria-label', user ? 'Your message' : 'π’s reply');
      const body = el('div', 'message-text');
      const recap = message.source === 'thread-recap' && /^(.+? recapped:) /.exec(message.text);
      if (recap) {
        body.append(el('strong', '', recap[1]), messageBody(message.text.slice(recap[1].length), false));
      } else body.append(messageBody(message.text, !user && message.source !== 'system-status'));
      for (const image of body.querySelectorAll('img')) {
        const button = el('button', 'expand-image'); button.type = 'button';
        button.setAttribute('aria-label', 'Expand ' + image.alt); image.replaceWith(button); button.append(image);
        image.onload = image.onerror = () => view.requestMeasure(); button.onclick = () => openImage(image, button);
      }
      for (const player of body.querySelectorAll('video,audio')) player.addEventListener('loadedmetadata', () => view.requestMeasure());
      box.append(body);
      if (user && !b.redacted) {
        const state = message.failure ? 'failed' : this.ctx.responseStates[b.id] ?? (b.requestId && !b.chatId ? 'working' : undefined);
        if (state) {
          outer.dataset.response = state;
          if (state === 'working') outer.setAttribute('aria-label', 'Your message, waiting for π');
          else {
            // A real keyboard target without wrapping selectable text or nested links in a button.
            const button = el('button', 'bubble-action'); button.type = 'button';
            button.setAttribute('aria-label', ({ answered: 'Open reply', question: 'Open question', failed: 'Show error', paused: 'Show pause details' }[state] ?? 'Open') + ': ' + message.text);
            button.onclick = () => this.ctx.showResponse(b.id); box.append(button);
            box.addEventListener('click', event => {
              if (!(event.target as Element).closest('a,button,video,audio') && !window.getSelection()?.toString()) button.click();
            });
          }
        }
      }
      if (message.reaction) {
        const reaction = el('span', 'reaction');
        reaction.setAttribute('role', 'img');
        reaction.append(el('span', 'emoji', message.reaction));
        reaction.setAttribute('aria-label', 'π reacted ' + message.reaction); outer.append(reaction);
      }
    } else if (b.kind === 'chat') {
      box.append(el('span', 'muted', 'Conversation unavailable in this workspace.'));
    }
    outer.addEventListener('click', event => {
      const link = (event.target as Element).closest<HTMLAnchorElement>('a[href]');
      if (link) { event.preventDefault(); this.ctx.link(link.href); }
    });
    queueMicrotask(() => view.requestMeasure()); return outer;
  }
  ignoreEvent() { return true; }
}
function normalizePastedText(text: string) {
  return text.replace(/\r\n?|[\u2028\u2029]/g, '\n').replace(/\n(?:[^\S\n]*\n)+/g, '\n');
}

function pasteLines(view: EditorView, text: string, from: number, to: number) {
  const insert = normalizePastedText(text);
  if (!insert.includes('\n')) return false;
  const cursor = from + insert.length;
  view.dispatch({
    changes: { from, to, insert }, selection: { anchor: cursor },
    scrollIntoView: true, userEvent: 'input.paste.beats',
  });
  return true;
}
export function makeEditor(parent: HTMLElement, ctx: EditorContext) {
  const isBlock = (id: number) => (ctx.byId.get(id)?.kind ?? 'text') !== 'text';
  function blocks(state: EditorState): DecorationSet {
    const ranges = [];
    const ids = state.field(identity).ids;
    const anchors=visitAnchors(ctx.visits,ids.map(id=>ctx.byId.get(id) ?? {id,createdAt:null,text:''}));
    let previousDay = '';
    for (let i = 0; i < ids.length; i++) {
      const beat = ctx.byId.get(ids[i]);
      for (const visit of anchors.get(i) ?? []) ranges.push(Decoration.widget({widget:new VisitWidget(visit,ctx),block:true,side:-1}).range(state.doc.line(i+1).from));
      if (!beat) continue;
      const { day } = beatClock(beat);
      if (day && day !== previousDay) {
        ranges.push(Decoration.widget({ widget: new DayBreak(day), block: true, side: -1 }).range(state.doc.line(i + 1).from));
        previousDay = day;
      }
      if (beat.kind === 'text') continue;
      const line = state.doc.line(i + 1);
      if (!line.length) continue;
      const version = JSON.stringify([beat.kind, beat.createdAt, beat.bubble, beat.chatId, beat.asset, beat.url, beat.filepath, beat.redacted, ctx.responseStates[beat.id], beat.requestId]);
      ranges.push(Decoration.replace({ widget: new Block(beat, version, ctx), block: true, inclusive: true }).range(line.from, line.to));
    }
    return Decoration.set(ranges, true);
  }
  const widgets = StateField.define<DecorationSet>({
    create: blocks,
    update(value, tr) { if (tr.effects.some(e => e.is(sync) || e.is(setIdentity))) return blocks(tr.state); return value.map(tr.changes); },
    provide: field => [EditorView.decorations.from(field), EditorView.atomicRanges.of(view => view.state.field(field))],
  });
  const lines = ViewPlugin.fromClass(class {
    decorations: DecorationSet;
    constructor(view: EditorView) { this.decorations = this.build(view); }
    update(update: any) { if (update.docChanged || update.viewportChanged || update.transactions.some((tr: Transaction) => tr.effects.some(e => e.is(sync)))) this.decorations = this.build(update.view); }
    build(view: EditorView) {
      const result = [];
      for (const { from, to } of view.visibleRanges) {
        for (let pos = from; pos <= to;) {
          const line = view.state.doc.lineAt(pos), id = view.state.field(identity).ids[line.number - 1], beat = ctx.byId.get(id);
          const composing = (!beat || beat.kind === 'text') && line.text.startsWith('/');
          if (composing) result.push(Decoration.replace({}).range(line.from, line.from + 1));
          const time = beat?.kind === 'text' && beatClock(beat).time;
          result.push(Decoration.line({ attributes: { ...(time ? { 'data-start-time': time } : {}), 'data-beat': String(id), class: `${composing ? 'bubble-draft' : ''} ${beat?.redacted ? 'is-redacted' : ''} ${!line.text ? 'empty-beat' : ''}`, 'data-empty': beat?.deletedAt ? 'cleared' : '' } }).range(line.from));
          if (!beat || beat.kind === 'text') {
            for (const span of linkSpans(line.text)) result.push(Decoration.mark({
              tagName: 'a', attributes: { href: span.href, class: 'beat-link' },
            }).range(line.from + span.start, line.from + span.end));
          }
          pos = line.to + 1;
        }
      }
      return Decoration.set(result, true);
    }
  }, { decorations: value => value.decorations });
  const protectBlocks = EditorState.transactionFilter.of(tr => {
    if (!tr.docChanged || tr.isUserEvent('stream.remote') || tr.effects.some(e => e.is(setIdentity))) return tr;
    const ids = tr.startState.field(identity).ids;
    let allowed = true;
    tr.changes.iterChangedRanges((from, to) => {
      for (let i = tr.startState.doc.lineAt(from).number - 1; i < tr.startState.doc.lineAt(to).number; i++) {
        const beat = ctx.byId.get(ids[i]);
        if (beat && beat.kind !== 'text') allowed = false;
      }
    });
    return allowed ? tr : [];
  });
  const view = new EditorView({ parent, state: EditorState.create({
    doc: ctx.beats.map(b => b.text).join('\n'),
    extensions: [identity.init(() => ctx.initial), trackIdentity, undoIdentity, widgets, lines, protectBlocks, guardStreamSelection, EditorView.lineWrapping, editorHistory.of(history()), search({ top: true }),
      EditorView.clipboardOutputFilter.of(normalizePastedText),
      EditorView.domEventHandlers({ click(event) {
        const link = (event.target as Element).closest<HTMLAnchorElement>('a.beat-link');
        if (!link || !window.getSelection()?.isCollapsed) return false;
        event.preventDefault(); ctx.link(link.href); return true;
      }, paste(event, view) {
        const text = event.clipboardData?.getData('text/plain');
        if (!text) return false;
        const { from, to } = view.state.selection.main;
        if (view.state.doc.lineAt(from).text.startsWith('/') && /[\r\n]/.test(text)) {
          view.dispatch(view.state.replaceSelection(text.replace(/\r\n?|\n/g, '\u2028'))); return true;
        }
        return pasteLines(view, text, from, to);
      } }),
      keymap.of([
        { key: 'Shift-Enter', run(view) {
          if (!view.state.doc.lineAt(view.state.selection.main.head).text.startsWith('/')) return false;
          view.dispatch(view.state.replaceSelection('\u2028')); return true;
        } },
        { key: 'Enter', run(view) {
          const state = view.state, sel = state.selection.main, line = state.doc.lineAt(sel.from);
          const id = state.field(identity).ids[line.number - 1];
          if (view.composing) return false;
          if (enterAfterBlock(view, isBlock)) return true;
          const prompt = line.text.startsWith('/');
          if (prompt) view.dispatch({ changes: { from: line.to, insert: '\n' }, selection: { anchor: line.to + 1 }, scrollIntoView: true, userEvent: 'input.enter' });
          else view.dispatch({ ...state.replaceSelection('\n'), scrollIntoView: true, userEvent: 'input.enter' });
          if (prompt || (sel.empty && sel.from === line.to)) ctx.entered(id, line.text);
          return true;
        } },
        { key: 'Backspace', run: view => deleteEmptyBeat(view, isBlock) || deletePassages(view, isBlock) },
        { key: 'Ctrl-k', run: view => deleteEmptyBeat(view, isBlock) },
        { key: 'Delete', run: view => deletePassages(view, isBlock) },
        { key: 'Mod-Shift-c', run(view) {
          const state = view.state, id = state.field(identity).ids[state.doc.lineAt(state.selection.main.head).number - 1];
          void window.streamAPI?.copyBeatLink(id);
          return true;
        } },
        { key: 'Alt-ArrowUp', run: view => movePassage(view, -1, isBlock) },
        { key: 'Alt-ArrowDown', run: view => movePassage(view, 1, isBlock) },
        { key: 'Mod-Enter', run() { ctx.leave(-1); return true; } },
        ...defaultKeymap, ...historyKeymap, ...searchKeymap,
      ]),
      EditorView.updateListener.of(update => {
        if (update.geometryChanged || update.viewportChanged || update.docChanged) ctx.onScroll();
        if (update.docChanged && !update.transactions.every(tr => tr.isUserEvent('stream.remote'))) ctx.onChange(update.view);
        if (update.selectionSet) ctx.onSelection(update.state.field(identity).ids[update.state.doc.lineAt(update.state.selection.main.head).number - 1]);
      }),
      EditorView.domEventHandlers({ scroll: () => ctx.onScroll(), focus: () => { ctx.onSelection(view.state.field(identity).ids[view.state.doc.lineAt(view.state.selection.main.head).number - 1]); }, blur: () => { void window.streamAPI?.call('focus', { id: null }); } }),
      EditorView.contentAttributes.of({ 'aria-label': 'stream', spellcheck: 'true', autocapitalize: 'sentences' }),
    ],
  }) });
  return view;
}
