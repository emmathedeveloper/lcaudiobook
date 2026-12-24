import { create } from "zustand";
import type { SttModel, SttModelsResponse } from "@shared/live-stream";
import {
  getSttModels,
  setSttModel as requestSttModel,
} from "@src/features/stream/lib/api";

function messageFromError(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function availableModels(response: SttModelsResponse): SttModel[] {
  const list =
    response.sherpa_onnx_models.length > 0
      ? response.sherpa_onnx_models
      : (response.models ?? []);
  return list
    .filter((model) => model.installed !== false)
    .map((model) => ({
      ...model,
      backend: model.backend ?? response.backend,
    }));
}

type SttSettingsStoreState = {
  backend: string | null;
  models: SttModel[];
  currentModelId: string;
  decoding: string | null;
  vadEngine: string | null;
  isLoading: boolean;
  isUpdating: boolean;
  error: string | null;
  setEnabled: (enabled: boolean) => void;
  reload: () => Promise<void>;
  changeModel: (nextModelId: string) => Promise<void>;
  clearError: () => void;
};

export const useSttSettingsStore = create<SttSettingsStoreState>()((set, get) => {
  let enabled = false;
  let loadRequest = 0;
  let updating = false;

  const applyModelsResponse = (response: SttModelsResponse): void => {
    const installed = availableModels(response);
    const activeModel = response.current || installed.find((model) => model.active)?.id || "";
    set({
      backend: response.backend,
      models: installed,
      currentModelId: activeModel,
      decoding: response.decoding ?? null,
      vadEngine: response.vad_engine ?? null,
    });
  };

  const loadSettings = async (options?: { preserveError?: boolean }): Promise<void> => {
    const requestId = ++loadRequest;
    set({ isLoading: true, ...(options?.preserveError ? {} : { error: null }) });
    try {
      const response = await getSttModels();
      if (requestId !== loadRequest) {
        return;
      }
      applyModelsResponse(response);
    } catch (loadError) {
      if (requestId !== loadRequest) {
        return;
      }
      console.error("[live-stream] Could not load STT models:", loadError);
      if (!options?.preserveError) {
        set({ error: messageFromError(loadError, "Could not load speech-to-text models.") });
      }
    } finally {
      if (requestId === loadRequest) {
        set({ isLoading: false });
      }
    }
  };

  return {
    backend: null,
    models: [],
    currentModelId: "",
    decoding: null,
    vadEngine: null,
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

    changeModel: async (nextModelId) => {
      const current = get();
      if (
        !enabled ||
        updating ||
        current.isLoading ||
        !nextModelId ||
        nextModelId === current.currentModelId
      ) {
        return;
      }
      const selected = current.models.find((candidate) => candidate.id === nextModelId);
      const targetBackend = selected?.backend ?? current.backend ?? "sherpa_onnx";

      updating = true;
      set({ isUpdating: true, error: null });
      try {
        await requestSttModel({
          backend: targetBackend,
          model: nextModelId,
          ...(current.decoding ? { decoding: current.decoding } : {}),
        });
        const response = await getSttModels();
        applyModelsResponse(response);
      } catch (switchError) {
        console.error("[live-stream] Could not switch STT model:", switchError);
        set({ error: messageFromError(switchError, "Could not switch the speech-to-text model.") });
        await loadSettings({ preserveError: true });
      } finally {
        updating = false;
        set({ isUpdating: false });
      }
    },

    clearError: () => {
      set({ error: null });
    },
  };
});
