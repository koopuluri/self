'use client';
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { history } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { editorHistory, makeEditor, remote, sync, type EditorContext } from '../lib/editor';
import { streamSelectAll } from '../lib/beat-selection';
import { closeBlock, openFileOrBrowser } from '../lib/block-viewer';
import { mergeEmbeds } from '../lib/merge-embeds';
import { identity, setIdentity } from '../lib/identity';
import { revealDelta, snapshotEdit } from '../lib/message-scroll';
import { marginRows } from '../lib/margin-rows';
import type { Reply, Snapshot, StreamEvent, ThreadCard } from '../lib/types';

type Invitation = { source: number; slot: number; follow: boolean; delivering?: boolean };
const invitationKey = 'stream.reply-invitation';

function RoutingRow() {
  return <div className="thread-row" role="status">
    <div className="thread-title">
      <MarginLabel title="deciding if new / existing thread..." />
      <span className="thread-indicator thread-spinner" aria-hidden="true" />
    </div>
  </div>;
}

// Only fade a title when it actually runs out of room, including on hover.
function MarginLabel({ title }: { title: string }) {
  const label = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const clip = label.current!, text = clip.firstElementChild!;
    const measure = () => clip.toggleAttribute('data-overflow', text.getBoundingClientRect().width > clip.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(clip); observer.observe(text);
    return () => observer.disconnect();
  }, [title]);
  return <span className="thread-label" ref={label}><span>{title}</span></span>;
}

