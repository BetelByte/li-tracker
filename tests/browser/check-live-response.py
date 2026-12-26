"""Phone and native keyboard checks. Requires Bun, Chromium and matching chromedriver.
Run: python tests/browser/check-live-response.py. Uses a temporary profile and a mock host.
"""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
from urllib.request import urlopen, Request

root = Path(__file__).resolve().parents[2]
browser = os.getenv('CHROMIUM') or shutil.which('chromium') or shutil.which('chromium-browser')
with tempfile.TemporaryDirectory() as work:
    tmp = Path(work)
    subprocess.run(['bun', 'build', str(root/'preview/main.ts'), '--target=browser', '--outfile', str(tmp/'bundle.js')], check=True)
    page = tmp/'index.html'
    bundle = (tmp/'bundle.js').read_text().replace('</script','<\\/script')
    page.write_text((root/'preview/index.html').read_text().replace('<script type="module" src="bundle.js">','<script type="module">'+bundle).replace('<head>', '<head><script>window.errors=[];onerror=m=>errors.push(m)</script>'))
    proc = subprocess.Popen(['chromedriver', '--port=0'], stdout=subprocess.PIPE, text=True)
    try:
        for line in proc.stdout:
            if 'started successfully on port' in line:
                base = 'http://127.0.0.1:' + line.split()[-1].strip('.')
                break
        def call(path, data=None, method='POST'):
            req = Request(base+path, data=json.dumps(data).encode() if data is not None else None,
                          method=method, headers={'Content-Type':'application/json'})
            with urlopen(req, timeout=15) as response:
                return json.load(response)['value']
        opts = {'binary':browser, 'args':['--headless', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--user-data-dir='+str(tmp/'profile')]}
        sid = '/session/'+call('/session', {'capabilities':{'alwaysMatch':{'goog:chromeOptions':opts}}})['sessionId']
        def js(code): return call(sid+'/execute/sync', {'script':code,'args':[]})
        def expect(code):
            for _ in range(30):
                if js('return '+code): return
                time.sleep(.02)
            raise AssertionError((code, js('return [innerWidth,document.hidden,document.querySelector(".lit-scan-copy")?.innerText,document.activeElement?.tagName,document.querySelector("#journal").hidden,document.querySelector("#action").textContent,window.errors]')))
        def key(value):
            call(sid+'/actions', {'actions':[{'type':'key','id':'kbd','actions':[{'type':'keyDown','value':value},{'type':'keyUp','value':value}]}]})
        def start(width, extra=''):
            call(sid+'/goog/cdp/execute', {'cmd':'Emulation.setDeviceMetricsOverride','params':{'width':width,'height':720,'deviceScaleFactor':1,'mobile':True}})
            call(sid+'/url', {'url':page.as_uri()+'?scan'+extra})
            js('window.f=window.scanFixture; window.q=s=>document.querySelector(s); window.toggle=()=>q(".lit-scan-viewer button"); window.box=()=>q("#lit-scan-preview"); window.raw=()=>q(".lit-scan-viewer pre"); q("#extras-toggle").click();q("#action").click()')
        for width in (320,390):
            start(width)
            expect(f'innerWidth==={width} && toggle()?.textContent==="View Live Response" && !box() && !f.watches.length')
            js('toggle().focus()'); key('\ue007')  # Enter opens the native button
            expect('box()?.textContent.includes("No reply yet") && f.watches.length===1 && f.watches[0].open')
            js('window.first=f.watches[0]; f.frame({text:"wrong",jobId:"old"});f.frame({text:"wrong",chatId:"other"});f.frame({text:"wrong",watchId:"other"})')
            expect('!raw() && box().textContent.includes("No reply yet")')
            js('f.frame({mode:"stream",text:""})')
            expect('box().textContent.includes("Waiting for visible JSON. The provider may buffer its response.")')
            js('f.frame({mode:"buffered",seq:2,text:""})')
            expect('box().textContent.includes("This route does not send incremental text. Waiting for the completed response.")')
            key('\ue004')  # Tab to reconnect, Space to activate
            expect('document.activeElement.textContent==="Reconnect preview"'); key(' ')
            expect('f.watches.length===3 && !f.watches[1].open && f.watches[1].watchId===first.watchId && f.watches[2].open && f.watches[2].watchId!==first.watchId && !f.commands.length')
            js('f.frame({watchId:first.watchId,text:"old"}); f.frame({mode:"buffered",text:"<img src=x>"+"x".repeat(20000),truncated:true})')
            expect('raw()?.textContent.startsWith("<img src=x>") && raw().textContent.length<=12000 && !raw().children.length && box().textContent.includes("Buffered response") && box().textContent.includes("start of this batch")')
            expect('q(".lit-header").scrollWidth===q(".lit-header").clientWidth && raw().scrollWidth<=raw().clientWidth+1 && raw().scrollHeight>raw().clientHeight && toggle().offsetHeight>=44 && box().querySelector("button").offsetHeight>=44')
            js('raw().focus();raw().scrollTop=60;window.pos=raw().scrollTop;window.node=raw();f.frame({seq:2,text:"<img src=x>"+"y".repeat(15000)})')
            expect('pos>0 && raw()===node && document.activeElement===node && raw().scrollTop===pos && raw().textContent.endsWith("y")')
            js('f.frame({seq:0,text:"stale"});f.terminal("completed"); f.frame({seq:42,text:"late"})')
            expect('raw()?.textContent.startsWith("<img") && box().textContent.includes("Scan complete") && !box().querySelector("button")')
            js('toggle().focus()'); key(' ')
            expect('!box() && !raw() && !toggle() && !f.commands.length')
            print(f'PASS: {width}px, native Enter/Tab/Space, watch scope, reconnect, bounded text and clean completion')
        start(320)
        def watch():
            expect('toggle()?.textContent==="View Live Response"'); js('toggle().click();f.frame({text:"transient"})'); expect('raw()?.textContent==="transient"')
        watch(); js('f.update({batch:3});f.frame({batch:2,seq:50,text:"old batch"})'); expect('!raw()')
        js('f.frame({seq:51,text:"next batch"})'); expect('raw()?.textContent==="next batch"')
        js('q("#close").click()'); expect('!box() && !f.watches.at(-1).open')
        js('q("#extras-toggle").click();q("#action").click()'); watch(); js('f.terminal("error")'); expect('!box() && !raw() && !toggle()')
        js('f.update({jobId:"two",running:true,outcome:undefined})'); watch(); js('f.update({jobId:"three"});f.frame({jobId:"two",seq:42,text:"old"})'); expect('!box() && !raw()')
        watch(); js('scanHostEvent("PERMISSION_CHANGED",{permission:"chat_mutation",granted:false})'); expect('!box() && !toggle() && !raw()')
        js('scanHostEvent("PERMISSION_CHANGED",{permission:"chat_mutation",granted:true})'); watch(); js('f.switchChat("new-chat")'); expect('!box() && !raw()')
        js('f.update({jobId:"four",startedAt:Date.now(),running:true,phase:"querying"})'); watch(); js('scanHostEvent("USER_LOGGED_OUT",{reason:"account_changed"})'); expect('!box() && !raw() && !toggle()')
        start(320,'&legacy'); expect('q(".lit-scan-strip") && !toggle() && !f.watches.length')
        print('PASS: batch, drawer, error, replacement job, permission loss, chat switch, logout and legacy session')
    finally:
        if 'sid' in locals(): call(sid, method='DELETE')
        proc.terminate(); proc.wait(timeout=5)
