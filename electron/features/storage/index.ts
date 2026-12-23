
import Store from "electron-store"

interface StorageDataType {}

const storage = new Store<StorageDataType>({
    name: 'grader-storage',
    defaults: {}
})

export default storage
