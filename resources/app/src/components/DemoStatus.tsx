'use client';
import {useEffect, useState} from 'react';
import type {UpdateInfo} from '@/app/settings/update-actions';
declare global {
  interface Window {
    solarERP?: {check(): Promise<UpdateInfo>; install():Promise<void>; switchMode():Promise<void>; demo:boolean};
  }
}
export default function DemoStatus() {
  const [demo,setDemo]=useState(false);
  useEffect(()=>setDemo(!!window.solarERP?.demo),[]);
  if (!demo) return null;
  return <button onClick={()=>window.solarERP?.switchMode().catch(e=>alert(String(e)))}
    style={{position:'fixed',bottom:8,left:'50%',transform:'translateX(-50%)',padding:'8px 18px',zIndex:99999,
      borderRadius:10,background:'#ffd469',color:'#322000',fontWeight:700,cursor:'pointer'}}>
    DEMO · January 2026 · Return to working database
  </button>;
}
