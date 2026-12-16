'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CHAPTER_TITLE_EVENT } from './chapter-title-events';

type DraftSnapshot = {
  title: string;
  body: string;
  baseRevision: number;
};

type SaveResult = {
  ok: boolean;
  conflict?: boolean;
  saved: boolean;
  revision: number;
  title: string;
  body: string;
  chars: number;
  error?: string;
};

const SAVE_DELAY_MS = 160;

function sameDraft(a: DraftSnapshot, b: DraftSnapshot): boolean {
  return a.title === b.title && a.body === b.body && a.baseRevision === b.baseRevision;
}

export function useChapterDraftSync({
  bookId,
  idx,
  initialTitle,
  initialBody,
  initialRevision,
}: {
  bookId: string;
  idx: number;
  initialTitle: string;
  initialBody: string;
  initialRevision: number;
}) {
  const [titleDraft, setTitleDraft] = useState(initialTitle);
  const [bodyDraft, setBodyDraft] = useState(initialBody);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);

  const url = `/api/books/${bookId}/chapters/${idx}/draft`;
  const currentRef = useRef<DraftSnapshot>({
    title: initialTitle,
    body: initialBody,
    baseRevision: initialRevision,
  });
  const savedRef = useRef<DraftSnapshot>({
    title: initialTitle,
    body: initialBody,
    baseRevision: initialRevision,
  });
  const revisionRef = useRef(initialRevision);
  const dirtyRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const savingRef = useRef(false);
  const pendingRef = useRef(false);
  const composingRef = useRef(false);
  const conflictRef = useRef(false);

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
        body: JSON.stringify(snapshot),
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

      revisionRef.current = result.revision;
      savedRef.current = {
        title: result.title,
        body: result.body,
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
    scheduleSave();
  }, [scheduleSave]);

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
    (body: string) => {
      currentRef.current = { ...currentRef.current, body };
      setBodyDraft(body);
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
    const payload = JSON.stringify(snapshot);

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

  return {
    titleDraft,
    bodyDraft,
    dirty,
    saving,
    error,
    conflict,
    chars: bodyDraft.replace(/\s/g, '').length,
    updateTitle,
    updateBody,
    setComposing,
    saveNow,
  };
}
