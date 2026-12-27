"""Installed art check. See sluushi-host.md. Requires a scratch fixture, never a live host."""
import argparse
import base64
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
HOST = Path.home() / 'Lumiverse/frontend'
FOX = '.lit-sluushi-launcher'
TAB = '[data-tab="sluushi"]'
spec = importlib.util.spec_from_file_location('dist_check', HERE / 'check-sluushi-dist.py')
common = importlib.util.module_from_spec(spec)
spec.loader.exec_module(common)


def build_bridge(tmp):
    entry = tmp / 'bridge.ts'
    entry.write_text((HERE / 'sluushi-host-entry.ts.in').read_text().replace('HOST/', HOST.as_posix() + '/'))
    subprocess.run(['bun', 'build', str(entry), '--target=browser',
                    '--outfile', str(tmp / 'host.js')], cwd=tmp, check=True)
    return (tmp / 'host.js').read_bytes()


def handler(bundle, manifest, bundle_file, portrait):
    cfg = {'extensionId':'scratch-id', 'manifest':manifest}
    prefix = f'/api/v1/spindle/scratch-id/frontend-assets-v/{manifest["frontend_assets_cache_key"]}/'
    entry = manifest.get('frontend_assets_entry')
    bundle_route = prefix+entry if entry else '/api/v1/spindle/scratch-id/frontend'
    # Only replay the manager-resolved files from the isolated install. No proxies.
    static = {'/':('text/html', (HERE / 'sluushi-dist.html').read_bytes()),
              '/config.json':('application/json', json.dumps(cfg).encode()), '/host.js':('text/javascript', bundle),
              bundle_route:('text/javascript',bundle_file.read_bytes())}
    if portrait:
        contents=portrait.read_bytes(); assert contents==(ROOT/'src/assets/public/sluushi.png').read_bytes()
        static[prefix+'sluushi.png']=('image/png', contents)
    class Fixture(BaseHTTPRequestHandler):
        served = []
        errors = []
        def log_message(self, *_): pass
        def do_GET(self):
            route = self.path.split('?')[0]
            if route not in static:
                if route != '/favicon.ico': self.errors.append(f'Unexpected GET: {route}')
                self.send_error(404); return
            mime,body=static[route]; self.served.append(route)
            self.send_response(200); self.send_header('Content-Type', mime)
            self.send_header('Content-Length', str(len(body))); self.send_header('Cache-Control', 'no-store')
            self.end_headers(); self.wfile.write(body)
    return Fixture, prefix, bundle_route


