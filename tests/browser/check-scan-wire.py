"""Run after `bun run build`: python tests/browser/check-scan-wire.py.
Load both production bundles into a temporary Chromium profile. The test uses
an in-memory Spindle adapter, not the installed host or its storage.
"""
import html
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

here = Path(__file__).resolve().parent
root = here.parents[1]
browser = os.getenv('CHROMIUM') or shutil.which('chromium') or shutil.which('chromium-browser')
if not browser:
    raise SystemExit('Set CHROMIUM to a Chromium executable')

with tempfile.TemporaryDirectory() as work:
    tmp = Path(work)
    fixture = (here / 'scan-wire.html').read_text()
    for tag, name in [('/* BACKEND */', 'backend'), ('/* FRONTEND */', 'frontend')]:
        fixture = fixture.replace(tag, (root / f'dist/{name}.js').read_text().replace('</script', '<\\/script'))
    page = tmp / 'test.html'
    (tmp / 'mobile.html').write_text(fixture)
    page.write_text('''<!doctype html><output></output><script>
      onmessage=e=>{if(e.source===document.querySelector('iframe').contentWindow)document.querySelector('output').textContent=e.data}</script>
      <iframe src="mobile.html" style="width:320px;height:800px;border:0"></iframe>''')
    flags = ['--headless', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run',
             '--disable-background-networking', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND',
             '--user-data-dir=' + str(tmp / 'profile')]
    if os.getuid() == 0 or 'com.termux' in os.environ.get('PREFIX', ''):
        flags.append('--no-sandbox')
    run = subprocess.run([browser, *flags, '--dump-dom', '--virtual-time-budget=32000', page.as_uri()],
                         capture_output=True, text=True, timeout=60)
    result = re.search(r'<output>(.*?)</output>', run.stdout, re.S)
    status = html.unescape(result[1]) if result else 'No result'
    if run.returncode or not status.startswith('PASS:'):
        raise SystemExit(f'FAIL: {status}; {run.stderr[-500:]}')
    print(status)
