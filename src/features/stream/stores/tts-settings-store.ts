import { create } from "zustand";
import type { TtsBackend, TtsLanguage } from "@shared/live-stream";
import {
  getTtsHealth,
  getTtsLanguages,
  resetVoiceClone as requestResetVoiceClone,
  setTtsBackend as requestTtsBackend,
  updateTtsConfig,
  uploadVoiceClone as requestUploadVoiceClone,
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
  voiceCloningAvailable: boolean | null;
  voiceCloneActive: boolean;
  customVoice: string | null;
  isLoading: boolean;
  isUpdating: boolean;
  isVoiceUpdating: boolean;
  error: string | null;
  voiceError: string | null;
  setEnabled: (enabled: boolean) => void;
  reload: () => Promise<void>;
  changeBackend: (nextBackend: TtsBackend) => Promise<void>;
  changeLanguage: (nllb: string) => Promise<void>;
  changeSpeakingRate: (nextRate: number) => Promise<void>;
  uploadVoiceClone: (file: File) => Promise<boolean>;
  resetVoiceClone: () => Promise<boolean>;
  clearError: () => void;
  clearVoiceError: () => void;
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
        voiceCloningAvailable: health.voice_cloning_available ?? null,
        voiceCloneActive: health.voice_clone_active ?? Boolean(health.custom_voice),
        customVoice: health.custom_voice ?? null,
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
    voiceCloningAvailable: null,
    voiceCloneActive: false,
    customVoice: null,
    isLoading: false,
    isUpdating: false,
    isVoiceUpdating: false,
    error: null,
    voiceError: null,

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

    uploadVoiceClone: async (file) => {
      const current = get();
      if (!enabled || current.isVoiceUpdating || current.isUpdating) {
        return false;
      }
      set({ isVoiceUpdating: true, voiceError: null });
      try {
        const response = await requestUploadVoiceClone(file);
        const nextVoice =
          response.custom_voice ?? response.voice ?? response.filename ?? file.name;
        set({ customVoice: nextVoice, voiceCloneActive: true });
        try {
          const health = await getTtsHealth();
          set({
            customVoice: health.custom_voice ?? nextVoice,
            voiceCloneActive: health.voice_clone_active ?? true,
            voiceCloningAvailable:
              health.voice_cloning_available ?? get().voiceCloningAvailable,
          });
        } catch {
          // Keep the response-derived voice label if the follow-up health check fails.
        }
        return true;
      } catch (uploadError) {
        console.error("[live-stream] Could not upload voice clone:", uploadError);
        set({
          voiceError: messageFromError(uploadError, "Could not upload the reference voice clip."),
        });
        return false;
      } finally {
        set({ isVoiceUpdating: false });
      }
    },

    resetVoiceClone: async () => {
      const current = get();
      if (!enabled || current.isVoiceUpdating || current.isUpdating) {
        return false;
      }
      set({ isVoiceUpdating: true, voiceError: null });
      try {
        await requestResetVoiceClone();
        set({ customVoice: null, voiceCloneActive: false });
        try {
          const health = await getTtsHealth();
          set({
            customVoice: health.custom_voice ?? null,
            voiceCloneActive: health.voice_clone_active ?? false,
            voiceCloningAvailable:
              health.voice_cloning_available ?? get().voiceCloningAvailable,
          });
        } catch {
          // Keep cleared customVoice if the follow-up health check fails.
        }
        return true;
      } catch (resetError) {
        console.error("[live-stream] Could not reset voice clone:", resetError);
        set({
          voiceError: messageFromError(resetError, "Could not reset to the default voice."),
        });
        return false;
      } finally {
        set({ isVoiceUpdating: false });
      }
    },

    clearError: () => {
      set({ error: null });
    },

    clearVoiceError: () => {
      set({ voiceError: null });
    },
  };
});
