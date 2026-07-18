import { ipcRenderer, contextBridge } from 'electron'

contextBridge.exposeInMainWorld('ipcRenderer', {
  on(channel: string, listener: (...args: any[]) => void) {
    const wrapped = (_event: any, ...args: any[]) => listener(_event, ...args)
    ipcRenderer.on(channel, wrapped)
    return wrapped  // return so caller can pass exact reference to off()
  },
  off(channel: string, listener: (...args: any[]) => void) {
    ipcRenderer.off(channel, listener)
  },
  send(...args: Parameters<typeof ipcRenderer.send>) {
    const [channel, ...omit] = args
    return ipcRenderer.send(channel, ...omit)
  },
  invoke(...args: Parameters<typeof ipcRenderer.invoke>) {
    const [channel, ...omit] = args
    return ipcRenderer.invoke(channel, ...omit)
  },
})

// OCR overlay API — only active when loaded in the overlay window
contextBridge.exposeInMainWorld('electronOCR', {
  capture: (rect: { x: number; y: number; w: number; h: number }) =>
    ipcRenderer.send('ocr-region-selected', rect),
  cancel: () => ipcRenderer.send('ocr-cancelled'),
})
