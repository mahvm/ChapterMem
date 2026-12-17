'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  loadReadAloudPreferences,
  splitReadAloudSentences,
  type ReadAloudPreferences,
} from './read-aloud-preferences';

export function useBrowserReadAloud(onFinish?: () => void) {
  const [supported, setSupported] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [paused, setPaused] = useState(false);
  const [sentences, setSentences] = useState<string[]>([]);
  const [sentenceIndex, setSentenceIndex] = useState(-1);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [preferences, setPreferences] = useState<ReadAloudPreferences>(
    DEFAULT_PREFERENCES,
  );
  const queueRef = useRef<string[]>([]);
  const indexRef = useRef(-1);
  const playingRef = useRef(false);
  const preferencesRef = useRef(preferences);
  const onFinishRef = useRef(onFinish);

  useEffect(() => {
    onFinishRef.current = onFinish;
  }, [onFinish]);

  useEffect(() => {
    setSupported(typeof window !== 'undefined' && 'speechSynthesis' in window);
    setPreferences(loadReadAloudPreferences());
  }, []);

  useEffect(() => {
    preferencesRef.current = preferences;
  }, [preferences]);

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const updateVoices = () => setVoices(window.speechSynthesis.getVoices());
    updateVoices();
    window.speechSynthesis.addEventListener('voiceschanged', updateVoices);
    return () => window.speechSynthesis.removeEventListener('voiceschanged', updateVoices);
  }, []);

  const stop = useCallback(() => {
    playingRef.current = false;
    queueRef.current = [];
    indexRef.current = -1;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeaking(false);
    setPaused(false);
    setSentenceIndex(-1);
  }, []);

  const speakAt = useCallback((index: number) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const queue = queueRef.current;
    if (!playingRef.current || index < 0 || index >= queue.length) return;

    indexRef.current = index;
    setSentenceIndex(index);

    const utterance = new SpeechSynthesisUtterance(queue[index]);
    const prefs = preferencesRef.current;
    utterance.lang = 'zh-CN';
    utterance.rate = prefs.rate;
    utterance.pitch = prefs.pitch;
    utterance.volume = prefs.volume;

    const voice = prefs.voiceURI
      ? voices.find((item) => item.voiceURI === prefs.voiceURI)
      : voices.find((item) => /zh[-_]?CN|zh[-_]?Hans/i.test(`${item.lang} ${item.name}`));
    if (voice) utterance.voice = voice;

    utterance.onend = () => {
      if (!playingRef.current) return;
      if (indexRef.current === index && index + 1 < queueRef.current.length) {
        speakAt(index + 1);
      } else if (indexRef.current === index) {
        playingRef.current = false;
        setSpeaking(false);
        setPaused(false);
        setSentenceIndex(-1);
        onFinishRef.current?.();
      }
    };
    utterance.onerror = () => {
      if (!playingRef.current) return;
      playingRef.current = false;
      setSpeaking(false);
      setPaused(false);
      setSentenceIndex(-1);
    };

    window.speechSynthesis.speak(utterance);
  }, [voices]);

  const start = useCallback(
    (text: string) => {
      const parts = splitReadAloudSentences(text);
      if (parts.length === 0) return;

      stop();
      queueRef.current = parts;
      setSentences(parts);
      playingRef.current = true;
      setSpeaking(true);
      setPaused(false);
      speakAt(0);
    },
    [speakAt, stop],
  );

  const pause = useCallback(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.pause();
    setPaused(true);
  }, []);

  const resume = useCallback(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.resume();
    setPaused(false);
  }, []);

  const next = useCallback(() => {
    if (!speaking) return;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    speakAt(Math.min(queueRef.current.length - 1, indexRef.current + 1));
  }, [speakAt, speaking]);

  const previous = useCallback(() => {
    if (!speaking) return;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    speakAt(Math.max(0, indexRef.current - 1));
  }, [speakAt, speaking]);

  const updatePreferences = useCallback((value: ReadAloudPreferences) => {
    preferencesRef.current = value;
    setPreferences(value);
  }, []);

  useEffect(() => () => {
    playingRef.current = false;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  return {
    supported,
    speaking,
    paused,
    sentences,
    sentenceIndex,
    voices,
    preferences,
    start,
    stop,
    pause,
    resume,
    next,
    previous,
    updatePreferences,
  };
}

const DEFAULT_PREFERENCES = {
  autoNext: true,
  rate: 1,
  pitch: 1,
  volume: 1,
  voiceURI: null,
} satisfies ReadAloudPreferences;