export default function Stream() {
  const host = useRef<HTMLDivElement>(null), view = useRef<EditorView|null>(null), context = useRef<EditorContext|null>(null);
  const revisions = useRef({ local: 0, saved: 0 }), base = useRef<Snapshot|null>(null), saving = useRef<Promise<void>|null>(null), saveTimer = useRef<ReturnType<typeof setTimeout>|null>(null);
  const returnFrame = useRef(0);
  const [away, setAway] = useState(false);
  const waiting = useRef<Invitation | null>(null);
  const submitting = useRef(new Set<{ source: number; slot: number }>());
  const submissionQueue = useRef(Promise.resolve());
  const awayRef = useRef(false), initialized = useRef(false);
  const scrollFrame = useRef(0);
  const [ready, setReady] = useState(false), [notice, setNotice] = useState('');
  const [dragging, setDragging] = useState(false);
  const [rows, dispatchRows] = useReducer(marginRows, []);
  const [sending, setSending] = useState<Invitation[]>([]);
  // The local row appears on Enter, before even the document save. The mailbox
  // takes over once prompt() has published its durable routing row.
  const localRouting = sending.filter(entry => !rows.some(({ card }) => card.id === `routing-${entry.source}`));
  const visibleRows = rows.filter(row => row.exit !== 'hidden');
  const processing = localRouting.length + visibleRows.filter(({ card, removed }) => !removed && ['routing', 'running', 'queued'].includes(card.state)).length;
  async function archiveThread(card: ThreadCard) {
    dispatchRows({ type: 'archive', id: card.id });
    try {
      const state = view.current?.state;
      const focusedBeatId = state?.field(identity).ids[state.doc.lineAt(state.selection.main.head).number - 1] ?? null;
      await call('archiveThread', { threadId: card.id,
        click: { at: new Date().toISOString(), runStateAtClick: card.state, focusedBeatId } });
    } catch (e) {
      dispatchRows({ type: 'restore', id: card.id });
      error(e);
    }
  }
  const threadAction = useRef(false);
  async function revealSelection(target: { threadId: string } | { id: number }) {
    const cm = view.current;
    if (!cm || threadAction.current) return;
    threadAction.current = true;
    try {
      const bounds = cm.scrollDOM.getBoundingClientRect();
      const visible = Array.from(cm.contentDOM.querySelectorAll<HTMLElement>('threadId' in target ? '.bubble-block.user' : '.bubble-block.assistant')).filter(node => {
        const rect = node.querySelector('.message-text')?.getBoundingClientRect();
        return rect && ('threadId' in target ? rect.top >= bounds.top + 48 && rect.bottom <= bounds.bottom : rect.bottom > bounds.top && rect.top < bounds.bottom);
      }).map(node => Number(node.dataset.beat));
      const line = cm.state.doc.lineAt(cm.state.selection.main.head);
      const writingSlot = cm.state.selection.main.empty && !line.length
        ? cm.state.field(identity).ids[line.number - 1] : null;
      await flush();
      const revision = revisions.current.local;
      const { first, result, slot, existing, notice } = 'threadId' in target
        ? await call('showThread', { ...target, visible, writingSlot })
        : await call('showResponse', { ...target, visible });
      if (revision !== revisions.current.local) return;
      if (notice) { setNotice(notice); return; }
      if (existing) {
        const highlight = () => {
          const frame = cm.contentDOM.querySelector(`.beat-block[data-beat="${result}"] .block-frame`);
          frame?.animate([{ boxShadow: '0 0 0 2px #79b3cc' }, { boxShadow: '0 0 0 2px transparent' }], { duration: 900 });
        };
        if (visible.includes(result)) highlight(); else revealMessage(cm, result, highlight);
        return;
      }
      const focusSlot = () => {
        if (revision !== revisions.current.local) return;
        const next = cm.state.field(identity).ids.indexOf(slot);
        if (next < 0) return;
        cm.dispatch({ selection: { anchor: cm.state.doc.line(next + 1).to } });
        cm.focus();
      };
      revealMessage(cm, first, async () => {
        if ('id' in target && revision === revisions.current.local) {
          const ask = cm.contentDOM.querySelector(`.bubble-block.user[data-beat="${target.id}"] .message-text`)?.getBoundingClientRect();
          const screen = cm.scrollDOM.getBoundingClientRect();
          if (!ask || ask.top < screen.top || ask.bottom > screen.bottom) {
            try {
              const recap = await call('recapResponse', { id: target.id, result });
              if (revision !== revisions.current.local) return;
              if (recap != null) { revealMessage(cm, recap, focusSlot, true); return; }
            } catch (e) { error(e); }
          }
        }
        focusSlot();
      }, first !== result);
    } catch (e) { error(e); }
    finally { threadAction.current = false; }
  }
  const error = (e: unknown) => setNotice(e instanceof Error ? e.message : String(e));
  function apply(snapshot?: Snapshot) {
    const cm = view.current, ctx = context.current; if (!snapshot || !cm || !ctx) return;
    if (revisions.current.local !== revisions.current.saved) return;
    const old = cm.state.field(identity), ids = snapshot.beats.map(b => b.id);
    const doc = snapshot.beats.map(b => b.text).join('\n');
    const same = base.current?.hash === snapshot.hash && old.nextId === snapshot.nextId &&
      ids.length === old.ids.length && ids.every((id, i) => old.ids[i] === id);
    const added = newMessage(snapshot, ctx);
    ctx.beats = snapshot.beats;
    ctx.byId = new Map(snapshot.beats.map(b => [b.id, b]));
    base.current = snapshot;
    if (same || doc === cm.state.doc.toString() && ids.length === old.ids.length && ids.every((id, i) => old.ids[i] === id) && old.nextId === snapshot.nextId) {
      cm.dispatch({ effects: sync.of(), annotations: remote });
    } else {
      const position = (pos: number) => {
        const line = cm.state.doc.lineAt(pos), index = ids.indexOf(old.ids[line.number - 1]);
        const row = index < 0 ? Math.min(line.number - 1, ids.length - 1) : index;
        return snapshot.beats.slice(0, row).reduce((n, beat) => n + beat.text.length + 1, 0)
          + Math.min(pos - line.from, snapshot.beats[row].text.length);
      };
      const { anchor, head } = cm.state.selection.main;
      const change = viewportEdit(cm, doc);
      cm.dispatch({ changes: change.changes, selection: { anchor: position(anchor), head: position(head) },
        effects: [...change.effects, setIdentity.of({ ids, nextId: snapshot.nextId, retired: snapshot.retired }), sync.of(), editorHistory.reconfigure([])], annotations: remote });
      cm.dispatch({ effects: editorHistory.reconfigure(history()), annotations: remote });
    }
    if (added !== undefined) revealMessage(cm, added);
  }
  function viewportEdit(cm: EditorView, next: string) {
    const changes = cm.state.changes(snapshotEdit(cm.state.doc.toString(), next));
    const anchor = cm.scrollSnapshot().map(changes);
    return { changes, effects: anchor ? [anchor] : [] };
  }
  function newMessage(snapshot: Snapshot, ctx: EditorContext) {
    // Explicit thread selection reveals its result and then focuses its slot.
    // A writer who left a pending invitation shouldn't be pulled back to it.
    if (threadAction.current) return;
    const index = snapshot.beats.findLastIndex(b => b.bubble?.role === 'assistant' && b.bubble.source !== 'thread-recap' && ctx.byId.get(b.id)?.bubble?.role !== 'assistant');
    if (index < 0) return;
    const invite = waiting.current;
    if (invite && !invite.follow && snapshot.beats[index - 1]?.id === invite.source) return;
    return snapshot.beats[index].id;
  }
  async function receive(result: Reply|null) { if (result?.snapshot) apply(result.snapshot); return result?.value; }
  async function call(method: string, args: any = {}) { const result = await window.streamAPI!.call(method, args); return receive(result); }
  async function flush() {
    if (saving.current) return saving.current;
    if (revisions.current.local === revisions.current.saved) return;
    saving.current = (async () => {
      while (revisions.current.local !== revisions.current.saved) {
        const revision = revisions.current.local, state = view.current!.state;
        const { ids, nextId, retired, origins } = state.field(identity);
        const rows = ids.map((id, i) => ({ id, text: state.doc.line(i + 1).text }));
        let reply;
        try {
          reply = await window.streamAPI!.call('document', {
            baseHash: base.current!.hash, baseNextId: base.current!.nextId, rows, nextId, retired, origins,
          });
        } catch (failure) {
          if (!(failure instanceof Error) || !failure.message.includes('changed outside this editor')) throw failure;
          const snapshot: Snapshot = (await window.streamAPI!.call('snapshot')).value;
          const cm = view.current!, current = cm.state, local = current.field(identity);
          const merged = mergeEmbeds(base.current!, snapshot, local, current.doc.toString().split('\n'));
          if (!merged) throw failure;
          const position = (pos: number) => {
            const line = current.doc.lineAt(pos);
            const index = merged.identity.ids.indexOf(merged.remap(local.ids[line.number - 1]));
            return merged.rows.slice(0, index).reduce((n, b) => n + b.text.length + 1, 0) + pos - line.from;
          };
          for (const entry of new Set([...submitting.current, ...(waiting.current ? [waiting.current] : [])])) {
            entry.source = merged.remap(entry.source); entry.slot = merged.remap(entry.slot);
          }
          if (waiting.current) setInvitation(waiting.current);
          const { anchor, head } = current.selection.main;
          const ctx = context.current!;
          const added = newMessage(snapshot, ctx);
          ctx.beats = snapshot.beats; ctx.byId = new Map(snapshot.beats.map(b => [b.id, b]));
          base.current = snapshot;
          const change = viewportEdit(cm, merged.rows.map(b => b.text).join('\n'));
          cm.dispatch({ changes: change.changes,
            selection: { anchor: position(anchor), head: position(head) },
            effects: [...change.effects, setIdentity.of(merged.identity), sync.of(), editorHistory.reconfigure([])], annotations: remote });
          cm.dispatch({ effects: editorHistory.reconfigure(history()), annotations: remote });
          if (added !== undefined) revealMessage(cm, added);
          continue;
        }
        base.current = reply.snapshot!;
        revisions.current.saved = revision;
        apply(reply.snapshot);
      }
    })();
    try { await saving.current; } catch (e) { error(e); throw e; } finally { saving.current = null; }
  }
  function openSlot(entry: Invitation) {
    const state = view.current?.state;
    if (!state) return false;
    const ids = state.field(identity).ids, i = ids.indexOf(entry.source);
    return i >= 0 && ids[i + 1] === entry.slot && !state.doc.line(i + 2).length;
  }
  function setInvitation(entry: Invitation | null) {
    waiting.current = entry;
    if (entry) sessionStorage.setItem(invitationKey, JSON.stringify({ source: entry.source, slot: entry.slot }));
    else sessionStorage.removeItem(invitationKey);

  }
  function changed(cm: EditorView) {
    const entry = waiting.current;
    if (entry) {
      const line = cm.state.doc.lineAt(cm.state.selection.main.head);
      const slotIndex = cm.state.field(identity).ids.indexOf(entry.slot);
      const writingBeyondSlot = line.number - 1 > slotIndex && line.length > 0;
      if (!openSlot(entry) || writingBeyondSlot) setInvitation(null);
    }
    revisions.current.local++;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => { void flush().catch(() => {}); }, 350);
  }
  function focus(id: number) {
    const ctx = context.current; if (!ctx) return;
    void call('focus', { id }).catch(error);
  }
  function goTo(id: number, takeFocus = true, align: 'center' | 'start' | 'nearest' = 'center') {
    const cm = view.current, ctx = context.current; if (!cm || !ctx) return;
    cancelReturn();
    const index = cm.state.field(identity).ids.indexOf(id);
    if (index < 0) return;
    const beat = ctx.byId.get(id);
    const line = cm.state.doc.line(index + 1);
    cm.dispatch({ selection: { anchor: line.to }, effects: EditorView.scrollIntoView(line.from, { y: align, yMargin: 48 }) });
    if (takeFocus && (!beat || beat.kind === 'text' || index === cm.state.doc.lines - 1)) cm.focus();
    focus(id);
  }
  function leave(id: number) {
    const cm = view.current!, ids = cm.state.field(identity).ids;
    const next = id >= 0 && ids.slice(ids.indexOf(id) + 1).find(next => !context.current!.byId.get(next) || context.current!.byId.get(next)!.kind === 'text');
    goTo(typeof next === 'number' ? next : ids.at(-1)!, true, 'nearest');
  }
  async function entered(id: number, content: string) {
    if (!content.startsWith('/')) return;
    const cm = view.current!;
    const slot = cm.state.field(identity).ids[cm.state.doc.lineAt(cm.state.selection.main.head).number - 1];
    const entry: Invitation = { source: id, slot, follow: true };
    setInvitation(entry);
    submitting.current.add(entry);
    setSending(current => [...current, entry]);
    const text = content.slice(1).replaceAll('\u2028', '\n');
    const submit = submissionQueue.current.then(async () => {
      await flush();
      await call('prompt', { text, bubble: true, sourceBeatId: entry.source, slot: entry.slot, sourceText: content });
      setSending(current => current.filter(row => row !== entry));
      if (waiting.current === entry) {
        const state = await call('replyState', { source: entry.source });
        if (state) await updateReply(state);
        else if (waiting.current === entry) setInvitation(null);
      }
    });
    submissionQueue.current = submit.catch(e => {
      setSending(current => current.filter(row => row !== entry));
      if (waiting.current === entry) setInvitation(null);
      error(e);
    });
    try { await submissionQueue.current; } finally { submitting.current.delete(entry); }
  }
  async function updateReply(event: StreamEvent) {
    const entry = waiting.current;
    if (!entry || event.id !== entry.source || entry.delivering || event.phase === 'working') return;
    if (event.phase === 'done' || !openSlot(entry)) {
      setInvitation(null);
      return;
    }
    if (event.phase !== 'ready' || !event.chatId) return;
    entry.delivering = true;
    try {
      await flush();
      if (waiting.current === entry && openSlot(entry)) {
        await call('deliver', { chatId: event.chatId, messageIndex: event.messageIndex, after: entry.source, slot: entry.slot });
      }
    } finally {
      if (waiting.current === entry) setInvitation(null);
    }
  }
  async function recordVisit(url: string): Promise<number> {
    return receive(await window.streamAPI!.openBrowser(url));
  }
  async function openBlock(id: number, fromStream = false) {
    await flush();
    let beat = context.current?.byId.get(id);
    if (!beat) { apply(await call('snapshot')); beat = context.current?.byId.get(id); }
    if (!beat || !['document','browser'].includes(beat.kind)) return;
    let latest = fromStream && beat.kind === 'browser' && beat.url ? await recordVisit(beat.url) : id;
    focus(latest);
    await openFileOrBrowser(beat, () => { leave(latest); }, async url => {
      latest = await recordVisit(url);
      focus(latest);
    });
  }
  async function link(href: string) {
    try {
      const url = new URL(href);
      if (!['http:', 'https:'].includes(url.protocol)) return;
      const beat = /^(?:www\.)?koopuluri\.com$/.test(url.hostname) && /^\/stream\/(\d+)\/?$/.exec(url.pathname);
      await flush();
      if (beat) {
        const found = await call('resolve', { id: Number(beat[1]) });
        if (found.status === 'live') goTo(found.beat.id);
        else setNotice(found.status === 'deleted' ? 'That beat was deleted.' : 'Unknown beat.');
      } else {
        const id = await recordVisit(url.href);
        await openBlock(id);
      }
    } catch (e) { error(e); }
  }
  function onScroll() {
    if (!scrollFrame.current) scrollFrame.current = requestAnimationFrame(measureScroll);
  }
  function measureScroll() {
    scrollFrame.current = 0;
    const cm = view.current; if (!cm) return;
    const scroller = cm.scrollDOM;
    const bounds = scroller.getBoundingClientRect();
    const lastBeat = cm.lineBlockAt(cm.state.doc.length);
    const documentTop = cm.documentTop;
    // Limit native scrolling via the trailing space, not wheel interception.
    // Leave a line of context below the top fade, including the inter-beat gap.
    const contextHeight = 48 + cm.defaultLineHeight * 2;
    const room = Math.max(0, Math.floor(scroller.clientHeight - lastBeat.height - contextHeight));
    const tail = `${room}px`;
    if (cm.dom.style.getPropertyValue('--tail-room') !== tail) cm.dom.style.setProperty('--tail-room', tail);
    const isAway = documentTop + lastBeat.top >= bounds.bottom || documentTop + lastBeat.bottom <= bounds.top;
    if (awayRef.current !== isAway) {
      awayRef.current = isAway;
      setAway(isAway);
    }
  }
  function cancelReturn() {
    cancelAnimationFrame(returnFrame.current);
    returnFrame.current = 0;
  }
  function revealMessage(cm: EditorView, id: number, finish = () => {}, startAtRecap = false) {
    cancelReturn();
    returnFrame.current = requestAnimationFrame(() => {
      returnFrame.current = 0;
      const scroller = cm.scrollDOM;
      const writingRoom = 3 * parseFloat(getComputedStyle(document.documentElement).fontSize);
      const destination = () => {
        const index = cm.state.field(identity).ids.indexOf(id);
        if (index < 0) return scroller.scrollTop;
        const bounds = scroller.getBoundingClientRect();
        const node = cm.contentDOM.querySelector(`.beat-block[data-beat="${id}"]`);
        const frame = node?.querySelector('.block-frame');
        let top: number, bottom: number;
        if (node && frame) {
          // Include reactions above the frame, not the gap beneath it.
          top = node.getBoundingClientRect().top; bottom = frame.getBoundingClientRect().bottom;
        } else {
          const block = cm.lineBlockAt(cm.state.doc.line(index + 1).from);
          top = cm.documentTop + block.top; bottom = cm.documentTop + block.bottom;
        }
        if (startAtRecap) return scroller.scrollTop + top - bounds.top - 48;
        const next = index + 2 <= cm.state.doc.lines ? cm.state.doc.line(index + 2) : null;
        const room = next && !next.length
          ? Math.max(writingRoom, cm.documentTop + cm.lineBlockAt(next.from).top + cm.defaultLineHeight - bottom)
          : 0;
        return scroller.scrollTop + revealDelta(top, bottom, bounds.top, bounds.bottom, room);
      };
      if (Math.abs(destination() - scroller.scrollTop) <= 0.5) { finish(); return; }
      animateScroll(cm, destination, finish);
    });
  }
  function returnToLatest() {
    const cm = view.current;
    if (!cm) return;
    animateScroll(cm, () => cm.scrollDOM.scrollHeight - cm.scrollDOM.clientHeight, () => {
      const end = cm.state.doc.length;
      cm.dispatch({ selection: { anchor: end }, effects: EditorView.scrollIntoView(end, { y: 'nearest', yMargin: 48 }) });
      cm.focus();
    });
  }
  function animateScroll(cm: EditorView, destination: () => number, finish: () => void) {
    cancelReturn();
    const scroller = cm.scrollDOM;
    let start = scroller.scrollTop, startTime = performance.now(), previous = destination();
    const travelTime = (pixels: number) => Math.min(1050, 350 + 140 * Math.log1p(Math.abs(pixels) / scroller.clientHeight));
    let duration = travelTime(previous - start), settling = false;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const step = (now: number) => {
      // CodeMirror refines offscreen beat heights as they enter the viewport.
      const target = destination();
      if (Math.abs(target - previous) > scroller.clientHeight / 2) {
        // A newly mounted reply can be many screens taller than its estimate.
        // Ease the remaining distance rather than jumping to the new endpoint.
        start = scroller.scrollTop; startTime = now; duration = travelTime(target - start);
      }
      previous = target;
      const t = reducedMotion ? 1 : Math.min(1, Math.max(0, (now - startTime) / duration));
      // Peak speed at two thirds of the trip, with zero velocity at both ends.
      const progress = t ** 3 * (4 - 3 * t);
      scroller.scrollTop = start + (target - start) * progress;
      if (t < 1 || !settling) {
        // Give CodeMirror a layout frame at the endpoint, even without motion.
        settling = t === 1;
        returnFrame.current = requestAnimationFrame(step);
      } else {
        returnFrame.current = 0;
        finish();
      }
    };
    returnFrame.current = requestAnimationFrame(step);
  }
  async function attach(files?: File[]) {
    try {
      await flush();
      const reply = files ? await window.streamAPI!.importFiles(files) : await window.streamAPI!.pickFiles();
      const ids = await receive(reply);
      if (ids?.length) {
        goTo(view.current!.state.field(identity).ids.at(-1)!, true, 'nearest');
      }
    }
    catch (e) { error(e); }
  }
  useEffect(() => {
    if (initialized.current) return; initialized.current = true;
    let responseTimer: ReturnType<typeof setInterval> | undefined;
    let disposed = false, unsubscribe: (() => void)|undefined;
    if (!window.streamAPI) { setNotice('Open stream in the desktop app to use your local files.'); return; }
    void (async () => {
      try {
        const { value } = await window.streamAPI!.call('load'); if (disposed) return;
        const snapshot: Snapshot = value.snapshot;
        base.current = snapshot;
        dispatchRows({ type: 'sync', cards: value.cards ?? [] });
        const ctx: EditorContext = {
          beats: snapshot.beats, byId: new Map(snapshot.beats.map(b => [b.id, b])), initial: { ids: snapshot.beats.map(b => b.id), nextId: snapshot.nextId, retired: snapshot.retired },
          responseStates: {}, showResponse: id => { void revealSelection({ id }); },
          onChange: changed, onSelection: focus, onScroll, entered, leave, link,
          openBlock: id => { void openBlock(id, true).catch(error); },
          open: id => { void window.streamAPI!.openAsset(id).then(message => { if (message) setNotice(message); }); },

        };
        context.current = ctx; view.current = makeEditor(host.current!, ctx); setReady(true);
        let refreshing = false;
        const refreshButtons = async () => {
          const cm = view.current;
          if (!cm || disposed || refreshing || document.hidden) return;
          const ids = Array.from(cm.contentDOM.querySelectorAll<HTMLElement>('.bubble-block.user:not(.redacted)'))
            .map(node => Number(node.dataset.beat));
          refreshing = true;
          try {
            const states = ids.length ? await call('responseStates', { ids }) : {};
            if (!disposed && JSON.stringify(ctx.responseStates) !== JSON.stringify(states)) {
              ctx.responseStates = states; cm.dispatch({ effects: sync.of(), annotations: remote });
            }
          } catch (e) { if (!disposed) error(e); }
          finally { refreshing = false; }
        };
        responseTimer = setInterval(() => void refreshButtons(), 900);
        void refreshButtons();
        requestAnimationFrame(() => goTo(view.current!.state.field(identity).ids.at(-1)!, true, 'start'));
        unsubscribe = window.streamAPI!.onEvent(event => {
          if (event.snapshot) apply(event.snapshot);
          if (event.event === 'select-all' && !streamSelectAll(view.current)) document.execCommand('selectAll');
          if (event.event === 'open-threads') dispatchRows({ type: 'sync', cards: event.cards ?? [] });
          if (event.event === 'notice') setNotice(event.message || '');
          if (event.event === 'reply-state') void updateReply(event).catch(error);
          if (event.event === 'open-beat' && event.id !== undefined) { goTo(event.id); }
          if (event.event === 'open-block' && event.id !== undefined && waiting.current?.source === event.source && waiting.current?.follow) void openBlock(event.id).catch(error);
          if (event.event === 'return-to-stream') void closeBlock().catch(error);
          if (event.event === 'before-close') void closeBlock().then(flush).then(() => call('focus', { id: null })).then(() => window.streamAPI!.closeReady()).catch(error);
        });
        const saved = sessionStorage.getItem(invitationKey);
        if (saved) {
          const { source, slot } = JSON.parse(saved);
          const entry = { source, slot, follow: false };
          if (openSlot(entry)) {
            setInvitation(entry);
            const status = await call('replyState', { source });
            if (status) await updateReply(status);
            else if (waiting.current === entry) setInvitation(null);
          } else setInvitation(null);
        }
      } catch (e) { error(e); }
    })();
    const onSelectAll = (event: KeyboardEvent) => {
      if (event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'a' && streamSelectAll(view.current)) {
        event.preventDefault(); event.stopPropagation();
      }
    };
    window.addEventListener('keydown', onSelectAll, true);
    const beforeUnload = (event: BeforeUnloadEvent) => { if (revisions.current.local !== revisions.current.saved) { event.preventDefault(); void flush().catch(() => {}); } };
    window.addEventListener('beforeunload', beforeUnload); window.addEventListener('resize', onScroll);
    const interrupts = ['wheel', 'pointerdown', 'touchstart', 'keydown'] as const;
    const interrupt = (event: Event) => {
      cancelReturn();
      const entry = waiting.current;
      if (entry && event.type !== 'keydown') {
        const beat = event.target instanceof Element && event.target.closest<HTMLElement>('[data-beat]')?.dataset.beat;
        entry.follow = event.type !== 'wheel' && beat === String(entry.slot);
      }
    };
    for (const type of interrupts) window.addEventListener(type, interrupt, { capture: true, passive: true });
    return () => {
      cancelReturn();
      for (const type of interrupts) window.removeEventListener(type, interrupt, true);
      window.removeEventListener('keydown', onSelectAll, true);
      clearInterval(responseTimer); disposed = true; cancelAnimationFrame(scrollFrame.current); scrollFrame.current = 0; unsubscribe?.(); view.current?.destroy(); window.removeEventListener('beforeunload', beforeUnload); window.removeEventListener('resize', onScroll); initialized.current = false; };
  }, []);

  useEffect(() => {
    // Chromium keeps :hover on the last hit target when macOS hides the mouse
    // during typing. Scroll/layout and background updates aren't pointer input.
    const root = document.documentElement;
    const present = (e: PointerEvent) => root.toggleAttribute('data-pointer', e.pointerType !== 'touch');
    const absent = () => root.removeAttribute('data-pointer');
    const editing = (e: Event) => { if (host.current?.contains(e.target as Node)) absent(); };
    window.addEventListener('pointermove', present, true);
    window.addEventListener('pointerdown', present, true);
    root.addEventListener('pointerleave', absent);
    window.addEventListener('blur', absent);
    const editEvents = ['keydown', 'beforeinput', 'compositionstart'] as const;
    for (const type of editEvents) window.addEventListener(type, editing, true);
    return () => {
      window.removeEventListener('pointermove', present, true);
      window.removeEventListener('pointerdown', present, true);
      root.removeEventListener('pointerleave', absent);
      window.removeEventListener('blur', absent);
      for (const type of editEvents) window.removeEventListener(type, editing, true);
      absent();
    };
  }, []);

  return <main onDragOver={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDragging(true); } }} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false); }} onDropCapture={event => {
      if (!event.dataTransfer.files.length) return;
      event.preventDefault(); event.stopPropagation(); setDragging(false);
      void attach([...event.dataTransfer.files]);
    }}>
    <div className="window-drag" aria-hidden="true" />
    {(visibleRows.length > 0 || localRouting.length > 0) && <nav className="thread-margin" aria-label="Open threads">
      {processing > 0 && <div className="thread-summary" role="status" aria-label={`${processing} processing`}>
        {processing}<span className="thread-spinner" aria-hidden="true" />
      </div>}
      <div className="thread-list">
        {localRouting.map(entry => <RoutingRow key={`routing-${entry.source}`} />)}
        {visibleRows.map(({ card, exit }) => {
          if (card.state === 'routing') return <RoutingRow key={card.id} />;
          const paused = card.state === 'paused';
          const active = paused || ['running', 'queued'].includes(card.state);
          const state = paused ? 'paused' : active ? 'working' : card.unread ? 'unread' : card.state;
          const action = active ? 'stop' : 'archive';
          return <div className="thread-row" key={card.id} data-state={state} data-exit={exit} inert={!!exit}
            onAnimationEnd={event => {
              if (event.target === event.currentTarget && event.animationName === 'thread-exit') dispatchRows({ type: 'finish', id: card.id });
            }}>
            <button className="thread-title" title={card.title + ' · ' + card.action}
              aria-label={card.title + ', ' + (paused ? 'paused, waiting to retry automatically' : card.unread ? 'unread result' : card.state.replaceAll('_', ' '))} onClick={() => void revealSelection({ threadId: card.id })}>
              {card.iconSrc?.startsWith("https://pbs.twimg.com/profile_images/") && <img className="thread-icon" src={card.iconSrc} alt="" referrerPolicy="no-referrer" onError={e=>{e.currentTarget.hidden=true;}} />}
              <MarginLabel title={card.title} />
              {(active || card.unread) && <span className={paused ? "thread-indicator thread-pause" : active ? "thread-indicator thread-spinner" : "thread-indicator"} aria-hidden="true" />}
            </button>
            <button className="archive-thread" title={action} aria-label={action + ' ' + card.title}
              onClick={() => active ? void call('stop', { chatId: card.chatId }).catch(error) : void archiveThread(card)}>
              <span>{action}</span>
              <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
                {active ? <rect x="4" y="4" width="8" height="8" rx="1" /> : <path d="M2 3h12v3H2z M3.5 6v7h9V6 M6.5 8.5h3" />}
              </svg>
            </button>
          </div>;
        })}
      </div>
    </nav>}
    <div ref={host} className="editor-host" onClick={event => { const element = (event.target as HTMLElement).closest<HTMLElement>('[data-beat]'); if (element?.dataset.beat) focus(Number(element.dataset.beat)); }} />
    {!ready && <div className="opening">{notice || 'opening your stream…'}</div>}
    {away && <button type="button" className="return-to-latest" aria-label="Return to latest beat" title="Return to latest beat" onClick={returnToLatest}>↓</button>}
    {notice && ready && <div className="notice" role="status"><span>{notice}</span><button onClick={() => setNotice('')} aria-label="Dismiss">×</button></div>}
    {dragging && <div className="drop-overlay">drop it into the stream</div>}
  </main>;
}
