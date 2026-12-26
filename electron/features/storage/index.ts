
import Store from "electron-store"

interface StorageDataType {
  assemblyAiApiKey?: string
  assemblyAiApiKeyEncrypted?: string
}

const storage = new Store<StorageDataType>({
    name: 'lcaudiobook-storage',
    defaults: {
      assemblyAiApiKey: '',
      assemblyAiApiKeyEncrypted: '',
    }
})

export default storage
