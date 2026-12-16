'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CHAPTER_CHARS_EVENT,
  CHAPTER_TITLE_EVENT,
} from './chapter-title-events';

type DraftSnapshot = {
  title: string;
  body: string;
  bodyCompressed: string | null;
  baseRevision: number;
};

type SaveResult = {
  ok: boolean;
  conflict?: boolean;
  saved: boolean;
  revision: number;
  title: string;
  body: string;
  bodyCompressed: string | null;
  chars: number;
  error?: string;
};

export type DraftBodyField = 'body' | 'body_compressed';
export type DraftSource = 'manual' | 'ai';

export type DraftSourceEvent = {
  field: DraftBodyField;
  source: DraftSource;
  chars: number;
  note: string;
};

const SAVE_DELAY_MS = 160;

function sameDraft(a: DraftSnapshot, b: DraftSnapshot): boolean {
  return (
    a.title === b.title &&
    a.body === b.body &&
    a.bodyCompressed === b.bodyCompressed &&
    a.baseRevision === b.baseRevision
  );
}

export function useChapterDraftSync({
  bookId,
  idx,
  initialTitle,
  initialBody,
  initialBodyCompressed,
  initialRevision,
}: {
  bookId: string;
  idx: number;
  initialTitle: string;
  initialBody: string;
  initialBodyCompressed: string | null;
  initialRevision: number;
}) {
  const [titleDraft, setTitleDraft] = useState(initialTitle);
  const [bodyDraft, setBodyDraft] = useState(initialBody);
  const [bodyCompressedDraft, setBodyCompressedDraft] = useState(initialBodyCompressed ?? '');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);

  const url = `/api/books/${bookId}/chapters/${idx}/draft`;
  const currentRef = useRef<DraftSnapshot>({
    title: initialTitle,
    body: initialBody,
    bodyCompressed: initialBodyCompressed,
    baseRevision: initialRevision,
  });
  const savedRef = useRef<DraftSnapshot>({
    title: initialTitle,
    body: initialBody,
    bodyCompressed: initialBodyCompressed,
    baseRevision: initialRevision,
  });
  const revisionRef = useRef(initialRevision);
  const dirtyRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const savingRef = useRef(false);
  const pendingRef = useRef(false);
  const composingRef = useRef(false);
  const conflictRef = useRef(false);
  const sourceEventsRef = useRef<DraftSourceEvent[]>([]);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const saveNow = useCallback(async () => {
    clearTimer();
    if (conflictRef.current || !dirtyRef.current || composingRef.current) return;
    if (savingRef.current) {
      pendingRef.current = true;
      return;
    }
    if (sameDraft(currentRef.current, savedRef.current)) return;

    savingRef.current = true;
    setSaving(true);
    setError(null);

    const snapshot: DraftSnapshot = {
      ...currentRef.current,
      baseRevision: revisionRef.current,
    };

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...snapshot, sourceEvents: sourceEventsRef.current }),
        keepalive: true,
      });
      const result = (await response.json()) as SaveResult;

      if (result.conflict) {
        conflictRef.current = true;
        setConflict(true);
        setError('版本冲突：当前草稿已保留，请刷新后处理');
        return;
      }

      if (!response.ok || !result.ok) {
        setError(result.error ?? '保存失败');
        return;
      }

      sourceEventsRef.current = [];
      revisionRef.current = result.revision;
      savedRef.current = {
        title: result.title,
        body: result.body,
        bodyCompressed: result.bodyCompressed,
        baseRevision: result.revision,
      };
      currentRef.current = {
        ...currentRef.current,
        baseRevision: result.revision,
      };
      const nextDirty = !sameDraft(currentRef.current, savedRef.current);
      dirtyRef.current = nextDirty;
      setDirty(nextDirty);
    } catch {
      setError('保存失败，请检查网络');
    } finally {
      savingRef.current = false;
      setSaving(false);

      if (pendingRef.current) {
        pendingRef.current = false;
        window.setTimeout(() => void saveNow(), 0);
      }
    }
  }, [clearTimer, url]);

  const scheduleSave = useCallback(() => {
    clearTimer();
    if (conflictRef.current || composingRef.current) return;
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void saveNow();
    }, SAVE_DELAY_MS);
  }, [clearTimer, saveNow]);

  const markDirty = useCallback(() => {
    if (conflictRef.current) return;
    const next = !sameDraft(currentRef.current, savedRef.current);
    dirtyRef.current = next;
    setDirty(next);

    window.dispatchEvent(
      new CustomEvent(CHAPTER_CHARS_EVENT, {
        detail: {
          bookId,
          idx,
          chars: currentRef.current.body.replace(/\s/g, '').length,
        },
      }),
    );

    scheduleSave();
  }, [bookId, idx, scheduleSave]);

  const updateTitle = useCallback(
    (title: string) => {
      currentRef.current = { ...currentRef.current, title };
      setTitleDraft(title);
      window.dispatchEvent(
        new CustomEvent(CHAPTER_TITLE_EVENT, {
          detail: { bookId, idx, title },
        }),
      );
      markDirty();
    },
    [bookId, idx, markDirty],
  );

  const updateBody = useCallback(
    (field: DraftBodyField, value: string, source: DraftSource = 'manual') => {
      const snapshotKey: keyof DraftSnapshot = field === 'body' ? 'body' : 'bodyCompressed';
      const before = String(currentRef.current[snapshotKey] ?? '');
      const added = value.replace(/\s/g, '').length - before.replace(/\s/g, '').length;

      if (added > 0) {
        sourceEventsRef.current.push({
          field,
          source,
          chars: added,
          note: source === 'ai' ? 'AI 写入正文' : '人工输入',
        });
      }

      currentRef.current = { ...currentRef.current, [snapshotKey]: value };
      if (field === 'body') setBodyDraft(value);
      else setBodyCompressedDraft(value);
      markDirty();
    },
    [markDirty],
  );

  const applyAiBody = useCallback(
    (field: DraftBodyField, value: string, note = 'AI 写入正文') => {
      const snapshotKey: keyof DraftSnapshot = field === 'body' ? 'body' : 'bodyCompressed';
      const before = String(currentRef.current[snapshotKey] ?? '');
      const added = value.replace(/\s/g, '').length - before.replace(/\s/g, '').length;

      if (added > 0) {
        sourceEventsRef.current.push({ field, source: 'ai', chars: added, note });
      }

      currentRef.current = { ...currentRef.current, [snapshotKey]: value };
      if (field === 'body') setBodyDraft(value);
      else setBodyCompressedDraft(value);
      markDirty();
    },
    [markDirty],
  );

  const setComposing = useCallback(
    (composing: boolean) => {
      composingRef.current = composing;
      if (!composing) markDirty();
    },
    [markDirty],
  );

  const flushBeacon = useCallback(() => {
    clearTimer();
    if (conflictRef.current || savingRef.current) return;
    if (sameDraft(currentRef.current, savedRef.current)) return;

    const snapshot: DraftSnapshot = {
      ...currentRef.current,
      baseRevision: revisionRef.current,
    };
    const payload = JSON.stringify({ ...snapshot, sourceEvents: sourceEventsRef.current });

    if (typeof navigator !== 'undefined' && navigator.sendBeacon) {
      navigator.sendBeacon(url, new Blob([payload], { type: 'application/json' }));
    } else {
      void fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        keepalive: true,
      });
    }

    savedRef.current = snapshot;
    currentRef.current = snapshot;
    sourceEventsRef.current = [];
    dirtyRef.current = false;
    setDirty(false);
  }, [clearTimer, url]);

  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === 'hidden') flushBeacon();
    };
    const onPageHide = () => flushBeacon();

    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', onPageHide);
      flushBeacon();
    };
  }, [flushBeacon]);

  const applyExternalBodyCompressed = useCallback(
    (value: string | null) => {
      const next = value ?? '';
      currentRef.current = { ...currentRef.current, bodyCompressed: next };
      savedRef.current = { ...savedRef.current, bodyCompressed: next };
      setBodyCompressedDraft(next);
      const nextDirty = !sameDraft(currentRef.current, savedRef.current);
      dirtyRef.current = nextDirty;
      setDirty(nextDirty);
    },
    [],
  );

  return {
    titleDraft,
    bodyDraft,
    bodyCompressedDraft,
    dirty,
    saving,
    error,
    conflict,
    chars: bodyDraft.replace(/\s/g, '').length,
    compressedChars: bodyCompressedDraft.replace(/\s/g, '').length,
    updateTitle,
    updateBody,
    applyAiBody,
    applyExternalBodyCompressed,
    setComposing,
    saveNow,
  };
}
