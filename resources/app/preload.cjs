const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('solarERP',{
  demo:process.argv.includes('--solar-demo'),
  check:()=>ipcRenderer.invoke('erp:check'),
  install:()=>ipcRenderer.invoke('erp:install'),
  switchMode:()=>ipcRenderer.invoke('erp:switch')
});