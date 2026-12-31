const crypto=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');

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
function install(dir,root,info,stopServices=()=>{}){
  const zip=path.join(dir,'patch.zip');
  verify(fs.readFileSync(zip),info.sha256);
  const stage=path.join(dir,'stage');
  fs.mkdirSync(stage);
  const tar=path.join(process.env.SystemRoot,'System32','tar.exe');
  const run=args=>require('node:child_process').execFileSync(tar,args,{windowsHide:true,encoding:'utf8',timeout:90000});
  const files=run(['-tf',zip]).trim().split(/\r?\n/);
  const allowed=/^resources\/app\/(?:\.next\/.+|server\/(?:index\.js|src\/(?:controllers|middleware)\/auth\.js)|desktop\.js|release\.cjs|install\.ps1|preload\.cjs|public-key\.json|version\.json)$/;
  if(new Set(files.map(f=>f.toLowerCase())).size!==files.length||
    files.some(f=>!allowed.test(f)||/[\\:]/.test(f)||f.split('/').some(x=>!x||x.endsWith('.')||x.endsWith(' '))))
    throw Error('Unexpected update contents');
  for(const name of ['desktop.js','preload.cjs','release.cjs','public-key.json','.next/BUILD_ID','version.json'])
    if(!files.includes('resources/app/'+name))throw Error('Incomplete package');
  run(['-xf',zip,'-C',stage]);
  const marker='resources/app/version.json';
  const version=JSON.parse(fs.readFileSync(path.join(stage,marker),'utf8'));
  if(version.version!==info.latestVersion)throw Error('Version mismatch');
  const plan=files.filter(f=>f!==marker).concat(marker).map((name,i)=>{
    const src=path.join(stage,name),dest=path.join(root,name);
    if(!fs.lstatSync(src).isFile())throw Error('Unexpected archive entry');
    for(let p=dest;p!==root;p=path.dirname(p)){
      if(fs.existsSync(p)&&fs.lstatSync(p).isSymbolicLink())throw Error('Linked installation path');
    }
    const backup=fs.existsSync(dest)?path.join(dir,'old-'+i):null;
    if(backup)fs.copyFileSync(dest,backup,fs.constants.COPYFILE_EXCL);
    return {src,dest,backup};
  });
  stopServices();
  const changed=[];
  try{
    for(const row of plan){
      fs.mkdirSync(path.dirname(row.dest),{recursive:true});
      changed.push(row);
      fs.copyFileSync(row.src,row.dest);
      if(!fs.readFileSync(row.src).equals(fs.readFileSync(row.dest)))throw Error('Copy verification failed');
    }
  }catch(error){
    const failed=[];
    for(const row of changed.reverse()){
      try{
        if(row.backup)fs.copyFileSync(row.backup,row.dest);
        else fs.rmSync(row.dest,{force:true});
      }catch{failed.push(row.dest)}
    }
    throw Error(error.message+(failed.length?' Restore failed for '+failed.join(', '):' Previous version restored.')+' Backups: '+dir);
  }
}

function register(win,stopServices){
  const {app,ipcMain,dialog,Notification}=require('electron');
  const state=path.join(app.getPath('userData'),'last-update-notice.txt');
  let busy=false,notified='';
  try { notified=fs.readFileSync(state,'utf8').trim() } catch {}
  function remember(version){
    notified=version;
    fs.writeFileSync(state,version);
  }
  function handle(channel,fn){
    ipcMain.handle(channel,(event)=>{
      if(event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame||
         new URL(event.senderFrame.url).origin!=='http://localhost:3000') throw Error('Desktop access only');
      return fn();
    });
  }
  async function prompt(info,automatic){
    if(!info.hasUpdate||busy||win.isDestroyed()||(automatic&&notified===info.latestVersion)) return;
    if(automatic){
      remember(info.latestVersion);
      if(Notification.isSupported()){
        const notice=new Notification({title:'SolarERP '+info.latestVersion+' available',
          body:'Review it in Settings > About & Updates.',silent:true});
        notice.show();
      }
      return;
    }
    busy=true;
    try{
      remember(info.latestVersion);
      const result=await dialog.showMessageBox(win,{type:'info',message:'SolarERP '+info.latestVersion+' is available',
        detail:info.changelog.join('\n')+'\n\nSave your work before installing. SolarERP will restart.',
        buttons:['Later','Install and restart'],defaultId:0,cancelId:0});
      if(result.response!==1) return;
      if(!app.isPackaged||process.platform!=='win32') throw Error('Use the installed Windows app.');
      const root=path.resolve(__dirname,'../..');
      if(path.relative(root,path.dirname(process.execPath))!=='') throw Error('Unexpected installation folder');
      fs.accessSync(__dirname,fs.constants.W_OK);
      win.setProgressBar(2);
      let bytes;
      for(let attempt=0;attempt<3;attempt++){
        try{
          const r=await fetch(info.downloadUrl,{signal:AbortSignal.timeout(180000)});
          if(!r.ok||!r.url.startsWith('https://')) throw Error('Update unavailable');
          let size=0;const chunks=[];
          for await(const chunk of r.body){
            if((size+=chunk.length)>128*1024*1024) throw Error('Update too large');
            chunks.push(chunk);
          }
          bytes=Buffer.concat(chunks);
          break;
        } catch(error){
          if(attempt===2) throw error;
          await new Promise(resolve=>setTimeout(resolve,1500*(attempt+1)));
        }
      }
      verify(bytes,info.sha256);
      const dir=fs.mkdtempSync(path.join(app.getPath('temp'),'SolarERP-'));
      fs.writeFileSync(path.join(dir,'patch.zip'),bytes,{flag:'wx'});
      let stopped=false;
      try{
        install(dir,root,info,()=>{stopped=true;stopServices()});
      }catch(error){
        if(!stopped)throw error;
        dialog.showErrorBox('SolarERP update failed',error.message);
      }
      app.relaunch();
      app.quit();
    }finally{busy=false;if(!win.isDestroyed())win.setProgressBar(-1)}
  }
  handle('erp:check',check);
  handle('erp:install',async()=>prompt(await check(),false));
  const auto=()=>check().then(i=>prompt(i,true)).catch(e=>console.warn('Update check:',e.message));
  setTimeout(auto,8000).unref();
  setInterval(auto,6*3600000).unref();
}
module.exports={install,validate,verify,register,check};
