"""Build the desktop patch from a fresh, isolated production build directory."""
import sys,zipfile,re,sqlite3,hashlib,json
from pathlib import Path
def create_patch(app,output):
    if not (app/'.next/BUILD_ID').is_file(): raise ValueError('Missing Next production build')
    files=[app/x for x in ('desktop.js','version.json','release.cjs','preload.cjs','install.ps1','public-key.json',
        'demo/January-2026.sqlite','server/index.js','server/src/controllers/auth.js','server/src/middleware/auth.js')]
    build=app/'.next'
    for p in build.rglob('*'):
        if not p.is_file():continue
        rel=p.relative_to(build)
        if len(rel.parts)>1 and rel.parts[0] not in ('server','static'):continue
        if p.name.endswith(('.map','.nft.json')):continue
        if p.name=='BUILD_ID' or p.suffix in {'.json','.js','.css','.html','.rsc','.body','.meta','.woff2','.png','.svg','.ico','.txt','.woff','.ttf','.wasm'}: files.append(p)
    demo=app/'demo/January-2026.sqlite'
    db=sqlite3.connect(demo.as_uri()+'?mode=ro',uri=True)
    if db.execute('pragma integrity_check').fetchone()!=('ok',) or db.execute('pragma foreign_key_check').fetchall(): raise ValueError('Invalid demo')
    if db.execute('select business_name from BusinessSettings').fetchall()!=[('DEMO - January Solar Shop',)] or db.execute('select count(*) from Sale').fetchone()!=(128,): raise ValueError('Wrong demo')
    db.close()
    if hashlib.sha256(demo.read_bytes()).hexdigest()!= '51332e057f1aa5df5de4b2a921fa152be223ae0a0534daa929e0ee54780f87b6':raise ValueError('Regenerate and review demo before updating its hash')
    tmp=output.with_suffix('.partial')
    with zipfile.ZipFile(tmp,'w',zipfile.ZIP_DEFLATED,compresslevel=7) as z:
        for p in files:
            name=p.relative_to(app).as_posix()
            if p.resolve()!=p.absolute() or re.search(r'(^|/)(\.env|backup-config|license_config)|\.(db|pem|key|pfx)$',name,re.I): raise ValueError(name)
            data=p.read_bytes()
            if re.search(rb'gh[pousr]_[A-Za-z0-9]{30}|github_pat_|GOCSPX-|-----BEGIN [A-Z ]*PRIVATE KEY|AKIA[A-Z0-9]{16}|AIza[0-9A-Za-z_-]{35}|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{30,}',data):raise ValueError('Credential pattern in '+name)
            z.writestr('resources/app/'+name,data)
    with zipfile.ZipFile(tmp) as z:
        if z.testzip():raise ValueError('CRC failure')
        print(len(z.namelist()),'entries verified')
    tmp.replace(output)
    print(output.stat().st_size,hashlib.sha256(output.read_bytes()).hexdigest())
if __name__=='__main__':
    if len(sys.argv)!=3:sys.exit('Usage: python create_patch.py isolated-build output.zip')
    create_patch(Path(sys.argv[1]).resolve(),Path(sys.argv[2]).resolve())
