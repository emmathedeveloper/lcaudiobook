import { useCallback, useEffect, useRef, useState } from "react";
import type { TtsBackend, TtsLanguage } from "@shared/live-stream";
import {
  getTtsHealth,
  getTtsLanguages,
  setTtsBackend as requestTtsBackend,
  updateTtsConfig,
} from "@src/lib/live-stream/api";

function messageFromError(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function installedLanguages(languages: TtsLanguage[]): TtsLanguage[] {
  return languages.filter((language) => language.installed !== false);
}

export function useTtsSettings(enabled: boolean) {
  const [backend, setBackend] = useState<TtsBackend | null>(null);
  const [languages, setLanguages] = useState<TtsLanguage[]>([]);
  const [targetLang, setTargetLang] = useState("");
  const [ttsFolder, setTtsFolder] = useState("");
  const [speakingRate, setSpeakingRate] = useState(1);
  const [isLoading, setIsLoading] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loadRequestRef = useRef(0);

  const loadSettings = useCallback(async (): Promise<void> => {
    const requestId = ++loadRequestRef.current;
    setIsLoading(true);
    setError(null);
    try {
      const [languageResponse, health] = await Promise.all([
        getTtsLanguages(),
        getTtsHealth(),
      ]);
      if (requestId !== loadRequestRef.current) {
        return;
      }
      setBackend(languageResponse.tts_backend);
      setLanguages(installedLanguages(languageResponse.languages));
      setTargetLang(languageResponse.target_lang);
      setTtsFolder(languageResponse.tts_lang_folder);
      setSpeakingRate(health.speaking_rate);
    } catch (loadError) {
      if (requestId !== loadRequestRef.current) {
        return;
      }
      console.error("[live-stream] Could not load TTS settings:", loadError);
      setError(messageFromError(loadError, "Could not load translation and voice settings."));
    } finally {
      if (requestId === loadRequestRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (enabled) {
      void loadSettings();
    }
  }, [enabled, loadSettings]);

  const changeBackend = useCallback(
    async (nextBackend: TtsBackend): Promise<void> => {
      if (!enabled || isUpdating || isLoading || nextBackend === backend) {
        return;
      }
      setIsUpdating(true);
      setError(null);
      try {
        await requestTtsBackend(nextBackend);
        const languageResponse = await getTtsLanguages();
        setBackend(languageResponse.tts_backend);
        setLanguages(installedLanguages(languageResponse.languages));
        setTargetLang(languageResponse.target_lang);
        setTtsFolder(languageResponse.tts_lang_folder);
      } catch (switchError) {
        console.error("[live-stream] Could not switch TTS backend:", switchError);
        setError(messageFromError(switchError, "Could not switch the voice engine."));
        await loadSettings();
      } finally {
        setIsUpdating(false);
      }
    },
    [backend, enabled, isLoading, isUpdating, loadSettings],
  );

  const changeLanguage = useCallback(
    async (nllb: string): Promise<void> => {
      const language = languages.find((candidate) => candidate.nllb === nllb);
      if (
        !language ||
        isUpdating ||
        (language.nllb === targetLang && language.tts_folder === ttsFolder)
      ) {
        return;
      }
      setIsUpdating(true);
      setError(null);
      try {
        await updateTtsConfig({
          target_lang: language.nllb,
          tts_lang_folder: language.tts_folder,
          speaking_rate: speakingRate,
        });
        setTargetLang(language.nllb);
        setTtsFolder(language.tts_folder);
      } catch (languageError) {
        console.error("[live-stream] Could not change target language:", languageError);
        setError(messageFromError(languageError, "Could not change the target language."));
      } finally {
        setIsUpdating(false);
      }
    },
    [isUpdating, languages, speakingRate, targetLang, ttsFolder],
  );

  const changeSpeakingRate = useCallback(
    async (nextRate: number): Promise<void> => {
      if (
        !Number.isFinite(nextRate) ||
        nextRate < 0.5 ||
        nextRate > 2 ||
        nextRate === speakingRate ||
        isUpdating ||
        !targetLang ||
        !ttsFolder
      ) {
        return;
      }
      setIsUpdating(true);
      setError(null);
      try {
        await updateTtsConfig({
          target_lang: targetLang,
          tts_lang_folder: ttsFolder,
          speaking_rate: nextRate,
        });
        setSpeakingRate(nextRate);
      } catch (rateError) {
        console.error("[live-stream] Could not change speaking rate:", rateError);
        setError(messageFromError(rateError, "Could not change the speaking rate."));
      } finally {
        setIsUpdating(false);
      }
    },
    [isUpdating, speakingRate, targetLang, ttsFolder],
  );

  const clearError = useCallback((): void => {
    setError(null);
  }, []);

  return {
    backend,
    languages,
    targetLang,
    ttsFolder,
    speakingRate,
    isLoading,
    isUpdating,
    error,
    reload: loadSettings,
    changeBackend,
    changeLanguage,
    changeSpeakingRate,
    clearError,
  };
}

export type TtsSettingsController = ReturnType<typeof useTtsSettings>;
