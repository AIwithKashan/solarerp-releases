export default function PanelDetails({lines}:{lines?:string[]}) {
  if (!lines?.length) return null;
  return <div style={{whiteSpace:'normal',overflowWrap:'anywhere',textAlign:'left',fontSize:'0.85em',fontWeight:500,lineHeight:1.45}}>
    {lines.map((line,i)=><div key={i} style={{marginTop:'4px',breakInside:'avoid'}}>{line}</div>)}
  </div>;
}