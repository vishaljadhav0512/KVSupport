import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('electronOCR', {
  capture: (rect: { x: number; y: number; w: number; h: number }) =>
    ipcRenderer.send('ocr-region-selected', rect),
  cancel: () => ipcRenderer.send('ocr-cancelled'),
})
