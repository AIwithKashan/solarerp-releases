const crypto=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');
const publicKey=require('./public-key.json');
const current=require('./version.json').version;
const repo='AIwithKashan/solarerp-releases';
const manifest='https://raw.githubusercontent.com/'+repo+'/main/version.json';
function validate(m,installed=current) {
  if(typeof m.version!=='string'||!/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/.test(m.version)) throw Error('Invalid release version');
  const url='https://github.com/'+repo+'/releases/download/v'+m.version+'/SolarERP-Patch.zip';
  const payload=[m.version,url,m.sha256,m.releaseDate,JSON.stringify(m.changelog)].join('\n');
  if(m.patchUrl!==url||m.downloadUrl!==url||!/^[0-9a-f]{64}$/.test(m.sha256)||!Array.isArray(m.changelog)||
    !crypto.verify('sha256',Buffer.from(payload),{key:publicKey,format:'jwk'},Buffer.from(m.signature||'','base64')))
    throw Error('Untrusted SolarERP release');
  const local=installed.split('.').map(Number);
  const diff=m.version.split('.').map((part,i)=>Number(part)-local[i]).find(n=>n!==0)||0;
  if(diff<0) throw Error('Release feed is older than installed version');
  return {currentVersion:installed,latestVersion:m.version,hasUpdate:diff>0,isUpToDate:diff===0,
    changelog:m.changelog,releaseDate:m.releaseDate,downloadUrl:url,sha256:m.sha256};
}
async function check(){
  const r=await fetch(manifest+'?t='+Date.now(),{signal:AbortSignal.timeout(15000),redirect:'error'});
  if(!r.ok) throw Error('Release check failed. Try again later.');
  return validate(await r.json());
}
function verify(bytes,hash){
  if(crypto.createHash('sha256').update(bytes).digest('hex')!==hash) throw Error('Update checksum mismatch');
}
function register(win,demo){
  const {app,ipcMain,dialog}=require('electron');
  let busy=false,notified='';
  function handle(channel,fn){
    ipcMain.handle(channel,(event)=>{
      if(event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame||
         new URL(event.senderFrame.url).origin!=='http://localhost:3000') throw Error('Desktop access only');
      return fn();
    });
  }
  async function prompt(info,automatic){
    if(!info.hasUpdate||busy||win.isDestroyed()||(automatic&&notified===info.latestVersion)) return;
    busy=true;
    try{
      notified=info.latestVersion;
      const result=await dialog.showMessageBox(win,{type:'info',message:'SolarERP '+info.latestVersion+' is available',
        detail:info.changelog.join('\n')+'\n\nSave your work before installing. SolarERP will restart.',
        buttons:['Later','Install and restart'],defaultId:0,cancelId:0});
      if(result.response!==1) return;
      if(!app.isPackaged||process.platform!=='win32') throw Error('Use the installed Windows app.');
      const root=path.resolve(__dirname,'../..');
      if(path.dirname(process.execPath)!==root) throw Error('Unexpected installation folder');
      fs.accessSync(__dirname,fs.constants.W_OK);
      const r=await fetch(info.downloadUrl,{signal:AbortSignal.timeout(180000)});
      if(!r.ok||!r.url.startsWith('https://')) throw Error('Update unavailable');
      let size=0;const chunks=[];
      for await(const chunk of r.body){
        if((size+=chunk.length)>128*1024*1024) throw Error('Update too large');
        chunks.push(chunk);
      }
      const bytes=Buffer.concat(chunks);
      verify(bytes,info.sha256);
      const dir=fs.mkdtempSync(path.join(app.getPath('temp'),'SolarERP-'));
      fs.writeFileSync(path.join(dir,'patch.zip'),bytes,{flag:'wx'});
      const helper=spawn(path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
        ['-NoProfile','-NonInteractive','-Command',fs.readFileSync(path.join(__dirname,'install.ps1'),'utf8')],
        {cwd:dir,windowsHide:true,detached:true,stdio:'ignore',env:{...process.env,ERP_PARENT:String(process.pid),
        ERP_ROOT:root,ERP_EXE:process.execPath,ERP_HASH:info.sha256,ERP_MODE:demo?'demo':'normal'}});
      await new Promise((resolve,reject)=>{helper.once('spawn',resolve);helper.once('error',reject)});
      helper.unref();
      app.quit();
    }finally{busy=false}
  }
  handle('erp:check',check);
  handle('erp:install',async()=>prompt(await check(),false));
  handle('erp:switch',async()=>{
    if(busy)return;
    const res=await dialog.showMessageBox(win,{buttons:['Cancel','Restart'],defaultId:0,cancelId:0,
      message:demo?'Return to the working database?':'Open the separate January 2026 demo?',
      detail:'Save your work first. The demo uses a separate file. A normal launch opens the working database.'});
    if(res.response===1&&!busy){app.relaunch({args:demo?[]:['--solar-demo']});app.quit()}
  });
  const auto=()=>check().then(i=>prompt(i,true)).catch(e=>console.warn('Update check:',e.message));
  setTimeout(auto,8000).unref();
  setInterval(auto,6*3600000).unref();
}
module.exports={validate,verify,register,check};
