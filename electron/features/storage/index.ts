
import Store from "electron-store"

interface StorageDataType {
  assemblyAiApiKey?: string
}

const storage = new Store<StorageDataType>({
    name: 'grader-storage',
    defaults: {
      assemblyAiApiKey: '',
    }
})

export default storage
