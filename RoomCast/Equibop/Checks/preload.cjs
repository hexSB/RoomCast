const {contextBridge,ipcRenderer}=require("electron")
contextBridge.exposeInMainWorld("pilot",{
 open:()=>ipcRenderer.invoke("test:open"),
 closed:()=>ipcRenderer.invoke("test:closed"),
 cancel:()=>ipcRenderer.invoke("test:cancel")
})
