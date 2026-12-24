import { create } from "zustand";
import type { TtsBackend, TtsLanguage } from "@shared/live-stream";
import {
  getTtsHealth,
  getTtsLanguages,
  setTtsBackend as requestTtsBackend,
  updateTtsConfig,
} from "@src/features/stream/lib/api";

function messageFromError(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function installedLanguages(languages: TtsLanguage[]): TtsLanguage[] {
  return languages.filter((language) => language.installed !== false);
}

type TtsSettingsStoreState = {
  backend: TtsBackend | null;
  languages: TtsLanguage[];
  targetLang: string;
  ttsFolder: string;
  speakingRate: number;
  isLoading: boolean;
  isUpdating: boolean;
  error: string | null;
  setEnabled: (enabled: boolean) => void;
  reload: () => Promise<void>;
  changeBackend: (nextBackend: TtsBackend) => Promise<void>;
  changeLanguage: (nllb: string) => Promise<void>;
  changeSpeakingRate: (nextRate: number) => Promise<void>;
  clearError: () => void;
};

export const useTtsSettingsStore = create<TtsSettingsStoreState>()((set, get) => {
  let enabled = false;
  let loadRequest = 0;

  const loadSettings = async (): Promise<void> => {
    const requestId = ++loadRequest;
    set({ isLoading: true, error: null });
    try {
      const [languageResponse, health] = await Promise.all([
        getTtsLanguages(),
        getTtsHealth(),
      ]);
      if (requestId !== loadRequest) {
        return;
      }
      set({
        backend: languageResponse.tts_backend,
        languages: installedLanguages(languageResponse.languages),
        targetLang: languageResponse.target_lang,
        ttsFolder: languageResponse.tts_lang_folder,
        speakingRate: health.speaking_rate,
      });
    } catch (loadError) {
      if (requestId !== loadRequest) {
        return;
      }
      console.error("[live-stream] Could not load TTS settings:", loadError);
      set({ error: messageFromError(loadError, "Could not load translation and voice settings.") });
    } finally {
      if (requestId === loadRequest) {
        set({ isLoading: false });
      }
    }
  };

  return {
    backend: null,
    languages: [],
    targetLang: "",
    ttsFolder: "",
    speakingRate: 1,
    isLoading: false,
    isUpdating: false,
    error: null,

    setEnabled: (nextEnabled) => {
      const wasEnabled = enabled;
      enabled = nextEnabled;
      if (nextEnabled && !wasEnabled) {
        void loadSettings();
      }
    },

    reload: async () => {
      await loadSettings();
    },

    changeBackend: async (nextBackend) => {
      const current = get();
      if (!enabled || current.isUpdating || current.isLoading || nextBackend === current.backend) {
        return;
      }
      set({ isUpdating: true, error: null });
      try {
        await requestTtsBackend(nextBackend);
        const languageResponse = await getTtsLanguages();
        set({
          backend: languageResponse.tts_backend,
          languages: installedLanguages(languageResponse.languages),
          targetLang: languageResponse.target_lang,
          ttsFolder: languageResponse.tts_lang_folder,
        });
      } catch (switchError) {
        console.error("[live-stream] Could not switch TTS backend:", switchError);
        set({ error: messageFromError(switchError, "Could not switch the voice engine.") });
        await loadSettings();
      } finally {
        set({ isUpdating: false });
      }
    },

    changeLanguage: async (nllb) => {
      const current = get();
      const language = current.languages.find((candidate) => candidate.nllb === nllb);
      if (
        !language ||
        current.isUpdating ||
        (language.nllb === current.targetLang && language.tts_folder === current.ttsFolder)
      ) {
        return;
      }
      set({ isUpdating: true, error: null });
      try {
        await updateTtsConfig({
          target_lang: language.nllb,
          tts_lang_folder: language.tts_folder,
          speaking_rate: current.speakingRate,
        });
        set({ targetLang: language.nllb, ttsFolder: language.tts_folder });
      } catch (languageError) {
        console.error("[live-stream] Could not change target language:", languageError);
        set({ error: messageFromError(languageError, "Could not change the target language.") });
      } finally {
        set({ isUpdating: false });
      }
    },

    changeSpeakingRate: async (nextRate) => {
      const current = get();
      if (
        !Number.isFinite(nextRate) ||
        nextRate < 0.5 ||
        nextRate > 2 ||
        nextRate === current.speakingRate ||
        current.isUpdating ||
        !current.targetLang ||
        !current.ttsFolder
      ) {
        return;
      }
      set({ isUpdating: true, error: null });
      try {
        await updateTtsConfig({
          target_lang: current.targetLang,
          tts_lang_folder: current.ttsFolder,
          speaking_rate: nextRate,
        });
        set({ speakingRate: nextRate });
      } catch (rateError) {
        console.error("[live-stream] Could not change speaking rate:", rateError);
        set({ error: messageFromError(rateError, "Could not change the speaking rate.") });
      } finally {
        set({ isUpdating: false });
      }
    },

    clearError: () => {
      set({ error: null });
    },
  };
});