def run(call, origin, width, portrait_url, out, before):
    def js(code,*args): return call('/execute/sync', {'script':code, 'args':args})
    def cdp(cmd, **params): return call('/goog/cdp/execute', {'cmd':cmd, 'params':params})
    def wait(expr):
        for _ in range(100):
            ok, errors = js('return [!!('+expr+'), window.fixture?.errors]')
            assert not errors, errors
            if ok: return
            time.sleep(.04)
        raise AssertionError('Timed out: '+expr)
    def box(s): return js('return document.querySelector(arguments[0]).getBoundingClientRect().toJSON()',s)
    def key(k):
        call('/actions', {'actions':[{'type':'key','id':'keys','actions':[{'type':t,'value':k} for t in ('keyDown','keyUp')]}]})
    def pixels(s, name, reference, tab=False):
        wait(f'document.querySelector({json.dumps(s)})')
        js('document.querySelector(arguments[0]).scrollIntoView({block:"nearest"})',s)
        b = box(s); x,y,w,h = [round(b[k]) for k in ('x','y','width','height')]
        assert 12 <= w == h and 0 <= x <= width-w and 0 <= y <= 720-h, (name,b)
        assert js('const e=document.querySelector(arguments[0]); return e.closest("button,header,strong").contains(document.elementFromPoint(arguments[1],arguments[2]))',s,x+w/2,y+h/2), f'{name} is covered'
        if not tab:
            assert js('const i=document.querySelector(arguments[0]);return (arguments[2] ? i.currentSrc.startsWith("data:image/png") : i.currentSrc===arguments[1]) && i.complete && i.naturalWidth===144',s,portrait_url,before), name
        def shot():
            return cdp('Page.captureScreenshot', format='png',clip={'x':x,'y':y,'width':w,'height':h,'scale':1})['data']
        actual = shot()
        if out: (out/f'{width}-{name}.png').write_bytes(base64.b64decode(actual))
        # Put an independent reference at the same screen coordinates. Hide the real
        # art but keep its backing color, layout, and any neighboring text in place.
        js('''const el=document.querySelector(arguments[0]), b=el.getBoundingClientRect();
          window.restoreArt=()=>{el.style.visibility=old; ref.remove()}; const old=el.style.visibility;
          el.style.visibility='hidden'; const ref=document.createElement('img'); ref.id='oracle';
          Object.assign(ref.style,{position:'fixed',left:b.left+'px',top:b.top+'px',width:b.width+'px',height:b.height+'px',zIndex:'2147483647',pointerEvents:'none',visibility:'hidden'});
          document.body.append(ref); ref.src=arguments[1];''',s,'data:image/png;base64,'+base64.b64encode(reference.read_bytes()).decode())
        wait('document.querySelector("#oracle").naturalWidth>0')
        blank = shot(); js('document.querySelector("#oracle").style.visibility="visible"'); expected = shot()
        js('restoreArt()')
        scores = call('/execute/async', {'args':[actual,blank,expected], 'script':'''const done=arguments[3];
          async function rgb(data){const i=new Image(); i.src='data:image/png;base64,'+data;await i.decode();
            const c=document.createElement('canvas');c.width=i.width;c.height=i.height;const x=c.getContext('2d');x.drawImage(i,0,0);return x.getImageData(0,0,c.width,c.height).data}
          Promise.all([...arguments].slice(0,3).map(rgb)).then(([a,b,e])=>{let inter=0,union=0,error=0,ref=0;
            for(let i=0;i<a.length;i+=4){const d=(u,v)=>Math.max(...[0,1,2].map(k=>Math.abs(u[i+k]-v[i+k])));
              const observed=d(a,b)>20, wanted=d(e,b)>20;ref+=wanted; if(observed||wanted){union++;error+=d(a,e)} if(observed&&wanted)inter++}
            done({coverage:ref/(a.length/4),iou:inter/(union||1),error:error/(union||1)})},e=>done({error:String(e)}))'''})
        # Raster vs vector tab can differ along edges; PNG portraits should be nearly exact.
        print(f'{width}px {name}: {scores}',flush=True)
        assert scores['coverage']>.15 and scores['iou']>(.70 if tab else .94) and scores['error']<(50 if tab else 8), (name,scores)

    cdp('Emulation.setDeviceMetricsOverride',width=width,height=720,deviceScaleFactor=1,mobile=True)
    cdp('Emulation.setTouchEmulationEnabled',enabled=True)
    call('/url',{'url':origin+'/?installed'}); wait('window.fixture?.ready'); assert js('return innerWidth')==width
    def ax(selector,role,name):
        doc=cdp('DOM.getDocument')['root']['nodeId']; n=cdp('DOM.querySelector',nodeId=doc,selector=selector)['nodeId']
        a=cdp('Accessibility.getPartialAXTree',nodeId=n,fetchRelatives=False)['nodes'][0]
        assert not a['ignored'] and a['role']['value']==role and a['name']['value']==name, (selector,a)
    ax(FOX,'button','Open Sluushi'); ax(TAB,'button','Sluushi')
    icon=TAB+(' img' if before else ' svg')
    wait('document.querySelector('+json.dumps(icon)+')')
    pixels(icon,'tab',ROOT/'src/assets/sluushi-tab.png',True)
    portrait=ROOT/'src/assets/public/sluushi.png'
    wait('document.querySelector(".lit-sluushi-launcher img")?.naturalWidth')
    pixels(FOX+' img','dock',portrait)
    f0=box(FOX); c0=box(common.COMPASS); assert min(f0['width'],f0['height'])>=44
    x=f0['x']+f0['width']/2; y=f0['y']+f0['height']/2
    for t,points in [('touchStart',[{'x':x,'y':y}]),('touchMove',[{'x':width*.73,'y':330}]),('touchEnd',[])]:
        cdp('Input.dispatchTouchEvent',type=t,touchPoints=points)
    wait('localStorage.getItem("li-tracker:sluushi-launcher-position")'); f1=box(FOX)
    assert abs(f1['y']-f0['y'])>50 and c0==box(common.COMPASS) and not js('return fixture.opens()')
    js('document.querySelector(arguments[0]).focus()',FOX); key('\ue011') # Home
    assert box(FOX)==f0 and c0==box(common.COMPASS)
    key('\ue007'); wait('fixture.state().tabId==="sluushi"'); assert js('return fixture.opens()')==1
    ax('.lit-sluushi-header h1','heading','Sluushi')
    for keyname,sel in [('header','.lit-sluushi-header img'), ('reply','.lit-sluushi-line img')]:
        wait(f'document.querySelector({json.dumps(sel)})?.naturalWidth')
        assert js('const i=document.querySelector(arguments[0]);return i.alt==="" || !!i.closest(\'[aria-hidden="true"]\')',sel)
        pixels(sel,keyname,portrait)
    assert not js('return fixture.errors.length'),js('return fixture.errors')


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--repo',type=Path,default=ROOT,help='built extension checkout (default: current repo)')
    p.add_argument('--before',action='store_true',help='expect the previous embedded PNG art and asset-served entry')
    p.add_argument('--captures',type=Path,help='optional scratch directory for PNG crops')
    a=p.parse_args(); repo=a.repo.resolve(); before=a.before
    manifest=json.loads((repo/'spindle.json').read_text()); bundle_file=(repo/manifest['entry_frontend']).resolve()
    if not bundle_file.is_relative_to(repo) or not bundle_file.is_file():
        p.error('Missing built entry in checkout. Build the frontend first.')
    public=(repo/manifest.get('frontend_assets_dir',bundle_file.parent)).resolve()
    assert public.is_relative_to(repo)
    entry=bundle_file.relative_to(public).as_posix() if bundle_file.is_relative_to(public) else None
    if bool(entry)!=before: p.error('Install layout differs from expected loader path (use --before for prior build)')
    if entry: manifest['frontend_assets_entry']=entry
    portrait=None if before else (public/'sluushi.png').resolve()
    assert not portrait or portrait.is_relative_to(public)
    manifest['frontend_assets_cache_key']='test-'+hashlib.sha256(bundle_file.read_bytes()).hexdigest()[:16]
    if a.captures: a.captures.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        fixture,prefix,entry_route=handler(build_bridge(Path(tmp)),manifest,bundle_file,portrait)
        with ThreadingHTTPServer(('127.0.0.1',0),fixture) as server:
            origin=f'http://127.0.0.1:{server.server_port}'; print('Scratch test page:',origin+'/?installed',flush=True)
            threading.Thread(target=server.serve_forever,daemon=True).start()
            try:
                for width in (320,390):
                    fixture.served.clear()
                    with common.session() as browser:
                        run(browser,origin,width,origin+prefix+'sluushi.png',a.captures,before)
                        common.run(browser,origin,width)
                    assert entry_route in fixture.served and ((prefix+'sluushi.png') in fixture.served) != before,fixture.served
                    assert not fixture.errors,fixture.errors
                    print(f'PASS: {width}px installed Sluushi art, accessible names, keyboard and touch drag')
            finally:
                server.shutdown()
                if fixture.errors: print('Fixture failures:',fixture.errors)

if __name__=='__main__': main()
