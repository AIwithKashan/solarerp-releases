const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('solarERP',{
  check:()=>ipcRenderer.invoke('erp:check'),
  install:()=>ipcRenderer.invoke('erp:install'),
});